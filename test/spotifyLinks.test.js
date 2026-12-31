import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client, GatewayIntentBits } from 'discord.js';
import { SpotifyExtractor } from '@discord-player/extractor';
import * as queueCommand from '../src/bot/commands/queue.js';
import { setupPlayer } from '../src/bot/player/setup.js';
import { importSearchResult } from '../src/bot/player/importPlaylist.js';
import { captureQueueSnapshot } from '../src/bot/utils/queuePersist.js';
import { createPlaylist, getPlaylistTracks, getQueueSnapshot } from '../src/db/database.js';
import { useTempDatabase } from './helpers/database.js';
import {
  fakeClient,
  fakeGuild,
  fakeInteraction,
  fakeMember,
  fakeQueue,
  queues,
} from './helpers/fakes.js';

vi.mock('discord-player', async (importOriginal) => ({
  ...(await importOriginal()),
  useQueue: (await import('./helpers/fakes.js')).useFakeQueue,
}));
// The real Spotify source, without the others
vi.mock('@discord-player/extractor', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, DefaultExtractors: [original.SpotifyExtractor] };
});
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: () => {} }));
const extractor = vi.hoisted(() => async (name) => {
  const { BaseExtractor } = await import('discord-player');
  return {
    [name]: class extends BaseExtractor {
      static identifier = name;
    },
  };
});
vi.mock('../src/bot/player/TikTokExtractor.js', () => extractor('TikTokExtractor'));
vi.mock('../src/bot/player/YoutubeDlpExtractor.js', () => extractor('YoutubeDlpExtractor'));
vi.mock('../src/bot/player/WebFileExtractor.js', () => extractor('WebFileExtractor'));

const ONE = '1BxfuPKGuaTgP7aM0Bbdwr';
const TWO = '43rA71bccXFGD4C8GOpIlN';
const LIST = '37i9dQZF1DXcBWIGoYBM5M';
const ALBUM = '1NAmidJlEaVgA3MpcPFYGq';
const link = (type, id) => `https://open.spotify.com/${type}/${id}`;

// What Spotify's page contains, which is all there is without an API key
const list = (type, id, trackList) => ({ type, id, name: 'A list', title: 'A list', trackList });
const song = (title, uid, uri) => ({ title, subtitle: 'Artist', uid, uri, duration: 180_000 });
const songs = [
  song('One', '526e6338483751544d4338', `spotify:track:${ONE}`),
  song('Two', '654e44597543482f767755', `spotify:track:${TWO}`),
];
const pages = {
  [link('playlist', LIST)]: list('playlist', LIST, songs),
  [link('album', ALBUM)]: list('album', ALBUM, songs),
  [link('playlist', '0000000000000000000000')]: list('playlist', '0000000000000000000000', [
    song('A file of my own', 'ff', 'spotify:local:a:b:c:180'),
  ]),
};

useTempDatabase();
let player;

beforeAll(async () => {
  vi.spyOn(SpotifyExtractor.prototype, 'activate').mockImplementation(async function () {
    const none = async () => null;
    this.internal = { getPlaylist: none, getAlbum: none, search: none };
    this._lib = { getData: async (url) => pages[url] ?? Promise.reject(new Error('not found')) };
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const client = new Client({ intents: [GatewayIntentBits.GuildVoiceStates] });
  player = await setupPlayer(client);
});
afterEach(() => queues.clear());

describe.each([
  ['playlist', LIST],
  ['album', ALBUM],
])('a Spotify %s', (type, id) => {
  it('gives every track and itself an address that opens', async () => {
    const result = await player.search(link(type, id));
    expect(result.tracks.map((t) => [t.title, t.url])).toEqual([
      ['One', link('track', ONE)],
      ['Two', link('track', TWO)],
    ]);
    expect(result.playlist.url).toBe(link(type, id));
    expect(result.playlist.tracks.map((t) => t.url)).toEqual(result.tracks.map((t) => t.url));
  });

  it('is saved and shown in /queue with those addresses', async () => {
    const { tracks } = await player.search(link(type, id));
    queues.set('1', fakeQueue({ current: tracks[0], tracks: tracks.slice(1) }));

    captureQueueSnapshot('1');
    const saved = getQueueSnapshot('1');
    expect(saved.current.url).toBe(link('track', ONE));
    expect(saved.tracks.map((t) => t.url)).toEqual([link('track', TWO)]);

    const member = fakeMember({ guild: fakeGuild('1') });
    const interaction = fakeInteraction({ client: fakeClient(), member });
    await queueCommand.execute(interaction);
    expect(interaction.text()).toContain(`(${link('track', ONE)})`);
    expect(interaction.text()).toContain(`(${link('track', TWO)})`);
    expect(interaction.text()).not.toContain('/tracks/');
  });

  it('is imported into a saved playlist with those addresses', async () => {
    const saved = createPlaylist('me', `Import ${type}`, '1');
    importSearchResult(saved.id, await player.search(link(type, id)));
    expect(getPlaylistTracks(saved.id).map((t) => t.url)).toEqual([
      link('track', ONE),
      link('track', TWO),
    ]);
  });
});

it('leaves a track alone that has no Spotify id', async () => {
  const { tracks } = await player.search(link('playlist', '0000000000000000000000'));
  expect(tracks.map((t) => t.url)).toEqual(['https://open.spotify.com/tracks/ff']);
});

it('has one Spotify source', () => {
  const ids = [...player.extractors.store.keys()];
  expect(ids.filter((id) => id === SpotifyExtractor.identifier)).toHaveLength(1);
});
