import { queueOptions } from '../bot/utils/queueOptions.js';
import { serializeTrack } from '../bot/utils/trackDto.js';
import { noteRequest } from '../bot/utils/voiceClaim.js';

export { serializeTrack };

/**
 * Shared web-layer helpers: track serialization, queue lookup,
 * voice channel resolution and player-state emission.
 */

/**
 * Serialize a player queue's upcoming tracks for JSON transport. `id` belongs to one queued
 * track, so it tells two copies of the same song apart.
 * @param {import('discord-player').GuildQueue} queue
 */
export function serializeQueue(queue) {
  if (!queue) return [];
  return queue.tracks.toArray().map((t, i) => ({
    position: i + 1,
    id: t.id,
    ...serializeTrack(t),
  }));
}

/**
 * Get the active queue for a guild, or null.
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 */
export function getGuildQueue(client, guildId) {
  return client.player?.queues?.get(guildId) || null;
}

/**
 * Resolve the voice channel for someone who pressed play on the dashboard:
 * prefer the bot's current channel, else the first with human listeners.
 * @param {import('discord.js').Client} client
 * @param {import('discord.js').Guild} guild
 */
export async function resolveVoiceChannel(client, guild) {
  noteRequest(guild.id);
  const botMember =
    guild.members.cache.get(client.user.id) ||
    (await guild.members.fetch(client.user.id).catch(() => null));

  return (
    botMember?.voice?.channel ||
    guild.channels.cache.find(
      (c) => c.isVoiceBased() && c.members.filter((m) => !m.user.bot).size > 0
    ) ||
    null
  );
}

/**
 * Default node options for new queues, honoring the guild's default_volume setting.
 * @param {string} guildId
 */
export function queueNodeDefaults(guildId) {
  return queueOptions(guildId);
}

/**
 * Whether a track is a livestream. Our yt-dlp extractor leaves `track.live` unset, but keeps
 * yt-dlp's own answer in `track.raw`.
 * @param {import('discord-player').Track} track
 */
function isLiveTrack(track) {
  return Boolean(track.live || track.raw?.is_live || track.raw?.live_status === 'is_live');
}

/**
 * Everything the dashboard shows about a server's player. The REST route and the live
 * updates both send this, so a page can replace its state with either one.
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 */
export function buildPlayerState(client, guildId) {
  const queue = getGuildQueue(client, guildId);
  if (!queue?.currentTrack) {
    return { guildId, active: false, queue: serializeQueue(queue) };
  }

  const progress = queue.node.getTimestamp();
  return {
    guildId,
    active: true,
    currentTrack: serializeTrack(queue.currentTrack),
    isLive: isLiveTrack(queue.currentTrack),
    progress: {
      current: progress?.current?.value || 0,
      currentLabel: progress?.current?.label || '0:00',
      total: progress?.total?.value || 0,
      totalLabel: progress?.total?.label || '0:00',
    },
    queue: serializeQueue(queue),
    volume: queue.node.volume,
    paused: queue.node.isPaused(),
    repeatMode: queue.repeatMode,
  };
}

/**
 * Send the player state to every dashboard watching a guild.
 * @param {import('discord.js').Client} client
 * @param {import('socket.io').Server} io
 * @param {string} guildId
 */
export function emitPlayerState(client, io, guildId) {
  io.to(`guild:${guildId}`).emit('playerState', buildPlayerState(client, guildId));
}
