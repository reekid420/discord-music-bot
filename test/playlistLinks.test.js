import { expect, it, vi } from 'vitest';
import { QueryResolver } from 'discord-player';
import { isPlaylistUrl as onServer } from '../src/bot/utils/urlHelpers.js';
import { importResultText, isPlaylistUrl as onPage } from '../src/web/public/js/state.js';

// The page cannot load the server's file, so both have a copy of this check.
const PLAYLISTS = [
  'https://www.youtube.com/playlist?list=PL123',
  'https://youtube.com/watch?v=abc&list=PL123',
  'https://music.youtube.com/playlist?list=PL123',
  'https://m.youtube.com/watch?v=abc&list=PL123',
  'https://soundcloud.com/felsbeats/sets/sets',
  'https://www.soundcloud.com/some-one/sets/a_set/',
  'https://m.soundcloud.com/some-one/sets/a-set?si=abc&utm_source=clipboard',
  'https://soundcloud.com/some-one/sets/private-set/s-AbC123',
  'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
  'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc&pi=def',
  'https://open.spotify.com/album/1NAmidJlEaVgA3MpcPFYGq',
  'https://open.spotify.com/intl-de/album/1NAmidJlEaVgA3MpcPFYGq?si=abc',
  'https://embed.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
];
const OTHERS = [
  'https://www.youtube.com/watch?v=abc',
  'https://youtu.be/abc?list=PL1',
  'https://youtube.com.example.com/playlist?list=PL1',
  'https://soundcloud.com/some-one/a-song',
  'https://soundcloud.com/some-one/a-song?in=some-one/sets/a-set',
  'https://soundcloud.com/some-one/sets',
  'https://soundcloud.com.example.com/some-one/sets/a-set',
  'https://open.spotify.com/track/1BxfuPKGuaTgP7aM0Bbdwr',
  'https://open.spotify.com/intl-de/track/1BxfuPKGuaTgP7aM0Bbdwr?si=abc',
  'https://open.spotify.com/artist/06HL4z0CvFAxyc27GXpf02',
  'https://open.spotify.com/playlist/',
  'https://open.spotify.com.example.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
  'https://music.apple.com/us/album/lover/1468058165',
  'https://example.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
  'ftp://soundcloud.com/some-one/sets/a-set',
  'open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
  'playlist song',
  '',
];

it.each([...PLAYLISTS.map((url) => [url, true]), ...OTHERS.map((url) => [url, false])])(
  'the page and the server agree on "%s": %s',
  (url, expected) => {
    expect({ page: onPage(url), server: onServer(url) }).toEqual({
      page: expected,
      server: expected,
    });
  }
);

// It does not open the other hosts, see docs/known-issues.md
const opened = PLAYLISTS.filter((url) => /\/\/(soundcloud|open\.spotify)\./.test(url));
it.each(opened)('the player opens %s whole', (url) => {
  const { type } = QueryResolver.resolve(url);
  expect(['soundcloudPlaylist', 'spotifyPlaylist', 'spotifyAlbum']).toContain(type);
});

it.each([
  [{ added: 18, skipped: 0, total: 18, cut: 0 }, 'Added 18 tracks from "Lover".'],
  [{ added: 1, skipped: 0, total: 1, cut: 0 }, 'Added 1 track from "Lover".'],
  [
    { added: 12, skipped: 6, total: 18, cut: 0 },
    'Added 12 tracks from "Lover". Skipped 6 already in this playlist.',
  ],
  [
    { added: 0, skipped: 18, total: 18, cut: 0 },
    'Added 0 tracks from "Lover". Skipped 18 already in this playlist.',
  ],
  [
    { added: 197, skipped: 3, total: 228, cut: 28 },
    'Added 197 tracks from "Lover". Skipped 3 already in this playlist. ' +
      'Left out the last 28: only the first 200 of 228 are read.',
  ],
])('says what an import did: %j', (counts, text) => {
  expect(importResultText({ ...counts, playlistTitle: 'Lover' })).toBe(text);
});

it('names a playlist without a title, and removes line breaks', () => {
  const counts = { added: 2, skipped: 0, total: 2, cut: 0 };
  expect(importResultText({ ...counts, playlistTitle: null })).toBe(
    'Added 2 tracks from that link.'
  );
  expect(importResultText({ ...counts, playlistTitle: ' A\n list ' })).toBe(
    'Added 2 tracks from "A list".'
  );
});

it.each([
  [PLAYLISTS[4], '/api/playlists/7/import'],
  [PLAYLISTS[8], '/api/playlists/7/import'],
  [OTHERS[3], '/api/player/search?query='],
])('the Add button sends %s to %s', async (url, path) => {
  // Elements that only remember what the page does to them
  const elements = {};
  const element = () => ({
    listeners: {},
    classList: { toggle() {} },
    addEventListener(name, listener) {
      this.listeners[name] = listener;
    },
  });
  vi.stubGlobal('document', {
    querySelector: (selector) => (elements[selector] ??= element()),
    querySelectorAll: () => [],
    createElement: element,
  });
  const answer = {
    name: 'Mine',
    added: 2,
    skipped: 1,
    total: 3,
    cut: 0,
    playlistTitle: 'Set',
    tracks: [],
  };
  const fetched = vi.fn(async () => ({ ok: true, json: async () => answer }));
  vi.stubGlobal('fetch', fetched);
  vi.useFakeTimers();
  vi.resetModules();
  try {
    const { state } = await import('../src/web/public/js/state.js');
    await import('../src/web/public/js/playlistView.js');
    state.currentPlaylistId = 7;
    elements['#playlist-add-input'].value = url;
    await elements['#playlist-add-btn'].listeners.click();

    expect(fetched.mock.calls[0][0]).toContain(path);
    expect(elements['#error-message'].textContent).toBe(
      path.endsWith('/import')
        ? 'Added 2 tracks from "Set". Skipped 1 already in this playlist.'
        : 'No results found'
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(elements['#error-message'].hidden).toBe(true);
    expect(elements['#playlist-add-btn'].disabled).toBe(false);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
