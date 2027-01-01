import { Player, QueryType, Track } from 'discord-player';
import { Client } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  getAllLocalFiles: vi.fn(),
  getGuildSettings: () => ({}),
  getQueueSnapshot: vi.fn(),
  saveQueueSnapshot: vi.fn(),
  resolvePlaylistByName: () => ({ id: 1 }),
  getPlaylistTracks: vi.fn(),
}));
vi.mock('../src/db/database.js', async (importOriginal) => ({
  ...(await importOriginal()),
  ...db,
}));

const { queueSavedTracks, restoreTrack, saveTrack } =
  await import('../src/bot/player/savedTracks.js');
const { savePlayingQueues } = await import('../src/bot/utils/queuePersist.js');
const { YoutubeDlpExtractor } = await import('../src/bot/player/YoutubeDlpExtractor.js');
const { TikTokExtractor } = await import('../src/bot/player/TikTokExtractor.js');
const { SoundCloudExtractor } = await import('@discord-player/extractor');

const YOUTUBE = 'https://www.youtube.com/watch?v=aaaaaaaaaaa';
const vc = { id: 'vc', guild: { id: 'guild' } };
const makeTrack = (url, title = url) => new Track(player, { url, title, duration: '3:00' });
const saved = (url, rest) => ({ url, title: url, durationMs: 180_000, ...rest });

let player, queue, finishStart;

