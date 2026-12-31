/* global io */
import { state } from './state.js';

/**
 * Open the live connection and register event handlers, replacing any earlier connection.
 * The server rejects unauthenticated handshakes; on failure we surface login.
 * @param {object} handlers - { onPlayerState, onTrackStart, onQueueUpdate, onPlayerDisconnect,
 *   onSignedOut }
 */
export function initSocket(handlers) {
  closeSocket();
  const socket = io({ forceNew: true });
  state.socket = socket;

  // Runs after every reconnect too: the server forgets the choice when the connection drops
  socket.on('connect', () => {
    console.log('[WS] Connected');
    if (state.currentGuildId) socket.emit('selectGuild', state.currentGuildId);
  });
  socket.on('connect_error', (err) => {
    if (err?.message === 'unauthorized') handlers.onSignedOut();
  });
  socket.on('disconnect', (reason) => {
    // The server ended it, most likely because the session is over. Reconnecting will tell.
    if (reason === 'io server disconnect') socket.connect();
  });

  socket.on('playerState', handlers.onPlayerState);
  socket.on('trackStart', handlers.onTrackStart);
  socket.on('queueUpdate', handlers.onQueueUpdate);
  socket.on('playerDisconnect', handlers.onPlayerDisconnect);
}

export function closeSocket() {
  state.socket?.disconnect();
  state.socket = null;
}
