import { getGuildSettings } from '../../db/database.js';
import { openSoundCloud } from '../player/SoundCloudOpenExtractor.js';

const DEFAULT_VOLUME = 80;

function defaultVolume(guildId) {
  try {
    return getGuildSettings(guildId)?.default_volume ?? DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME; // database unavailable
  }
}

/**
 * Options for a new queue. The library's own empty-channel timer stays off:
 * events/voiceStateUpdate.js leaves empty channels, using the server's setting.
 *
 * @param {string} guildId
 * @param {{ channel?: object, guild?: object }} [metadata] `channel` receives playback notices
 * @param {number} [volume] Starting volume, otherwise the server's default
 */
export function queueOptions(guildId, metadata = {}, volume = defaultVolume(guildId)) {
  return {
    metadata,
    volume: Math.max(1, Math.min(100, volume)),
    leaveOnEmpty: false,
    leaveOnEnd: false,
    onBeforeCreateStream: openSoundCloud,
  };
}
