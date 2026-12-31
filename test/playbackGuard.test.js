import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { createPlaybackGuard, sendNotice } = await import('../src/bot/player/playbackGuard.js');

const NOTICE = "⚠️ Couldn't play **Song**, skipping it.";

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

function makeQueue({ streamTime = 0, status = 'ready', repeatMode = 0 } = {}) {
  const send = vi.fn().mockResolvedValue();
  return {
    send,
    metadata: { channel: { send } },
    connection: { state: { status } },
    deleted: false,
    repeatMode,
    setRepeatMode(mode) {
      this.repeatMode = mode;
    },
    tracks: { store: [] },
    node: { streamTime, playbackTime: 0, isPaused: () => false, resume: vi.fn(), skip: vi.fn() },
  };
}

const makeTrack = (durationMS = 200_000) => ({ title: 'Song', durationMS });
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('a track that ends without having played', () => {
  it('is tried once more, then reported and left', async () => {
    const guard = createPlaybackGuard();
    const queue = makeQueue();
    const track = makeTrack();

    guard.onFinish(queue, track);
    expect(queue.tracks.store).toEqual([track]);
    await settle();
    expect(queue.send).not.toHaveBeenCalled();

    queue.tracks.store = [];
    guard.onFinish(queue, track);
    await settle();
    expect(queue.tracks.store).toEqual([]);
    expect(queue.send).toHaveBeenCalledExactlyOnceWith({
      content: NOTICE,
      allowedMentions: { parse: [] },
    });
    expect(guard.lastTrackFailed(queue)).toBe(true);
  });

  it('is logged with the kind of address each attempt used', () => {
    let kind = 'HLS';
    const guard = createPlaybackGuard({
      addressKind: () => kind,
      onFailure: () => (kind = 'normal'), // as when the HLS address is dropped
    });
    const queue = makeQueue();
    const track = makeTrack();
    guard.onFinish(queue, track);
    expect(console.warn).toHaveBeenCalledWith(
      '[Player] Ended without playing, trying once more: Song (HLS address)'
    );
    guard.onFinish(queue, track);
    expect(console.error).toHaveBeenCalledWith('[Player] Could not play: Song (normal address)');
  });

  it.each([1, 2])('is not repeated by loop mode %i, which is kept', async (repeatMode) => {
    const guard = createPlaybackGuard();
    const queue = makeQueue({ repeatMode });
    guard.onFinish(queue, makeTrack());
    expect(queue.repeatMode).toBe(0);
    await settle();
    expect(queue.repeatMode).toBe(repeatMode);
  });

  it('gets a new attempt after it has played', () => {
    const guard = createPlaybackGuard();
    const queue = makeQueue();
    const track = makeTrack();
    guard.onFinish(queue, track);
    queue.node.streamTime = 200_000;
    guard.onFinish(queue, track);
    queue.node.streamTime = 0;
    queue.tracks.store = [];
    guard.onFinish(queue, track);
    expect(queue.tracks.store).toEqual([track]);
  });
});

describe('a track that ends normally', () => {
  it.each([
    ['a long track', 200_000, 0, 60_000],
    ['a short clip', 3_000, 0, 2_900],
    ['a seek close to the end', 200_000, 198_000, 1_900],
    ['a track of unknown length', 0, 0, 1_000],
  ])('is not retried: %s', async (_name, durationMS, startMs, streamTime) => {
    const guard = createPlaybackGuard();
    const queue = makeQueue({ streamTime });
    queue.node.playbackTime = startMs;
    guard.onTrigger(queue);
    guard.onFinish(queue, makeTrack(durationMS));
    await settle();
    expect(queue.tracks.store).toEqual([]);
    expect(queue.send).not.toHaveBeenCalled();
  });

  it.each(['destroyed', 'disconnected'])('is not retried when voice is %s', (status) => {
    const guard = createPlaybackGuard();
    const queue = makeQueue({ status });
    guard.onFinish(queue, makeTrack());
    expect(queue.tracks.store).toEqual([]);
  });
});

describe('skipping', () => {
  it('does not count as a failure, and works while paused', () => {
    const guard = createPlaybackGuard();
    const queue = makeQueue();
    queue.node.isPaused = () => true;
    const track = makeTrack();
    guard.onSkip(queue, track, 'MANUAL');
    expect(queue.node.resume).toHaveBeenCalledTimes(1);
    guard.onFinish(queue, track);
    expect(queue.tracks.store).toEqual([]);
  });

  it('a track that is still loading takes effect when it starts', () => {
    const guard = createPlaybackGuard();
    const queue = makeQueue();
    const track = makeTrack();
    guard.onSkip(queue, track, 'MANUAL');
    expect(guard.onStart(queue, track)).toBe(true);
    expect(queue.node.skip).toHaveBeenCalledTimes(1);
  });
});

it('reports a track without a stream once, without another attempt', async () => {
  const guard = createPlaybackGuard();
  const queue = makeQueue();
  const track = makeTrack();
  guard.onSkip(queue, track, 'ERR_NO_STREAM');
  guard.onFinish(queue, track);
  await settle();
  expect(queue.tracks.store).toEqual([]);
  expect(queue.send).toHaveBeenCalledTimes(1);
  expect(guard.lastTrackFailed(queue)).toBe(true);
});

it('survives a notice that cannot be sent, or has nowhere to go', async () => {
  const channel = { send: vi.fn().mockRejectedValue(new Error('Missing Access')) };
  sendNotice({ metadata: { channel } }, 'text');
  sendNotice({ metadata: {} }, 'text');
  await settle();
  expect(console.error).toHaveBeenCalledWith('[Player] Could not send notice: Missing Access');
});
