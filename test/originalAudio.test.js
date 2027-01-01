import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'discord.js';
import { Track } from 'discord-player';
import { SoundCloudExtractor } from '@discord-player/extractor';

const ytdlp = vi.hoisted(() => Object.assign(vi.fn(), { exec: vi.fn() }));
vi.mock('youtube-dl-exec', () => ({ default: ytdlp }));
vi.mock('@discord-player/extractor', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, DefaultExtractors: [original.SoundCloudExtractor] };
});
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: () => {} }));
vi.mock('../src/db/database.js', () => ({
  getGuildSettings: () => ({}),
  getAllLocalFiles: () => [],
}));

const { setupPlayer } = await import('../src/bot/player/setup.js');
const { prepareOriginal, soundUrl } = await import('../src/bot/player/originalAudio.js');
const { restoreTrack, saveTrack } = await import('../src/bot/player/savedTracks.js');
const { addedEmbed } = await import('../src/bot/utils/addedEmbed.js');
const { queueOptions } = await import('../src/bot/utils/queueOptions.js');

const SPOTIFY = 'https://open.spotify.com/track/1pKYYY0dkg23sQQXi0Q5zN';
const watch = (id) => `https://www.youtube.com/watch?v=${id}`;
const audio = (id) => `https://media.example/${id}?expire=9999999999`;
const { onBeforeCreateStream } = queueOptions('guild');

let player, soundcloud, results, broken;

beforeEach(async () => {
  for (const method of ['log', 'warn', 'error']) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  player = await setupPlayer(new Client({ intents: [] }));
  soundcloud = player.extractors.get(SoundCloudExtractor.identifier);
  results = [
    { id: 'cover', title: 'Song (Cover)', channel: 'Someone', duration: 200 },
    { id: 'original', title: 'Song', channel: 'Artist', duration: 201 },
    { id: 'upload', title: 'Artist - Song', channel: 'Fan', duration: 200 },
  ];
  broken = new Set();
  ytdlp.mockReset().mockImplementation(async (target) => {
    if (target.startsWith('ytsearch')) return { entries: results };
    const id = target.split('v=')[1];
    if (broken.has(id)) throw new Error('Video unavailable');
    return { id, webpage_url: target, url: audio(id) };
  });
});
afterEach(() => vi.restoreAllMocks());

// Matches are remembered per song, so each test has its own
let number = 0;
const spotifyTrack = (details) =>
  new Track(player, {
    title: `Song ${'!'.repeat(++number)}`,
    author: 'Artist',
    url: SPOTIFY,
    duration: '3:20',
    source: 'spotify',
    ...details,
  });
const open = (track) => onBeforeCreateStream(track, 'spotifySong', { player });
const searches = () => ytdlp.mock.calls.filter(([target]) => target.startsWith('ytsearch'));

describe.each(['spotify', 'apple_music'])('a track from %s', (source) => {
  it('plays the original from YouTube and keeps its own details', async () => {
    const track = spotifyTrack({ source });
    const { title } = track;
    expect(await open(track)).toBe(audio('original'));
    expect(soundUrl(track)).toBe(watch('original'));
    expect(track).toMatchObject({ title, author: 'Artist', url: SPOTIFY, source });
    expect(ytdlp).toHaveBeenCalledTimes(2); // one search, one address
  });
});

it('searches with every artist of a Spotify song, not only the composer', async () => {
  const track = spotifyTrack({ author: 'Vivaldi' });
  track.setMetadata({ source: { artists: [{ name: 'Vivaldi' }, { name: 'Joshua Bell' }] } });
  await open(track);
  expect(searches()[0][0]).toContain('Vivaldi, Joshua Bell Song');
});

it('takes the next video when the best one cannot be opened', async () => {
  broken.add('original');
  const track = spotifyTrack();
  expect(await open(track)).toBe(audio('upload'));
});

it.each([
  ['finds nothing', () => (results = [])],
  ['opens nothing', () => ['original', 'upload'].forEach((id) => broken.add(id))],
  ['does not answer', () => ytdlp.mockRejectedValue(new Error('network'))],
])(
  'leaves the track to the library, which asks SoundCloud, when YouTube %s',
  async (_, arrange) => {
    arrange();
    const track = spotifyTrack();
    expect(await open(track)).toBeNull();
    expect(track.bridgedTrack).toBeNull();
  }
);

it('searches again after a search that failed', async () => {
  const track = spotifyTrack();
  ytdlp.mockRejectedValueOnce(new Error('network'));
  expect(await open(track)).toBeNull();
  expect(await open(track)).toBe(audio('original'));
});

