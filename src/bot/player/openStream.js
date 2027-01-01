import { needsOriginal, openOriginal } from './originalAudio.js';
import { openSoundCloud } from './SoundCloudOpenExtractor.js';

/**
 * For a queue's `onBeforeCreateStream`: the address of a track's sound, for sources that the
 * library does not open well itself. With null it opens the track its own way.
 */
export async function openStream(track, _queryType, queue) {
  if (needsOriginal(track)) return openOriginal(queue.player, track);
  return openSoundCloud(track, queue.player);
}
