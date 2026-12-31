import { writeVerboseLog } from '../utils/logger.js';

/**
 * Fetches the stream address of the next track while another one plays, so the
 * next track starts without waiting. Runs one lookup at a time for all servers,
 * and tries each track once; if it fails, playing the track looks it up again.
 *
 * @param {(url: string) => Promise<unknown>} loadAddress
 */
export function createPrefetcher(loadAddress) {
  const waiting = new Set();
  const tried = new WeakSet();
  let running = false;

  async function run() {
    if (running) return;
    running = true;
    // Queues added during the loop are visited too
    for (const queue of waiting) {
      waiting.delete(queue);
      const next = !queue.deleted && queue.currentTrack && queue.tracks.store[0];
      if (!next || tried.has(next)) continue;
      tried.add(next);
      try {
        await loadAddress(next.url);
      } catch (err) {
        writeVerboseLog('Prefetch', `${next.url}: ${err?.message?.split('\n')[0]}`);
      }
    }
    running = false;
  }

  /** Call when a track starts or the queue changes. */
  return function prefetchNext(queue) {
    waiting.add(queue);
    void run();
  };
}
