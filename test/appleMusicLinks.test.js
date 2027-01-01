import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Client } from 'discord.js';
import { Player } from 'discord-player';
import { AppleMusicExtractor } from '@discord-player/extractor';
import { AppleMusicLinkExtractor } from '../src/bot/player/AppleMusicLinkExtractor.js';

vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: () => {} }));

const ALBUM_LINK = 'https://music.apple.com/de/album/blinding-lights/1499378108?i=1499378607';
const SONG_LINK = 'https://music.apple.com/de/song/blinding-lights/1499378607';
const found = {
  kind: 'song',
  trackId: 1499378607,
  trackName: 'Blinding Lights',
  artistName: 'The Weeknd',
  trackTimeMillis: 200_046,
  artworkUrl100: 'https://images.example/100x100bb.jpg',
};

let player, original;

beforeEach(async () => {
  player = new Player(new Client({ intents: [] }), { queryCache: null });
  await player.extractors.register(AppleMusicLinkExtractor, {});
  original = vi
    .spyOn(AppleMusicExtractor.prototype, 'handle')
    .mockResolvedValue({ playlist: null, tracks: [] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const answer = (results, ok = true) => {
  const fetch = vi.fn(async () => ({
    ok,
    status: ok ? 200 : 503,
    json: async () => ({ results }),
  }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

it.each([ALBUM_LINK, SONG_LINK])('finds the artist, length and cover of %s', async (link) => {
  const fetch = answer([found]);
  const { tracks } = await player.search(link);
  expect(tracks).toHaveLength(1);
  expect(tracks[0]).toMatchObject({
    title: 'Blinding Lights',
    author: 'The Weeknd',
    url: link,
    source: 'apple_music',
    thumbnail: 'https://images.example/600x600bb.jpg',
    durationMS: 200_000,
  });
  const url = new URL(fetch.mock.calls[0][0]);
  expect(Object.fromEntries(url.searchParams)).toMatchObject({ id: '1499378607', country: 'de' });
});

it.each([
  ['is down', [], false],
  ['does not know the song', [], true],
])('asks the library when the lookup %s', async (_name, results, ok) => {
  answer(results, ok);
  await player.search(ALBUM_LINK);
  expect(original).toHaveBeenCalledWith(ALBUM_LINK, expect.anything());
});