/** A queue that keeps tracks and records how the first one is started. */
function makeQueue() {
  const added = [];
  let released = Promise.resolve();
  return {
    id: 'guild',
    guild: vc.guild,
    added,
    deleted: false,
    channel: vc,
    currentTrack: null,
    tracks: { size: 0, toArray: () => added.slice(1) },
    addTrack: vi.fn((tracks) => added.push(...[tracks].flat())),
    isPlaying: () => queue.currentTrack !== null,
    connect: vi.fn(async () => {}),
    delete: vi.fn(() => (queue.deleted = true)),
    node: {
      volume: 70,
      getTimestamp: () => ({ current: { value: 42_000 } }),
      play: vi.fn(() => {
        queue.currentTrack = added[0];
        return new Promise((resolve) => (finishStart = resolve));
      }),
    },
    tasksQueue: {
      acquire: () => ({ getTask: () => released }),
      release: vi.fn(),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  db.getAllLocalFiles.mockReturnValue([]);
  player = new Player(new Client({ intents: [] }), { skipFFmpeg: true });
  queue = makeQueue();
  vi.spyOn(player.nodes, 'create').mockImplementation(() => queue);
  vi.spyOn(player, 'search').mockImplementation(async (url) => ({
    playlist: null,
    tracks: [makeTrack(url)],
  }));
});

const run = (list, options) =>
  queueSavedTracks({ player, vc, nodeOptions: {}, saved: list, ...options });

describe('restoreTrack', () => {
  it.each([
    ['YouTube', YOUTUBE, YoutubeDlpExtractor],
    ['SoundCloud', 'https://soundcloud.com/artist/song', SoundCloudExtractor],
    ['TikTok', 'https://www.tiktok.com/@someone/video/7123456789', TikTokExtractor],
  ])('builds a %s track its extractor accepts', async (_name, url, Extractor) => {
    const track = restoreTrack(player, saved(url, { title: 'A\\_b', author: 'Me' }));
    expect(track).toMatchObject({ url, title: 'A\\_b', author: 'Me', duration: '03:00' });
    const type = track.queryType || QueryType.ARBITRARY; // what the library falls back to
    expect(await Extractor.prototype.validate.call({}, url, type)).toBeTruthy();
    expect(saveTrack(track)).toMatchObject({ url, title: 'A\\_b', durationMs: 180_000 });
  });

  it.each([
    ['an uploaded file', saved('/uploads/song.mp3')],
    ['a link to a file', saved('https://example.com/song.mp3')],
    ['a video in a playlist', saved(`${YOUTUBE}&list=PL1`)],
    ['a SoundCloud set', saved('https://soundcloud.com/artist/sets/mine')],
    ['a short TikTok link', saved('https://vm.tiktok.com/abc')],
    ['an old snapshot', { url: YOUTUBE, title: 'Old' }],
    ['a live stream', saved(YOUTUBE, { durationMs: 0 })],
  ])('leaves %s to a lookup', (_name, item) => {
    expect(restoreTrack(player, item)).toBeNull();
  });
});

describe('queueSavedTracks', () => {
  it('queues known tracks without a lookup and starts at the saved position', async () => {
    const list = ['a', 'b', 'c'].map((id) => saved(`https://youtube.com/watch?v=${id}`));
    const result = await run(list, { startAt: 42_000 });
    expect(result).toMatchObject({ added: 3, cancelled: false, first: { url: list[0].url } });
    expect(player.search).not.toHaveBeenCalled();
    expect(queue.node.play).toHaveBeenCalledExactlyOnceWith(null, { seek: 42_000 });
    expect(queue.added.map((t) => t.url)).toEqual(list.map((t) => t.url));
    // The first track is alone in the queue when it starts
    expect(queue.addTrack.mock.calls[0][0]).toBeInstanceOf(Track);
    expect(queue.tasksQueue.release).not.toHaveBeenCalled();
    finishStart();
    await vi.waitFor(() => expect(queue.tasksQueue.release).toHaveBeenCalledOnce());
  });

  it('keeps the order when only some tracks need a lookup', async () => {
    db.getAllLocalFiles.mockReturnValue([{ filepath: '/uploads/a.mp3' }]);
    const urls = [YOUTUBE, '/uploads/a.mp3', '/etc/other.mp3', `${YOUTUBE}b`];
    expect(await run(urls.map((u) => saved(u)))).toMatchObject({ added: 4 });
    expect(queue.added.map((t) => t.url)).toEqual(urls);
    expect(player.search.mock.calls.map(([u, o]) => [u, o.searchEngine])).toEqual([
      ['/uploads/a.mp3', QueryType.FILE],
      ['/etc/other.mp3', QueryType.AUTO],
    ]);
  });

  it('skips a missing first track and starts the next one from its beginning', async () => {
    player.search.mockResolvedValueOnce({ playlist: null, tracks: [] });
    const result = await run([saved('/gone.mp3'), saved(YOUTUBE)], { startAt: 42_000 });
    expect(result).toMatchObject({ added: 1, first: { url: YOUTUBE } });
    expect(queue.node.play).toHaveBeenCalledExactlyOnceWith(null, undefined);
  });

  it('stops looking up tracks once the queue is deleted', async () => {
    player.search.mockImplementationOnce(async (url) => {
      queue.deleted = true; // what /stop does
      return { playlist: null, tracks: [makeTrack(url)] };
    });
    const result = await run(['/1.mp3', '/2.mp3', '/3.mp3'].map((u) => saved(u)));
    expect(result).toMatchObject({ added: 0, cancelled: true });
    expect(player.search).toHaveBeenCalledOnce();
    expect(queue.addTrack).not.toHaveBeenCalled();
  });

  it.each([
    ['before a lookup', ['/1.mp3', '/2.mp3'], 0],
    ['before the first track is added', [YOUTUBE, `${YOUTUBE}b`], 1],
  ])('adds nothing if it is no longer wanted %s', async (_name, urls, yes) => {
    let asked = 0;
    const isWanted = () => asked++ < yes;
    expect(
      await run(
        urls.map((u) => saved(u)),
        { isWanted }
      )
    ).toMatchObject({ added: 0 });
    expect(queue.addTrack).not.toHaveBeenCalled();
    expect(queue.node.play).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(queue.tasksQueue.release).toHaveBeenCalledTimes(yes));
  });

  it('keeps going once the first track is queued', async () => {
    let wanted = true;
    queue.addTrack.mockImplementationOnce((track) => {
      queue.added.push(track);
      wanted = false;
    });
    const list = ['/1.mp3', '/2.mp3'].map((u) => saved(u));
    expect(await run(list, { isWanted: () => wanted })).toMatchObject({ added: 2 });
  });

  it('treats a stop while waiting for the queue as cancelled', async () => {
    queue.tasksQueue.acquire = () => ({
      getTask: async () => {
        queue.deleted = true;
        throw new Error('Cancelled');
      },
    });
    expect(await run([saved(YOUTUBE)])).toMatchObject({ added: 0, cancelled: true });
  });

  it('passes on a failure to connect and frees the queue', async () => {
    queue.channel = null;
    queue.connect.mockRejectedValue(new Error('no voice'));
    await expect(run([saved(YOUTUBE)])).rejects.toThrow('no voice');
    await vi.waitFor(() => expect(queue.tasksQueue.release).toHaveBeenCalledOnce());
  });
});

