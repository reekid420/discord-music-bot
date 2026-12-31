import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHlsTimeout } from '../src/bot/player/hlsTimeout.js';

const track = { title: 'Song', url: 'https://www.youtube.com/watch?v=song' };
const options = { queue: true, seek: 60_000, transitionMode: false };
let youtube, queue, watch;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  youtube = {
    addressKind: vi.fn(() => 'HLS'),
    waitForNormalAddress: vi.fn(() => new Promise((resolve) => setTimeout(resolve, 2_000))),
    forgetAddress: vi.fn(),
  };
  queue = {
    deleted: false,
    currentTrack: track,
    node: { isBuffering: vi.fn(() => true), play: vi.fn().mockResolvedValue() },
  };
  watch = createHlsTimeout(youtube);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('switches to the normal address once it is ready, with the same options', async () => {
  watch(queue, track, options);
  await vi.advanceTimersByTimeAsync(7_999);
  expect(queue.node.play).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(youtube.forgetAddress).toHaveBeenCalledExactlyOnceWith(track.url);
  expect(queue.node.play).toHaveBeenCalledExactlyOnceWith(track, { ...options, queue: false });
});

it.each([
  ['sound arrived', () => queue.node.isBuffering.mockReturnValue(false)],
  ['another track plays', () => (queue.currentTrack = { title: 'Next' })],
  ['the queue was deleted', () => (queue.deleted = true)],
  ['the track was opened again', () => watch(queue, track, options)],
])('leaves the stream alone when %s', async (_name, change) => {
  // Before the limit, and while waiting for the normal address
  for (const after of [3_000, 7_000]) {
    queue.deleted = false;
    queue.currentTrack = track;
    queue.node.isBuffering.mockReturnValue(true);
    youtube.addressKind.mockReturnValue('HLS');
    watch(queue, track, options);
    await vi.advanceTimersByTimeAsync(after);
    youtube.addressKind.mockReturnValue('normal');
    change();
    await vi.advanceTimersByTimeAsync(20_000);
  }
  expect(queue.node.play).not.toHaveBeenCalled();
  expect(youtube.forgetAddress).not.toHaveBeenCalled();
});

it.each(['normal', null])('does not time an address of kind %s', async (kind) => {
  youtube.addressKind.mockReturnValue(kind);
  watch(queue, track, options);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(queue.node.play).not.toHaveBeenCalled();
});

it('logs a switch that fails', async () => {
  queue.node.play.mockRejectedValue(new Error('no address'));
  watch(queue, track, options);
  await vi.advanceTimersByTimeAsync(8_000);
  expect(console.error).toHaveBeenCalledWith('[Player] Could not switch address: no address');
});
