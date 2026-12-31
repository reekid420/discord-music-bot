/**
 * Give a stream its own `pipe()`, for the player's ffmpeg. Since Node 26 the usual one can skip
 * the `write` method of that ffmpeg, which then fails with "The _write() method is not implemented".
 *
 * @param {import('node:stream').Readable} source
 * @param {() => void} onStop  Called when the player's ffmpeg has ended
 */
export function feedPlayer(source, onStop) {
  source.pipe = (player) => {
    // The player's stream itself never sends 'close'.
    player.process.once('exit', onStop);
    source.on('data', (chunk) => {
      if (player.process && !player.write(chunk)) source.pause();
    });
    player.on('drain', () => source.resume());
    source.once('end', () => player.process && player.end());
    return player;
  };
  return source;
}
