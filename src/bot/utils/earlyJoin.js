/** @type {WeakMap<object, { pending: number, joined: boolean }>} requests per queue */
const requests = new WeakMap();

/**
 * Join the voice channel while a song is still being looked up, so that both
 * take place at the same time.
 *
 * @param {import('discord-player').Player} player
 * @param {import('discord.js').VoiceBasedChannel} vc
 * @param {object} nodeOptions Options for a new queue
 */
export async function joinEarly(player, vc, nodeOptions) {
  const queue = player.nodes.create(vc.guild, nodeOptions);
  const request = requests.get(queue) ?? { pending: 0, joined: false };
  requests.set(queue, request);
  request.pending++;

  if (!queue.channel) {
    request.joined = true;
    // Does not wait for the connection. player.play() tries again if this fails.
    await queue.connect(vc).catch((err) => console.warn(`[Voice] Early join: ${err.message}`));
  }

  return {
    queue,

    /** For player.play(): stop if the queue was deleted during the lookup. */
    afterSearch: async (result) => {
      if (queue.deleted) throw new Error('Cancelled');
      return result;
    },

    /** Leave again if the lookup failed and the bot only joined for it. */
    finish(succeeded) {
      request.pending--;
      if (succeeded) request.joined = false;
      const idle = !queue.currentTrack && queue.tracks.size === 0;
      if (request.pending === 0 && request.joined && idle && !queue.deleted) queue.delete();
    },
  };
}
