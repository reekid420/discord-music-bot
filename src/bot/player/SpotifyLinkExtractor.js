import { SpotifyExtractor } from '@discord-player/extractor';

const link = (type, id) => `https://open.spotify.com/${type}/${id}`;

/**
 * The library's Spotify extractor, with addresses that open. Without an API key, it makes the
 * address of a track in a playlist or album from the wrong id, and links albums as playlists.
 */
export class SpotifyLinkExtractor extends SpotifyExtractor {
  async handle(query, context) {
    const result = await super.handle(query, context);
    for (const track of result.tracks) {
      // Local files and podcasts have no track id
      const id = track.metadata?.source?.uri?.match(/^spotify:track:(\w+)$/)?.[1];
      if (id) track.url = link('track', id);
    }
    const { playlist } = result;
    if (playlist?.type === 'album' && playlist.id) playlist.url = link('album', playlist.id);
    return result;
  }
}
