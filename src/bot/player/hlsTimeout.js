import { soundUrl } from './originalAudio.js';

const HLS_TIMEOUT_MS = 6_000;

/**
 * Switches a YouTube track to its normal address when the HLS one gives no
 * sound in time. The stalled stream is replaced while it still buffers, so
 * discord-player neither finishes the track nor starts it twice.
 *
 * @param {import('./YoutubeDlpExtractor.js').YoutubeDlpExtractor} youtube
 * @returns {(queue: object, track: object, options: object) => void} to call when
 *   an address goes to ffmpeg, with the options the track is played with
 */
export function createHlsTimeout(youtube) {
  /** @type {WeakMap<object, object>} the latest stream per queue */
  const latest = new WeakMap();

  return function watch(queue, track, options) {
    const stream = {};
    latest.set(queue, stream);
    const url = soundUrl(track);
    if (youtube.addressKind(url) !== 'HLS') return;

    const isStalled = () =>
      !queue.deleted &&
      latest.get(queue) === stream &&
      queue.currentTrack === track &&
      queue.node.isBuffering();

    const timer = setTimeout(async () => {
      if (!isStalled()) return;
      // Waiting here leaves HLS the chance to start after all
      await youtube.waitForNormalAddress(url);
      if (!isStalled()) return;
      console.warn(`[Player] No sound from the HLS address, using the normal one: ${track.title}`);
      youtube.forgetAddress(url);
      queue.node
        .play(track, { ...options, queue: false })
        .catch((err) => console.error(`[Player] Could not switch address: ${err.message}`));
    }, HLS_TIMEOUT_MS);
    timer.unref();
  };
}
