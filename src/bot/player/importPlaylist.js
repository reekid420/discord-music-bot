import { importPlaylistTracks } from '../../db/database.js';

export const MAX_IMPORT = 200;

/**
 * Save what a link opened: every track of a playlist or album, up to MAX_IMPORT, or else the
 * best match. Links that the saved playlist already has are skipped.
 * @param {number} playlistId
 * @param {import('discord-player').SearchResult} result
 * @returns {{ added: number, skipped: number, total: number, cut: number }} `cut` is how many
 *   tracks were left out because of the limit
 */
export function importSearchResult(playlistId, result) {
  const found = result.playlist ? result.tracks : result.tracks.slice(0, 1);
  const taken = found.slice(0, MAX_IMPORT).map((track) => ({
    title: track.title,
    url: track.url,
    durationMS: track.durationMS,
    thumbnail: track.thumbnail,
  }));
  return {
    ...importPlaylistTracks(playlistId, taken),
    total: found.length,
    cut: found.length - taken.length,
  };
}