it('stays with its recording when it is opened again', async () => {
  const track = spotifyTrack();
  await open(track);
  results = [{ id: 'other', title: 'Song', channel: 'Artist', duration: 200 }];
  expect(await open(track)).toBe(audio('original'));
  expect(ytdlp).toHaveBeenCalledTimes(2);
});

it('stays with a recording from SoundCloud too', async () => {
  const track = spotifyTrack();
  const url = 'https://soundcloud.com/artist/song';
  track.bridgedTrack = new Track(player, { title: 'Song', url, source: 'soundcloud' });
  soundcloud.openStream = vi.fn(async () => 'https://cf.example/a.m3u8');
  expect(await open(track)).toBe('https://cf.example/a.m3u8');
  expect(soundcloud.openStream).toHaveBeenCalledWith(track.bridgedTrack);
  expect(ytdlp).not.toHaveBeenCalled();
});

it('finds another recording when the known one is gone', async () => {
  const track = spotifyTrack();
  track.bridgedTrack = new Track(player, { title: 'Song', url: watch('gone'), source: 'youtube' });
  broken.add('gone');
  expect(await open(track)).toBe(audio('original'));
  expect(soundUrl(track)).toBe(watch('original'));
});

it('is ready at once after it was prepared', async () => {
  const track = spotifyTrack();
  await prepareOriginal(player, track);
  expect(soundUrl(track)).toBe(watch('original'));
  ytdlp.mockClear();
  expect(await open(track)).toBe(audio('original'));
  expect(ytdlp).not.toHaveBeenCalled();
});

it('only searches for the next track of a long queue', async () => {
  const tracks = Array.from({ length: 100 }, () => spotifyTrack());
  player.events.emit('audioTracksAdd', queueWith(tracks), tracks);
  await vi.waitFor(() => expect(soundUrl(tracks[0])).toBe(watch('original')));
  expect(searches()).toHaveLength(1);
});

function queueWith(tracks) {
  return { guild: { id: 'guild' }, isPlaying: () => true, tracks: { store: tracks } };
}

describe('a saved track', () => {
  const reload = (track) => restoreTrack(player, JSON.parse(JSON.stringify(saveTrack(track))));

  it.each([
    SPOTIFY,
    'https://music.apple.com/us/album/song/1440651216?i=1440651237',
    'https://music.apple.com/us/song/song/1440651237',
  ])('comes back from %s with its recording and length', async (url) => {
    const track = spotifyTrack({ url });
    await open(track);
    ytdlp.mockClear();

    const restored = reload(track);
    expect(restored).toMatchObject({ url, title: track.title, author: 'Artist' });
    expect(restored.bridgedTrack.durationMS).toBe(200_000);
    expect(await open(restored)).toBe(audio('original'));
    expect(searches()).toHaveLength(0);
  });

  it('is matched when it plays if that did not happen before', async () => {
    const restored = reload(spotifyTrack());
    expect(restored.bridgedTrack).toBeNull();
    expect(await open(restored)).toBe(audio('original'));
  });

  it('from YouTube does not keep a stand-in from another source', () => {
    const track = spotifyTrack({ url: watch('mine'), source: 'youtube' });
    track.bridgedTrack = new Track(player, { url: watch('other'), source: 'youtube' });
    expect(soundUrl(track)).toBe(watch('mine'));
    expect(saveTrack(track).soundUrl).toBeUndefined();
  });

  it('is looked up when its artist is unknown', () => {
    expect(restoreTrack(player, { url: SPOTIFY, title: 'Song', durationMs: 1000 })).toBeNull();
  });
});

describe('the "Added to Queue" message', () => {
  const NOTE = 'SoundCloud only gives a 30-second preview of this song.';
  const text = (formats, source = 'soundcloud') => {
    const track = new Track(player, { title: 'Song', url: 'https://soundcloud.com/a/b', source });
    track.setMetadata({ media: { transcodings: formats } });
    const request = { query: '', user: { tag: 'me' }, viaSoundcloud: false };
    return addedEmbed({ track }, request).data.description;
  };

  it('says when a song is only a preview', () => {
    expect(text([{ snipped: true }, { snipped: true }])).toContain(NOTE);
  });

  it('does not say so for whole songs', () => {
    expect(text([{ snipped: true }, { snipped: false }])).not.toContain(NOTE);
    expect(text([])).not.toContain(NOTE);
  });
});
