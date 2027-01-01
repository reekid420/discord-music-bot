import { SoundCloudExtractor } from '@discord-player/extractor';

export const ENCRYPTED_SONG = 'SoundCloud only lets this song play on its own website and app.';

/** Its message is for the user. */
export class EncryptedSongError extends Error {
  name = 'EncryptedSongError';

  constructor() {
    super(ENCRYPTED_SONG);
  }
}

const isEncrypted = (format) => format.format.protocol.includes('encrypted');

/** Whether every format SoundCloud has for a song is encrypted. */
function isLocked(info) {
  const formats = info?.media?.transcodings;
  return Boolean(formats?.length) && formats.every(isEncrypted);
}

/** Whether SoundCloud gives this bot the whole song: not encrypted, and not a 30-second preview. */
function isOpen({ metadata }) {
  const formats = metadata?.media?.transcodings;
  return !formats || formats.some((format) => !isEncrypted(format) && !format.snipped);
}

/** Whether SoundCloud only has the first 30 seconds of a song for this bot. */
export function isPreview(track) {
  const formats = track.source === 'soundcloud' && track.metadata?.media?.transcodings;
  return Boolean(formats?.length) && formats.every((format) => format.snipped);
}

/**
 * The library's SoundCloud extractor, aware of songs that SoundCloud does not give to other
 * players. Most songs from big labels are like that. The library offers them as if they played.
 */
export class SoundCloudOpenExtractor extends SoundCloudExtractor {
  #encrypted = new WeakSet();

  /** A search leaves those songs out. Links and playlists keep them, so the bot can say why. */
  async handle(query, context) {
    const result = await super.handle(query, context);
    // The library changes the type for some searches, so look at what it found
    const isSearch = !result.playlist && context.type !== 'soundcloudTrack';
    return isSearch ? { ...result, tracks: result.tracks.filter(isOpen) } : result;
  }

  /**
   * @returns {Promise<string | null>} null when the library should try
   * @throws when the song is encrypted
   */
  async openStream(track) {
    const info = await this.internal.tracks.getV2(track.url).catch(() => null);
    if (!info?.media?.transcodings?.length) return null;
    if (isLocked(info)) {
      this.#encrypted.add(track);
      throw new EncryptedSongError();
    }
    return this.internal.util.streamLink(info).catch(() => null);
  }

  isEncrypted(track) {
    return this.#encrypted.has(track);
  }
}

/**
 * For `player.play()`'s `afterSearch`: refuse a link to an encrypted song before it is queued.
 * @throws {EncryptedSongError}
 */
export function refuseEncrypted(result) {
  const [track] = result.tracks;
  if (!result.playlist && track?.source === 'soundcloud' && isLocked(track.metadata)) {
    throw new EncryptedSongError();
  }
  return result;
}

/**
 * Called from a queue's `onBeforeCreateStream`. An error here ends the attempt. An error in the
 * extractor's `stream()` would make the library play the first match from another source.
 */
export async function openSoundCloud(track, player) {
  if (track.source !== 'soundcloud') return null;
  return player.extractors.get(SoundCloudExtractor.identifier)?.openStream(track);
}
