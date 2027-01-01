import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('discord-player', async (importOriginal) => ({
  ...(await importOriginal()),
  Player: class {
    events = new EventEmitter();
    extractors = { loadMulti: async () => {}, register: async () => {}, get: () => undefined };
    on() {}
  },
}));
const prefetchNext = vi.hoisted(() => vi.fn());
vi.mock('../src/bot/player/prefetch.js', () => ({ createPrefetcher: () => prefetchNext }));
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: vi.fn() }));
vi.mock('../src/bot/utils/queuePersist.js', () => ({
  captureQueueSnapshot: vi.fn(),
  clearQueueSnapshot: vi.fn(),
  keepForReplay: vi.fn(),
  savePlayingQueues: vi.fn(),
}));
vi.mock('../src/db/database.js', () => ({ getGuildSettings: () => ({ auto_leave_s: 0 }) }));

const { setupPlayer } = await import('../src/bot/player/setup.js');
const { captureQueueSnapshot, clearQueueSnapshot, keepForReplay, savePlayingQueues } =
  await import('../src/bot/utils/queuePersist.js');
const { serializeTrack } = await import('../src/bot/utils/trackDto.js');
const { castVote, clearVotes, getVoteState } = await import('../src/bot/utils/voteSkip.js');

const settle = () => new Promise((resolve) => setImmediate(resolve));
const track = { title: 'Song', durationMS: 200_000 };
let client, events, queue;

beforeEach(async () => {
  for (const method of ['log', 'warn', 'error']) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  client = Object.assign(new EventEmitter(), { user: { id: 'bot' } });
  ({ events } = await setupPlayer(client));
  captureQueueSnapshot.mockClear();
  clearQueueSnapshot.mockClear();
  keepForReplay.mockClear();
  queue = {
    guild: { id: 'guild', name: 'Guild', members: { cache: new Map() } },
    metadata: { channel: { send: vi.fn().mockResolvedValue() } },
    connection: { state: { status: 'ready' } },
    repeatMode: 0,
    setRepeatMode: vi.fn(),
    tracks: { store: [] },
    isPlaying: () => true,
    node: { streamTime: 0, playbackTime: 0, isPaused: () => false },
    delete: vi.fn(),
  };
});

afterEach(() => {
  clearVotes('guild');
  vi.restoreAllMocks();
});

function vote() {
  const channel = { members: { filter: () => ({ size: 4 }) } };
  castVote('guild', 'user', 'song', channel, 0.5, () => {});
  expect(getVoteState('guild')).not.toBeNull();
}

it('clears votes when a track starts, even the same track again', () => {
  vote();
  events.emit('playerStart', queue, track);
  expect(getVoteState('guild')).toBeNull();
});

it('sends the same track object as every other update when a track starts', () => {
  const started = vi.fn();
  client.on('playerTrackStart', started);
  const full = {
    ...track,
    author: 'Artist',
    duration: '3:20',
    thumbnail: 'https://example.com/a.jpg',
    url: 'https://example.com/a',
    requestedBy: { tag: 'user#0' },
  };
  events.emit('playerStart', queue, full);
  expect(started).toHaveBeenCalledExactlyOnceWith('guild', serializeTrack(full), queue);
  // What the page reads from it
  expect(started.mock.calls[0][1]).toMatchObject({
    title: 'Song',
    artist: 'Artist',
    duration: '3:20',
    durationMs: 200_000,
    thumbnail: full.thumbnail,
    url: full.url,
    requestedBy: 'user#0',
  });
});

it('reports a deleted queue as disconnected and clears its votes', () => {
  const disconnected = vi.fn();
  client.on('playerDisconnect', disconnected);
  vote();
  events.emit('queueDelete', queue);
  expect(disconnected).toHaveBeenCalledExactlyOnceWith('guild');
  expect(getVoteState('guild')).toBeNull();
});

describe('skip log', () => {
  it('says error only when no stream could be opened', () => {
    events.emit('playerSkip', queue, track, 'MANUAL');
    expect(console.log).toHaveBeenCalledWith('[Player] Track skipped (MANUAL): Song');
    expect(console.error).not.toHaveBeenCalled();
    events.emit('playerSkip', queue, track, 'ERR_NO_STREAM');
    expect(console.error).toHaveBeenCalledWith(
      '[Player] Track skipped (error: ERR_NO_STREAM): Song'
    );
  });
});

describe('the saved queue', () => {
  it('is saved, and the next track prepared, after the dashboard changed the order', () => {
    prefetchNext.mockClear();
    client.emit('playerQueueEdited', queue);
    expect(captureQueueSnapshot).toHaveBeenCalledExactlyOnceWith('guild');
    expect(prefetchNext).toHaveBeenCalledExactlyOnceWith(queue);
  });

  it('is kept when the last track failed', async () => {
    events.emit('playerSkip', queue, track, 'ERR_NO_STREAM');
    events.emit('emptyQueue', queue);
    await settle();
    expect(captureQueueSnapshot).not.toHaveBeenCalled();
    expect(clearQueueSnapshot).not.toHaveBeenCalled();
    expect(keepForReplay).toHaveBeenCalledExactlyOnceWith('guild');
  });

  it('is cleared when the last track played to its end', () => {
    queue.node.streamTime = 200_000;
    events.emit('playerFinish', queue, track);
    events.emit('emptyQueue', queue);
    expect(clearQueueSnapshot).toHaveBeenCalledWith('guild');
  });

  it('is left to /replay when the bot leaves', () => {
    events.emit('queueDelete', queue);
    expect(keepForReplay).toHaveBeenCalledExactlyOnceWith('guild');
  });

  it('is saved at once on a pause, but not when a paused queue is stopped', () => {
    events.emit('playerPause', queue);
    events.emit('playerResume', queue); // the library does this after emptying the queue
    expect(captureQueueSnapshot).toHaveBeenCalledExactlyOnceWith('guild');
  });
});

describe('player errors', () => {
  const aborted = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });

  it('tells the channel and starts over when voice does not connect', async () => {
    queue.connection.state.status = 'connecting';
    events.emit('error', queue, aborted);
    await settle();
    expect(queue.metadata.channel.send.mock.calls[0][0].content).toMatch(
      "Couldn't connect to the voice channel"
    );
    expect(queue.delete).toHaveBeenCalledTimes(1);
  });

  it('leaves the queue alone for other errors', () => {
    events.emit('error', queue, aborted);
    events.emit('error', queue, new Error('decode'));
    expect(queue.delete).not.toHaveBeenCalled();
  });
});

it('saves playing queues every 15 seconds', async () => {
  vi.useFakeTimers();
  try {
    const player = await setupPlayer(client);
    vi.advanceTimersByTime(14_999);
    expect(savePlayingQueues).not.toHaveBeenCalled();
    vi.advanceTimersByTime(15_001);
    expect(savePlayingQueues.mock.calls).toEqual([[player], [player]]);
  } finally {
    vi.useRealTimers();
  }
});
