import { QueryType, Track, Util } from 'discord-player';
import { AppleMusicExtractor } from '@discord-player/extractor';
import { writeVerboseLog } from '../utils/logger.js';

const LOOKUP_TIMEOUT_MS = 5_000;
const COVER_SIZE = '600x600bb';

/** @returns {Promise<object | undefined>} what Apple's public lookup says about a song */
async function lookUpSong(link) {
  const { pathname, searchParams } = new URL(link);
  const id = searchParams.get('i') ?? pathname.split('/').at(-1);
  const country = pathname.split('/')[1]; // a song may be missing in other countries
  const res = await fetch(
    `https://itunes.apple.com/lookup?${new URLSearchParams({ id, country, entity: 'song' })}`,
    { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { results } = await res.json();
  return results.find((item) => item.kind === 'song' && String(item.trackId) === id);
}

/**
 * The library's Apple Music extractor, with the artist of a linked song. Apple changed its
 * pages, and the library gives "Apple Music" as the artist, so the wrong song could be found.
 */
export class AppleMusicLinkExtractor extends AppleMusicExtractor {
  async handle(query, context) {
    if (context.type !== QueryType.APPLE_MUSIC_SONG) return super.handle(query, context);
    const song = await lookUpSong(query).catch((err) => {
      writeVerboseLog('AppleMusic', `Lookup failed for ${query}: ${err.message}`);
    });
    if (!song) return super.handle(query, context);

    const track = new Track(this.context.player, {
      title: song.trackName,
      author: song.artistName,
      url: query,
      thumbnail: song.artworkUrl100?.replace('100x100bb', COVER_SIZE),
      duration: Util.buildTimeCode(Util.parseMS(song.trackTimeMillis ?? 0)),
      source: 'apple_music',
      queryType: context.type,
      requestedBy: context.requestedBy,
    });
    track.extractor = this;
    return this.createResponse(null, [track]);
  }
}
