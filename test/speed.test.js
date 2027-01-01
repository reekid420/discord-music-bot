import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ytdlp = vi.hoisted(() => Object.assign(vi.fn(), { exec: vi.fn() }));
vi.mock('youtube-dl-exec', () => ({ default: ytdlp }));
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: vi.fn() }));

const { ExpiringCache } = await import('../src/bot/player/ExpiringCache.js');
const { createPrefetcher } = await import('../src/bot/player/prefetch.js');
const { TikTokExtractor } = await import('../src/bot/player/TikTokExtractor.js');
const { YoutubeDlpExtractor } = await import('../src/bot/player/YoutubeDlpExtractor.js');
const { joinEarly } = await import('../src/bot/utils/earlyJoin.js');

const HOUR = 3600_000;
const LINK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const SINGLE = { requestOptions: { singleResult: true } };

const settle = () => vi.advanceTimersByTimeAsync(0);

/** What yt-dlp prints for one video whose address works for `hours`. */
function video({ hours = 6, ...extra } = {}) {
  const expire = Math.floor((Date.now() + hours * HOUR) / 1000);
  return {
    id: 'dQw4w9WgXcQ',
    webpage_url: LINK,
    title: 'Song',
    duration: 200,
    url: `https://media.example/audio?expire=${expire}&n=${ytdlp.mock.calls.length}`,
    ...extra,
  };
}

let youtube;

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000_000_000 });
  ytdlp.mockReset().mockImplementation(async () => video());
  youtube = new YoutubeDlpExtractor({ player: {} });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ExpiringCache', () => {
  it('forgets expired entries, and the least recently used one when full', () => {
    const cache = new ExpiringCache(2);
    cache.set('a', 1, Date.now() + 1000);
    cache.set('b', 2, Date.now() + 2000);
    cache.get('a');
    cache.set('c', 3, Date.now() + 2000);
    expect([cache.get('a'), cache.get('b'), cache.get('c')]).toEqual([1, undefined, 3]);
    vi.advanceTimersByTime(1000);
    expect([cache.get('a'), cache.get('c')]).toEqual([undefined, 3]);
  });
});

describe('one yt-dlp run per song', () => {
  it('for a link', async () => {
    const { tracks } = await youtube.handle(LINK, {});
    expect(await youtube.stream(tracks[0])).toMatch('https://media.example/audio');
    expect(ytdlp).toHaveBeenCalledTimes(1);
  });

  it('for text that plays its best match', async () => {
    const { tracks } = await youtube.handle('some song', SINGLE);
    await youtube.stream(tracks[0]);
    expect(ytdlp).toHaveBeenCalledTimes(1);
    expect(ytdlp.mock.calls[0][0]).toBe('ytsearch1:some song');
  });

  it('still waits for available_at', async () => {
    ytdlp.mockImplementation(async () => video({ available_at: Date.now() / 1000 + 4 }));
    const { tracks } = await youtube.handle(LINK, {});
    const opened = vi.fn();
    const pending = youtube.stream(tracks[0]).then(opened);
    await vi.advanceTimersByTimeAsync(4000);
    expect(opened).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    await pending;
    expect(opened).toHaveBeenCalled();
  });
});

describe('text search', () => {
  const list = {
    entries: [
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
    ],
  };

  it('lists five results for the dashboard, without a pause', async () => {
    ytdlp.mockResolvedValue(list);
    const { tracks } = await youtube.handle('some song', {});
    expect(tracks.map((t) => t.title)).toEqual(['A', 'B']);
    expect(ytdlp.mock.calls[0][0]).toBe('ytsearch5:some song');
    expect(ytdlp.mock.calls[0][1]).not.toHaveProperty('sleepRequests');
  });

  it('falls back to the list when the best match cannot be opened', async () => {
    ytdlp.mockRejectedValueOnce(new Error('ERROR: Sign in to confirm your age'));
    ytdlp.mockResolvedValueOnce(list);
    const { tracks } = await youtube.handle('some song', SINGLE);
    expect(tracks).toHaveLength(2);
  });

  it('does not wait for a second search after a timeout', async () => {
    ytdlp.mockRejectedValue(Object.assign(new Error(''), { killed: true }));
    expect((await youtube.handle('some song', SINGLE)).tracks).toEqual([]);
    expect(ytdlp).toHaveBeenCalledTimes(1);
  });

  it('keeps the pause for playlists', async () => {
    ytdlp.mockResolvedValue({ id: 'PL1', ...list });
    await youtube.handle('https://www.youtube.com/playlist?list=PL1', {});
    expect(ytdlp.mock.calls[0][1]).toMatchObject({ sleepRequests: 1 });
  });
});

describe('reusing lookups', () => {
  it('for an hour, with a separate track for each request', async () => {
    const first = await youtube.handle(LINK, { requestedBy: { id: 'a' } });
    const second = await youtube.handle(LINK, { requestedBy: { id: 'b' } });
    expect(ytdlp).toHaveBeenCalledTimes(1);
    expect(second.tracks[0]).not.toBe(first.tracks[0]);
    expect(second.tracks[0].requestedBy.id).toBe('b');
    vi.advanceTimersByTime(HOUR);
    await youtube.handle(LINK, {});
    expect(ytdlp).toHaveBeenCalledTimes(2);
  });

  it('not when they failed or found nothing', async () => {
    ytdlp.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(undefined);
    await youtube.handle(LINK, {});
    await youtube.handle(LINK, {});
    expect((await youtube.handle(LINK, {})).tracks).toHaveLength(1);
  });

  it('for TikTok links', async () => {
    const tiktok = new TikTokExtractor({ player: {} });
    tiktok.createResponse = (playlist, tracks) => ({ playlist, tracks });
    const link = 'https://www.tiktok.com/@a/video/123';
    await tiktok.handle(link, {});
    const { tracks } = await tiktok.handle(link, {});
    expect(tracks[0].title).toBe('Song');
    expect(ytdlp).toHaveBeenCalledTimes(1);
  });
});