it('saves the position and track details of queues that are playing', () => {
  const idle = { ...makeQueue(), guild: { id: 'idle' } };
  queue.currentTrack = restoreTrack(player, saved(YOUTUBE));
  player.nodes.cache.set('guild', queue).set('idle', idle);
  savePlayingQueues(player);
  expect(db.saveQueueSnapshot).toHaveBeenCalledExactlyOnceWith('guild', {
    current: expect.objectContaining({ url: YOUTUBE, durationMs: 180_000 }),
    position: 42_000,
    tracks: [],
    volume: 70,
    repeatMode: undefined,
    voiceChannelId: 'vc',
    textChannelId: null,
    interrupted: true,
  });
});

describe('commands', () => {
  const interaction = () => ({
    guild: vc.guild,
    guildId: 'guild',
    channel: {},
    user: { id: 'user' },
    member: { voice: { channel: vc }, permissions: { has: () => true } },
    client: { user: { id: 'bot' }, player },
    options: { getString: () => 'mix', getSubcommand: () => 'play' },
    reply: vi.fn(),
    deferReply: vi.fn(),
    followUp: vi.fn(),
  });
  const execute = async (name, i) => (await import(`../src/bot/commands/${name}.js`)).execute(i);

  beforeEach(() => {
    vc.guild.members = { cache: new Map() };
    db.getQueueSnapshot.mockReturnValue({
      current: { url: YOUTUBE, title: 'Old' },
      position: 42_000.7,
      tracks: [{ url: `${YOUTUBE}b`, title: 'Old 2' }],
      volume: 50,
    });
    db.getPlaylistTracks.mockReturnValue([
      { url: YOUTUBE, title: 'One', duration_ms: 180_000, thumbnail: null },
    ]);
  });

  it('/replay restores a snapshot from an older version at its position', async () => {
    const i = interaction();
    await execute('replay', i);
    expect(player.search).toHaveBeenCalledTimes(2);
    expect(queue.node.play).toHaveBeenCalledExactlyOnceWith(null, { seek: 42_000 });
    expect(i.followUp.mock.calls[0][0].embeds[0].data.description).toContain('2/2');
  });

  it.each([
    ['stored details', 180_000],
    ['a lookup', undefined],
  ])('/replay gives tracks from %s to the person who ran it', async (_name, durationMs) => {
    db.getQueueSnapshot.mockReturnValue({
      current: { url: YOUTUBE, title: 'Old', durationMs },
      position: 0,
      tracks: [],
      volume: 50,
    });
    const i = interaction();
    await execute('replay', i);
    const requester =
      durationMs === undefined
        ? player.search.mock.calls[0][1].requestedBy
        : queue.added[0].requestedBy;
    expect(requester).toBe(i.user);
  });

  it('/replay starts a livestream at live', async () => {
    db.getQueueSnapshot.mockReturnValue({
      current: { url: YOUTUBE, title: 'Live', durationMs: 0 },
      position: 600_000,
      tracks: [],
    });
    await execute('replay', interaction());
    expect(queue.node.play).toHaveBeenCalledExactlyOnceWith(null, undefined);
  });

  it.each([
    ['a track is playing', { currentTrack: {} }],
    ['tracks are waiting', { tracks: { size: 1 } }],
  ])('/replay refuses when %s', async (_name, state) => {
    player.nodes.cache.set('guild', Object.assign(queue, state));
    const i = interaction();
    await execute('replay', i);
    expect(i.reply).toHaveBeenCalledExactlyOnceWith({
      content: '❌ Something is already playing. Use /stop first, then /replay.',
      flags: 64,
    });
    expect(i.deferReply).not.toHaveBeenCalled();
    expect(queue.addTrack).not.toHaveBeenCalled();
  });

  it('/playlist play uses the stored details', async () => {
    const i = interaction();
    await execute('playlist', i);
    expect(player.search).not.toHaveBeenCalled();
    expect(queue.added[0]).toMatchObject({ title: 'One', requestedBy: i.user });
    expect(i.followUp).toHaveBeenCalledExactlyOnceWith(
      '📋 Enqueued **1/1** tracks from playlist **mix**.'
    );
  });

  it.each(['replay', 'playlist'])('/%s says so when it was stopped', async (name) => {
    db.getPlaylistTracks.mockReturnValue([{ url: '/1.mp3', title: 'File' }]);
    player.search.mockImplementation(async () => {
      queue.deleted = true;
      return { playlist: null, tracks: [makeTrack(YOUTUBE)] };
    });
    const i = interaction();
    await execute(name, i);
    expect(i.followUp).toHaveBeenCalledExactlyOnceWith({
      content: '⏹️ Playback request cancelled.',
    });
  });
});
