import { useQueue } from 'discord-player';
import { saveTrack } from '../player/savedTracks.js';
import { saveQueueSnapshot, deleteQueueSnapshot } from '../../db/database.js';

/**
 * Queue persistence: capture a guild's queue into SQLite so it survives
 * restarts and can be restored with /replay.
 */

/**
 * Snapshot the current queue state for a guild. No-op if nothing is queued.
 * @param {string} guildId
 */
export function captureQueueSnapshot(guildId) {
  const queue = useQueue(guildId);
  if (!queue) return;

  const progress = queue.node.getTimestamp();
  const payload = {
    current: queue.currentTrack ? saveTrack(queue.currentTrack) : null,
    position: progress?.current?.value || 0,
    tracks: queue.tracks.toArray().map(saveTrack),
    volume: queue.node.volume,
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
 * Save every queue that is playing, so /replay can continue close to where
 * playback stopped.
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
