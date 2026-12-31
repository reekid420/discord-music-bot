import express from 'express';
import { createServer } from 'http';
import { Server as SocketIO } from 'socket.io';
import cookieParser from 'cookie-parser';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  authMiddleware,
  loginRoute,
  logoutRoute,
  COOKIE_NAME,
  isValidSession,
  sessionEndsAt,
} from './middleware/auth.js';
import { buildPlayerState, emitPlayerState, serializeQueue } from './helpers.js';
import { playerRoutes } from './routes/player.js';
import { queueRoutes } from './routes/queue.js';
import { playlistRoutes } from './routes/playlists.js';
import { uploadRoutes } from './routes/upload.js';
import { settingsRoutes } from './routes/settings.js';
import { guildRoutes } from './routes/guilds.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Minimal cookie parser for the Socket.io handshake.
 */
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const value = part.slice(eq + 1).trim();
    try {
      out[part.slice(0, eq).trim()] = decodeURIComponent(value);
    } catch {
      out[part.slice(0, eq).trim()] = value; // not percent-encoded, keep as is
    }
  }
  return out;
}

/**
 * Start the Express web server and Socket.io in the same process as the bot.
 * @param {import('discord.js').Client} client
 */
export function startWebServer(client) {
  const app = express();
  const server = createServer(app);
  const io = new SocketIO(server);

  const requested = parseInt(process.env.DASHBOARD_PORT);
  const port = requested >= 0 && requested <= 65535 ? requested : 3000;

  // ─── Middleware ───
  app.use(express.json());
  app.use(cookieParser());
  app.use(express.static(join(__dirname, 'public')));

  // Auth routes (no auth required)
  app.post('/api/login', (req, res) => loginRoute(req, res));
  app.post('/api/logout', (req, res) =>
    logoutRoute(req, res, (token) => io.in(`session:${token}`).disconnectSockets(true))
  );

  // Protected API routes
  app.use('/api', authMiddleware);
  app.use('/api/player', playerRoutes(client));
  app.use('/api/queue', queueRoutes(client));
  app.use('/api/playlists', playlistRoutes(client));
  app.use('/api/upload', uploadRoutes(client));
  app.use('/api/settings', settingsRoutes(client));
  app.use('/api/guilds', guildRoutes(client));

  // Everything else under /api. Behind the session check, so strangers cannot tell routes apart
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // SPA fallback
  app.get('/{*path}', (req, res) => {
    res.sendFile(join(__dirname, 'public', 'index.html'));
  });

  // ─── Central error handler (never leaks internals) ───
  app.use((err, req, res, _next) => {
    // Not logged: the error carries the body, which can hold a password
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request too large' });
    }

    console.error('[Web] Unhandled error:', err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Internal server error' });
  });

  // ─── Socket.io (authenticated) ───
  io.use((socket, next) => {
    try {
      socket.data.session = parseCookies(socket.handshake.headers.cookie)[COOKIE_NAME];
      socket.data.endsAt = sessionEndsAt(socket.data.session);
    } catch (err) {
      console.error('[WS] Handshake check failed:', err.message);
    }
    if (socket.data.endsAt) return next();
    next(new Error('unauthorized'));
  });

  io.on('connection', (socket) => {
    console.log('[WS] Dashboard client connected');
    socket.join(`session:${socket.data.session}`); // lets logout find this connection

    // Updates are pushed without a request, so nothing else would notice that the session ended
    const expiry = setTimeout(() => socket.disconnect(true), socket.data.endsAt - Date.now());
    expiry.unref();

    socket.on('selectGuild', (guildId) => {
      if (typeof guildId !== 'string' || !/^\d+$/.test(guildId)) return;
      try {
        // The session can expire while the connection stays open
        if (!isValidSession(socket.data.session)) return socket.disconnect(true);

        if (socket.data.guildRoom) socket.leave(socket.data.guildRoom);
        socket.data.guildRoom = `guild:${guildId}`;
        socket.join(socket.data.guildRoom);
        // Only the page that asked needs the current state
        socket.emit('playerState', buildPlayerState(client, guildId));
      } catch (err) {
        console.error('[WS] Could not select a server:', err); // a throw here would stop the bot
      }
    });

    socket.on('disconnect', () => {
      clearTimeout(expiry);
      console.log('[WS] Dashboard client disconnected');
    });
  });

  // ─── Bot → Dashboard event bridge ───
  client.on('playerTrackStart', (guildId, meta, queue) => {
    io.to(`guild:${guildId}`).emit('trackStart', {
      guildId,
      track: meta,
      queue: serializeQueue(queue),
    });
  });

  client.on('playerQueueUpdate', (guildId, queue) => {
    io.to(`guild:${guildId}`).emit('queueUpdate', { guildId, queue: serializeQueue(queue) });
  });

  client.on('playerDisconnect', (guildId) => {
    io.to(`guild:${guildId}`).emit('playerDisconnect', { guildId });
  });

  // Store io on client for route access
  client.io = io;
  // Convenience for route handlers: refresh dashboards watching a guild
  io.emitState = (guildId) => emitPlayerState(client, io, guildId);

  server.listen(port, () => {
    console.log(`[Web] Dashboard running at http://localhost:${port}`);
  });

  return { app, server, io };
}
