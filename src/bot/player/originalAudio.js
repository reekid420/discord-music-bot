import { Track, Util } from 'discord-player';
import { SoundCloudExtractor } from '@discord-player/extractor';
import { ExpiringCache } from './ExpiringCache.js';
import { rankVideos, searchText } from './songMatch.js';
import { YoutubeDlpExtractor } from './YoutubeDlpExtractor.js';

/**
 * Spotify and Apple Music only describe a song. Its sound comes from YouTube. The track keeps
 * its own details, and the video that is played goes into its `bridgedTrack`, where the
 * library looks for it too. Seeking, saving and /replay then stay with that recording.
 */

const MAX_ATTEMPTS = 2; // videos tried per song, as some cannot be opened
const MAX_ARTISTS = 3; // more make the search worse
const MATCH_TTL_MS = 24 * 60 * 60_000;

/** @type {ExpiringCache} search results per song, best match first, as promises */
const matches = new ExpiringCache(500);

export const needsOriginal = (track) =>
  track.source === 'spotify' || track.source === 'apple_music';

/** The address the sound of a track comes from, which differs from its link for Spotify. */
export const soundUrl = (track) => (needsOriginal(track) && track.bridgedTrack?.url) || track.url;

const getYoutube = (player) => player.extractors.get(YoutubeDlpExtractor.identifier);

// The library escapes titles for Discord
const unescape = (text) => text.replace(/\\([^\p{L}\p{N}\s])/gu, '$1');

/** A single Spotify song has only its first artist as author, for classical music the composer. */
function artistsOf(track) {
  const names = track.metadata?.source?.artists?.map?.((artist) => artist.name).filter(Boolean);
  return names?.length ? names.slice(0, MAX_ARTISTS).join(', ') : track.author;
}

function findVideos(youtube, track) {
  const song = {
    title: unescape(track.title),
    author: artistsOf(track),
    durationMs: track.durationMS,
  };
  const key = JSON.stringify(song);
  const known = matches.get(key);
  if (known) return known;

  const search = youtube
    .searchVideos(searchText(song))
    .then((videos) => rankVideos(song, videos).slice(0, MAX_ATTEMPTS));
  matches.set(key, search, Date.now() + MATCH_TTL_MS);
  // A failed or empty search is not kept
  search.then(
    (videos) => videos.length || matches.delete(key),
    () => matches.delete(key)
  );
  return search;
}

const toTrack = (player, { url, title, author, duration }) =>
  new Track(player, {
    url,
    title,
    author,
    duration: Util.buildTimeCode(Util.parseMS(duration * 1000)),
    source: 'youtube',
  });

/**
 * Find the video for a track and the address of its sound before it is played.
 * @param {import('discord-player').Player} player
 * @param {Track} track
 */
export async function prepareOriginal(player, track) {
  const youtube = getYoutube(player);
  if (!youtube) return;
  if (track.bridgedTrack) {
    const { url } = track.bridgedTrack;
    if (await youtube.validate(url)) await youtube.loadAddress(url);
    return;
  }
  const [video] = await findVideos(youtube, track);
  if (!video) return;
  await youtube.loadAddress(video.url);
  track.bridgedTrack ??= toTrack(player, video); // saved with the queue from now on
}

/** Continue with the recording that was played before. */
async function openKnown(player, track) {
  const { bridgedTrack } = track;
  const youtube = getYoutube(player);
  if (await youtube?.validate(bridgedTrack.url)) return youtube.stream(bridgedTrack);
  return player.extractors.get(SoundCloudExtractor.identifier)?.openStream(bridgedTrack);
}

/**
 * @param {import('discord-player').Player} player
 * @param {Track} track From Spotify or Apple Music
 * @returns {Promise<string | null>} null when YouTube has nothing. The library then takes the
 *   sound from SoundCloud
 */
export async function openOriginal(player, track) {
  const warn = (err) =>
    console.warn(`[Player] No sound for ${track.title}: ${err?.message?.split('\n')[0]}`);

  if (track.bridgedTrack) {
    const stream = await openKnown(player, track).catch(warn);
    if (stream) return stream;
    track.bridgedTrack = null;
  }

  const youtube = getYoutube(player);
  if (!youtube) return null;
  try {
    for (const video of await findVideos(youtube, track)) {
      const bridgedTrack = toTrack(player, video);
      const stream = await youtube.stream(bridgedTrack).catch(warn);
      if (!stream) continue;
      track.bridgedTrack = bridgedTrack;
      track.bridgedExtractor = youtube;
      return stream;
    }
  } catch (err) {
    warn(err);
  }
  return null;
}