describe('reusing stream addresses', () => {
  it('until ten minutes before they expire', async () => {
    ytdlp.mockImplementation(async () => video({ hours: 1 }));
    const first = await youtube.stream({ url: LINK });
    vi.advanceTimersByTime(49 * 60_000);
    expect(await youtube.stream({ url: LINK })).toBe(first);
    vi.advanceTimersByTime(2 * 60_000);
    expect(await youtube.stream({ url: LINK })).not.toBe(first);
  });

  it('not after one did not work', async () => {
    const first = await youtube.stream({ url: LINK });
    youtube.forgetAddress(LINK);
    expect(await youtube.stream({ url: LINK })).not.toBe(first);
  });

  it('joins a lookup that is already running', async () => {
    await Promise.all([youtube.loadAddress(LINK), youtube.stream({ url: LINK })]);
    expect(ytdlp).toHaveBeenCalledTimes(1);
  });
});

it('marks live streams, and keeps the fields the dashboard reads', async () => {
  ytdlp.mockResolvedValue(video({ is_live: true, live_status: 'is_live' }));
  const [track] = (await youtube.handle(LINK, {})).tracks;
  expect(track.live).toBe(true);
  expect(track.raw).toMatchObject({ is_live: true, live_status: 'is_live' });
});

describe('prefetching', () => {
  const queueWith = (...urls) => ({
    isPlaying: () => true,
    tracks: { store: urls.map((url) => ({ url })) },
  });

  it('fetches the next track once', async () => {
    const load = vi.fn().mockRejectedValue(new Error('failed'));
    const prefetchNext = createPrefetcher(load);
    const queue = queueWith('a', 'b');
    prefetchNext(queue);
    await settle();
    prefetchNext(queue);
    await settle();
    expect(load.mock.calls).toEqual([[{ url: 'a' }]]);
  });

  it('fetches a track that was moved to the front after another was prepared', async () => {
    const load = vi.fn(async () => {});
    const prefetchNext = createPrefetcher(load);
    const queue = queueWith('a', 'b');
    prefetchNext(queue);
    await settle();
    queue.tracks.store.reverse();
    prefetchNext(queue);
    await settle();
    expect(load.mock.calls).toEqual([[{ url: 'a' }], [{ url: 'b' }]]);
  });

  it('runs one lookup at a time for all servers', async () => {
    const finish = [];
    const load = vi.fn(() => new Promise((resolve) => finish.push(resolve)));
    const prefetchNext = createPrefetcher(load);
    const changed = queueWith('b');
    prefetchNext(queueWith('a'));
    prefetchNext(changed);
    await settle();
    expect(load.mock.calls).toEqual([[{ url: 'a' }]]);
    changed.tracks.store[0] = { url: 'c' };
    finish[0]();
    await settle();
    expect(load.mock.calls).toEqual([[{ url: 'a' }], [{ url: 'c' }]]);
  });

  it('does nothing before a track plays or after the queue is gone', async () => {
    const load = vi.fn();
    const prefetchNext = createPrefetcher(load);
    prefetchNext({ ...queueWith('a'), isPlaying: () => false });
    prefetchNext({ ...queueWith('a'), deleted: true });
    await settle();
    expect(load).not.toHaveBeenCalled();
  });
});

describe('joining voice during the lookup', () => {
  let queue, player;

  beforeEach(() => {
    queue = {
      channel: null,
      currentTrack: null,
      tracks: { size: 0 },
      deleted: false,
      connect: vi.fn(async (vc) => {
        queue.channel = vc;
      }),
      delete: vi.fn(() => {
        queue.deleted = true;
      }),
    };
    player = { nodes: { create: () => queue } };
  });

  const join = () => joinEarly(player, { id: 'voice', guild: {} }, {});

  it('leaves again when the lookup fails', async () => {
    const joining = await join();
    expect(queue.connect).toHaveBeenCalledTimes(1);
    joining.finish(false);
    expect(queue.delete).toHaveBeenCalledTimes(1);
  });

  it('stays while something plays, or another request is still waiting', async () => {
    const first = await join();
    const second = await join();
    expect(queue.connect).toHaveBeenCalledTimes(1);
    first.finish(false);
    expect(queue.delete).not.toHaveBeenCalled();
    queue.currentTrack = {};
    second.finish(false);
    expect(queue.delete).not.toHaveBeenCalled();
  });

  it('does not leave a channel it was already in', async () => {
    queue.channel = {};
    (await join()).finish(false);
    expect(queue.delete).not.toHaveBeenCalled();
  });

  it('cancels the request when the queue was stopped meanwhile', async () => {
    const joining = await join();
    await expect(joining.afterSearch('result')).resolves.toBe('result');
    queue.delete();
    await expect(joining.afterSearch('result')).rejects.toThrow('Cancelled');
  });
});
