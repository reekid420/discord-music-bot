import { useQueue } from 'discord-player';
import { queueSavedTracks, saveTrack } from '../player/savedTracks.js';
import { clearInterruptedMark, deleteQueueSnapshot, saveQueueSnapshot } from '../../db/database.js';
import { queueOptions } from './queueOptions.js';

/**
 * Queue persistence: capture a guild's queue into SQLite so it survives
 * restarts. It comes back by itself (player/autoResume.js) or with /replay.
 */

const MIN_RESUME_MS = 5_000;

// A resumed queue that brings the bot down must not be resumed again. The last
// save is at most 15 seconds old, so a track that crashes the bot at one point
// does so well within this time after a resume.
const PROVEN_AFTER_MS = 60_000;

/** Whether the bot should continue this queue by itself if it went down now. */
function shouldResume(queue) {
  const { resumed } = queue.metadata ?? {};
  const proven = !resumed || Date.now() - resumed.soundSince >= PROVEN_AFTER_MS;
  // node.isPaused() is also true while the voice connection is down
  const paused = Boolean(queue.dispatcher?.paused);
  return Boolean(queue.currentTrack) && !paused && proven;
}

/**
 * Snapshot the current queue state for a guild. No-op if nothing is queued.
 * @param {string} guildId
 */
export function captureQueueSnapshot(guildId) {
  const queue = useQueue(guildId);
  if (!queue) return;
  // Still loading: what was saved is more complete than the queue
  if (queue.metadata?.resumed?.soundSince === Infinity) return;

  const progress = queue.node.getTimestamp();
  const payload = {
    current: queue.currentTrack ? saveTrack(queue.currentTrack) : null,
    position: progress?.current?.value || 0,
    tracks: queue.tracks.toArray().map(saveTrack),
    volume: queue.node.volume,
    repeatMode: queue.repeatMode,
    voiceChannelId: queue.channel?.id ?? null,
    textChannelId: queue.metadata?.channel?.id ?? null,
    interrupted: shouldResume(queue),
  };

  // Nothing worth restoring: no current track and nothing upcoming
  if (!payload.current && payload.tracks.length === 0) {
    deleteQueueSnapshot(guildId);
    return;
  }

  try {
    saveQueueSnapshot(guildId, payload);
  } catch (err) {
    console.error('[QueuePersist] Failed to save snapshot:', err.message);
  }
}

/**
 * Save every queue that is playing, so it can continue close to where playback
 * stopped.
 * @param {import('discord-player').Player} player
 */
export function savePlayingQueues(player) {
  for (const queue of player.nodes.cache.values()) {
    if (queue.currentTrack) captureQueueSnapshot(queue.guild.id);
  }
}

/**
 * Remove a guild's snapshot — used when a queue finishes naturally.
 * @param {string} guildId
 */
export function clearQueueSnapshot(guildId) {
  try {
    deleteQueueSnapshot(guildId);
  } catch {
    /* best effort */
  }
}

/**
 * Leave a guild's snapshot to /replay, because its queue ended on purpose.
 * @param {string} guildId
 */
export function keepForReplay(guildId) {
  try {
    clearInterruptedMark(guildId);
  } catch (err) {
    console.error('[QueuePersist] Failed to update snapshot:', err.message);
  }
}

/**
 * Queue a snapshot, continuing the interrupted track near where it left off.
 *
 * @param {import('discord-player').Player} player
 * @param {import('discord.js').VoiceBasedChannel} vc
 * @param {object} snapshot
 * @param {object} options
 * @param {object} options.metadata For a new queue, see queueOptions
 * @param {number} [options.repeatMode] For a new queue
 * @param {import('discord.js').User} [options.requestedBy]
 * @param {() => boolean} [options.isWanted] See queueSavedTracks
 * @returns {Promise<{ total: number, added: number, cancelled: boolean, first: object | null }>}
 */
export async function restoreSnapshot(
  player,
  vc,
  snapshot,
  { metadata, repeatMode, requestedBy, isWanted }
) {
  const { current, position, volume } = snapshot;
  const saved = [current, ...(snapshot.tracks || [])].filter((t) => t?.url);
  if (saved.length === 0) return { total: 0, added: 0, cancelled: false, first: null };

  const isLive = current?.durationMs === 0; // has no position to go back to
  const interrupted = current?.url && !isLive && position > MIN_RESUME_MS;
  const result = await queueSavedTracks({
    player,
    vc,
    nodeOptions: { ...queueOptions(vc.guild.id, metadata, volume || 80), repeatMode },
    saved,
    requestedBy,
    startAt: interrupted ? Math.floor(position) : 0,
    isWanted,
  });
  return { total: saved.length, ...result };
}
