import 'dotenv/config';
import { Client, GatewayIntentBits, Collection } from 'discord.js';
import { readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { initDatabase } from '../db/database.js';
import { setupPlayer } from './player/setup.js';
import { savePlayingQueues } from './utils/queuePersist.js';
import { startWebServer } from '../web/server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Validate environment ───
const requiredEnv = ['DISCORD_TOKEN', 'CLIENT_ID', 'DASHBOARD_PASSWORD'];
for (const key of requiredEnv) {
  if (!process.env[key]) {
    console.error(`[Boot] Missing required env var: ${key}. See .env.example`);
    process.exit(1);
  }
}

// ─── Initialize database ───
const dbPath = process.env.DB_PATH || './data/miyabi.db';
initDatabase(dbPath);

// ─── Create Discord client ───
const client = new Client({
  // Titles come from strangers, so nothing in a message may ping anyone.
  allowedMentions: { parse: [] },
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    // Note: MessageContent and Presence intents are NOT needed for slash commands
    // Only add them back if you add prefix commands later (and enable them in the Dev Portal)
  ],
});

client.on('error', (err) => {
  console.error(`[Client] ${err?.message ?? err}`);
});

// ─── Slash commands collection ───
client.commands = new Collection();

async function loadCommands() {
  const commandsPath = join(__dirname, 'commands');
  const commandFiles = readdirSync(commandsPath).filter((f) => f.endsWith('.js'));

  for (const file of commandFiles) {
    const filePath = join(commandsPath, file);
    const command = await import(`file://${filePath}`);
    if (command.data && command.execute) {
      client.commands.set(command.data.name, command);
      console.log(`[Commands] Loaded: /${command.data.name}`);
    } else {
      console.warn(`[Commands] Skipping ${file}: missing data or execute export`);
    }
  }
}

// ─── Load events ───
async function loadEvents() {
  const eventsPath = join(__dirname, 'events');
  const eventFiles = readdirSync(eventsPath).filter((f) => f.endsWith('.js'));

  for (const file of eventFiles) {
    const filePath = join(eventsPath, file);
    const event = await import(`file://${filePath}`);
    if (event.once) {
      client.once(event.name, (...args) => event.execute(...args));
    } else {
      client.on(event.name, (...args) => event.execute(...args));
    }
    console.log(`[Events] Loaded: ${event.name}`);
  }
}

// ─── Shutdown ───
// Leaving voice here would count as the queue ending and drop what was just
// saved, so only save and exit. Discord notices the closed connection.
function shutdown(signal) {
  console.log(`[Shutdown] ${signal} received, saving queues`);
  try {
    if (client.player) savePlayingQueues(client.player);
  } finally {
    process.exit(0);
  }
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);

// ─── Boot sequence ───
async function main() {
  console.log('[Boot] Starting DJ Miyabi bot...');

  // Set up discord-player
  const player = await setupPlayer(client);
  client.player = player;

  // Load commands and events
  await loadCommands();
  await loadEvents();

  // Start web dashboard (runs in same process)
  startWebServer(client);

  // Login to Discord
  try {
    await client.login(process.env.DISCORD_TOKEN);
    console.log('[Boot] Discord client logged in');
  } catch (err) {
    console.error('[Boot] Discord login failed:', err.message);
    // The dashboard keeps the event loop alive. Treat failed login as fatal so
    // systemd/PM2 can restart the whole process, including after boot-time outages.
    throw err;
  }
}

main().catch((err) => {
  console.error('[Boot] Fatal error:', err);
  process.exit(1);
});
