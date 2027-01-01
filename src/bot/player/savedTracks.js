import { QueryType, Track, Util } from 'discord-player';
import { getAllLocalFiles } from '../../db/database.js';
import { needsOriginal } from './originalAudio.js';
import { joinEarly } from '../utils/earlyJoin.js';

/**
 * Queue tracks from stored details: saved playlists and queue snapshots.
 * Looking each one up again would take seconds per track.
 */

/**
 * @typedef {object} SavedTrack
 * @property {string} url
 * @property {string} title As it was on the track, already escaped for Discord
 * @property {string} [author]
 * @property {string} [thumbnail]
 * @property {string} [soundUrl] Where the sound of a Spotify or Apple Music song came from
 * @property {number} [durationMs] Missing in snapshots saved by older versions
 */

/** @returns {SavedTrack} */
export function saveTrack(track) {
  return {
    url: track.url,
    title: track.title,
    author: track.author,
    thumbnail: track.thumbnail,
    durationMs: track.durationMS,
    soundUrl: needsOriginal(track) ? track.bridgedTrack?.url : undefined,
  };
}

/** Sources that can play a track from its stored details. */
function streamableSource({ url: link, author }) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const path = url.pathname;

  if (host === 'youtube.com' && /^\/(watch|shorts\/)/.test(path) && !url.searchParams.has('list')) {
    return { source: 'youtube', queryType: QueryType.YOUTUBE_VIDEO };
  }
  if (host === 'soundcloud.com' && /^\/[^/]+\/(?!sets\b)[^/]+\/?$/.test(path)) {
    return { source: 'soundcloud', queryType: QueryType.SOUNDCLOUD_TRACK };
  }
  if (host === 'tiktok.com' && /^\/@[^/]+\/video\/\d+/.test(path)) {
    return { source: 'arbitrary', queryType: null };
  }
  // These are found again by their title and artist
  if (author && host === 'open.spotify.com' && /^\/track\/\w+$/.test(path)) {
    return { source: 'spotify', queryType: QueryType.SPOTIFY_SONG };
  }
  if (
    author &&
    host === 'apple.com' &&
    (url.searchParams.has('i') || /^\/\w+\/song\//.test(path))
  ) {
    return { source: 'apple_music', queryType: QueryType.APPLE_MUSIC_SONG };
  }
  return null;
}

/**
 * Build a playable track without a lookup.
 * @returns {Track | null} null when the track has to be looked up
 */
export function restoreTrack(player, saved, requestedBy = null) {
  const kind = streamableSource(saved);
  if (!kind || !(saved.durationMs > 0)) return null; // unknown length, or a live stream

  const track = new Track(player, {
    ...kind,
    url: saved.url,
    author: saved.author ?? '',
    thumbnail: saved.thumbnail ?? '',
    duration: Util.buildTimeCode(Util.parseMS(saved.durationMs)),
    requestedBy,
  });
  track.title = saved.title; // the constructor would escape it a second time
  const known = saved.soundUrl && streamableSource({ url: saved.soundUrl });
  if (known) {
    const { duration } = track;
    track.bridgedTrack = new Track(player, { ...known, url: saved.soundUrl, duration });
  }
  return track;
}

async function lookUp(player, saved, requestedBy) {
  // A path is only opened as a file if it is one of the uploads
  const isUpload = getAllLocalFiles().some((file) => file.filepath === saved.url);
  const result = await player.search(saved.url, {
    searchEngine: isUpload ? QueryType.FILE : QueryType.AUTO,
    requestedBy,
  });
  const found = result.playlist?.tracks ?? result.tracks.slice(0, 1);
  if (found.length === 0) throw new Error('No results');
  return found;
}

/**
 * Add tracks, starting the first one if nothing plays. Returns once they are
 * queued; like player.play(), later requests wait until the first has started.
 * @returns {Promise<boolean>} false if they were no longer wanted
 */
async function enqueue(queue, vc, tracks, startAt, isWanted) {
  await queue.tasksQueue.acquire().getTask();
  let starting;
  try {
    if (!queue.channel) await queue.connect(vc);
    if (!isWanted()) return false;
    const [first, ...rest] = tracks;
    queue.addTrack(first);
    if (!queue.isPlaying()) {
      starting = queue.node.play(null, startAt > 0 ? { seek: startAt } : undefined);
    }
    if (rest.length > 0) queue.addTrack(rest);
    return true;
  } finally {
    Promise.resolve(starting)
      .catch((err) => console.error(`[Player] Could not start: ${err.message}`))
      .finally(() => queue.tasksQueue.release());
  }
}

/**
 * Queue saved tracks in order. Ends early when the queue is deleted, for
 * example by /stop.
 *
 * @param {object} request
 * @param {import('discord-player').Player} request.player
 * @param {import('discord.js').VoiceBasedChannel} request.vc
 * @param {object} request.nodeOptions Options for a new queue
 * @param {SavedTrack[]} request.saved
 * @param {import('discord.js').User} [request.requestedBy]
 * @param {number} [request.startAt] Where to start the first track, in milliseconds
 * @param {() => boolean} [request.isWanted] Asked until the first track is queued. After
 *   false nothing is added
 * @returns {Promise<{ added: number, cancelled: boolean, first: Track | null }>}
 */
export async function queueSavedTracks({
  player,
  vc,
  nodeOptions,
  saved,
  requestedBy,
  startAt = 0,
  isWanted = () => true,
}) {
  const joining = await joinEarly(player, vc, nodeOptions);
  const { queue } = joining;
  let added = 0;
  let first = null;
  let ready = [];
  const stillWanted = () => first !== null || isWanted();

  /** @param {Track[]} tracks @param {number} count how many saved tracks these are */
  async function add(tracks, count) {
    if (tracks.length === 0) return;
    // Only the first saved track was interrupted, not one that replaces it
    const seek = tracks[0].url === saved[0].url ? startAt : 0;
    if (!(await enqueue(queue, vc, tracks, first ? 0 : seek, stillWanted))) return;
    first ??= tracks[0];
    added += count;
  }

  try {
    for (const item of saved) {
      if (queue.deleted || !stillWanted()) break;
      const track = restoreTrack(player, item, requestedBy);
      if (track) {
        ready.push(track);
        continue;
      }
      await add(ready, ready.length);
      ready = [];
      try {
        const found = await lookUp(player, item, requestedBy);
        if (!queue.deleted) await add(found, 1);
      } catch (err) {
        console.warn(`[Player] Could not queue ${item.title}: ${err.message?.split('\n')[0]}`);
      }
    }
    if (!queue.deleted) await add(ready, ready.length);
  } catch (err) {
    if (!queue.deleted) throw err; // otherwise it was cancelled while waiting
  } finally {
    joining.finish(added > 0);
  }
  return { added, cancelled: queue.deleted, first };
}
