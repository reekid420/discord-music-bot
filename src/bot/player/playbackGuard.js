import { QueueRepeatMode } from 'discord-player';

/**
 * Notices tracks that end without having played, tries each once more, then
 * gives up on it. discord-player reports such a track as finished normally.
 *
 * Its handlers rely on discord-player picking the next track in the same tick
 * as it emits `playerFinish` and `playerSkip`.
 */

const NO_STREAM = 'ERR_NO_STREAM';
const MAX_ATTEMPTS = 2;

// Less than this heard, or less than half of a shorter track, is "did not play".
const MIN_PLAYED_MS = 5_000;
const MIN_PLAYED_UNKNOWN_LENGTH_MS = 500;

/** Send a short message to the text channel a queue was started from. */
export function sendNotice(queue, content) {
  const channel = queue.metadata?.channel;
  if (!channel?.send) return;
  Promise.resolve()
    .then(() => channel.send({ content, allowedMentions: { parse: [] } }))
    .catch((err) => console.error(`[Player] Could not send notice: ${err?.message ?? err}`));
}

/**
 * @param {object} [options]
 * @param {(track: import('discord-player').Track) => void} [options.onFailure]
 *   Runs after each failed attempt
 * @param {(track: import('discord-player').Track) => string | null | undefined} [options.addressKind]
 *   The kind of address a track was played from, for the log
 * @param {(track: import('discord-player').Track) => string | null | undefined} [options.reasonFor]
 *   A sentence that says why a track cannot be played, if that is known
 */
export function createPlaybackGuard({
  onFailure = () => {},
  addressKind = () => null,
  reasonFor = () => null,
} = {}) {
  /** @type {WeakMap<object, { startMs: number, failed: boolean, noStream: boolean }>} */
  const states = new WeakMap();
  /** @type {WeakMap<object, number>} failed attempts per track */
  const attempts = new WeakMap();
  const skipped = new WeakSet();
  const suspended = new WeakSet();

  function stateOf(queue) {
    let state = states.get(queue);
    if (!state) {
      state = { startMs: 0, failed: false, noStream: false };
      states.set(queue, state);
    }
    return state;
  }

  /** Keep loop mode from repeating a failed track when the next one is picked. */
  function suspendRepeat(queue) {
    if (suspended.has(queue)) return;
    const mode = queue.repeatMode;
    suspended.add(queue);
    queue.setRepeatMode(QueueRepeatMode.OFF);
    queueMicrotask(() => {
      suspended.delete(queue);
      queue.setRepeatMode(mode);
    });
  }

  function didNotPlay(queue, track, startMs) {
    const status = queue.connection?.state.status;
    if (queue.deleted || !status || status === 'destroyed' || status === 'disconnected') {
      return false; // the voice connection ended, not the track
    }
    const playedMs = queue.node.streamTime;
    if (!track.durationMS) return playedMs < MIN_PLAYED_UNKNOWN_LENGTH_MS;
    const remainingMs = Math.max(0, track.durationMS - startMs);
    return playedMs < Math.min(MIN_PLAYED_MS, remainingMs / 2);
  }

  function giveUp(queue, track, source = '') {
    attempts.delete(track);
    stateOf(queue).failed = true;
    suspendRepeat(queue);
    const reason = reasonFor(track);
    const why = reason ? ` ${reason}` : '';
    console.error(`[Player] Could not play: ${track.title}${source}${why && `.${why}`}`);
    sendNotice(queue, `⚠️ Couldn't play **${track.title}**, skipping it.${why}`);
  }

  return {
    /** Sound started, from the beginning or after a seek. */
    onTrigger(queue) {
      stateOf(queue).startMs = queue.node.playbackTime;
    },

    /** @returns {boolean} true if the track was skipped while it was still loading */
    onStart(queue, track) {
      stateOf(queue).failed = false;
      if (!skipped.has(track)) return false;
      queue.node.skip();
      return true;
    },

    onSkip(queue, track, reason) {
      if (reason === NO_STREAM) {
        const state = stateOf(queue);
        state.noStream = true;
        queueMicrotask(() => {
          state.noStream = false;
        });
        if (skipped.delete(track)) return;
        giveUp(queue, track);
        return;
      }
      skipped.add(track);
      // A paused player never reaches the end of a stopped track.
      if (queue.node.isPaused()) queue.node.resume();
    },

    onFinish(queue, track) {
      const state = stateOf(queue);
      if (state.noStream) return; // already handled in onSkip
      const { startMs } = state;
      state.startMs = 0;

      if (skipped.delete(track) || !didNotPlay(queue, track, startMs)) {
        attempts.delete(track);
        state.failed = false;
        return;
      }

      const kind = addressKind(track);
      const source = kind ? ` (${kind} address)` : '';
      onFailure(track);
      const failures = (attempts.get(track) ?? 0) + 1;
      if (failures >= MAX_ATTEMPTS) {
        giveUp(queue, track, source);
        return;
      }
      console.warn(`[Player] Ended without playing, trying once more: ${track.title}${source}`);
      attempts.set(track, failures);
      suspendRepeat(queue);
      queue.tracks.store.unshift(track);
    },

    /** Whether the queue's most recent track failed. */
    lastTrackFailed: (queue) => stateOf(queue).failed,
  };
}
