const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'music.youtube.com',
  'm.youtube.com',
]);
const SOUNDCLOUD_HOSTS = new Set(['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com']);
const SPOTIFY_HOSTS = new Set(['open.spotify.com', 'embed.spotify.com']);

/**
 * Whether a query is a link to a playlist, mix or album on YouTube, SoundCloud or Spotify.
 * The dashboard page has a copy in src/web/public/js/state.js. Change both.
 *
 * @param {string} query
 * @returns {boolean}
 */
export function isPlaylistUrl(query) {
  let url;
  try {
    url = new URL(query);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(url.protocol)) return false;
  if (YOUTUBE_HOSTS.has(url.hostname)) return url.searchParams.has('list');
  if (SOUNDCLOUD_HOSTS.has(url.hostname)) return /^\/[\w-]+\/sets\/[\w-]/.test(url.pathname);
  if (SPOTIFY_HOSTS.has(url.hostname)) {
    return /^\/(intl-[a-z]+\/)?(playlist|album)\/\w/i.test(url.pathname);
  }
  return false;
}

/**
 * Returns true if the query looks like any HTTP/S URL.
 * @param {string} query
 * @returns {boolean}
 */
export function isUrl(query) {
  return /^https?:\/\//i.test(query);
}

/**
 * Pick the right discord-player QueryType for a query string:
 * - Any URL           → AUTO  (loads a full playlist, extractor auto-detects)
 * - Plain text search → YOUTUBE_SEARCH  (single result, no Mix)
 *
 * @param {string} query
 * @param {import('discord-player').QueryType} QueryType
 * @returns {string}
 */
export function pickSearchEngine(query, QueryType) {
  if (isUrl(query)) return QueryType.AUTO;
  return QueryType.YOUTUBE_SEARCH;
}
