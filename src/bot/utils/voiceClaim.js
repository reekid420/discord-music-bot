/** @type {Set<string>} servers where a person asked for music since the start */
const requested = new Set();

/** A person asked for music here, so the bot no longer resumes a queue by itself. */
export function noteRequest(guildId) {
  requested.add(guildId);
}

/** Whether a person asked for music in this server since the bot started. */
export function wasRequested(guildId) {
  return requested.has(guildId);
}

/**
 * Make sure a song request plays in the requester's own voice channel.
 *
 * The bot serves one channel per server. A request from another channel is
 * refused, unless the bot is idle and alone: then it moves to the requester.
 *
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 * @param {import('discord.js').VoiceBasedChannel} vc The requester's channel
 * @returns {string | null} Why the request is refused, or null to go ahead
 */
export function claimVoiceChannel(interaction, vc) {
  const refusal = findRefusal(interaction, vc);
  if (!refusal) noteRequest(interaction.guild.id);
  return refusal;
}

function findRefusal(interaction, vc) {
  const { client, guild } = interaction;
  const queue = client.player.queues.get(guild.id);
  const current = guild.members.cache.get(client.user.id)?.voice?.channel ?? queue?.channel;
  if (!current || current.id === vc.id) return null;

  const refusal = `I'm playing in <#${current.id}>. Join that channel to add songs.`;
  const alone = current.members.filter((m) => !m.user.bot).size === 0;
  const idle = !queue || (!queue.currentTrack && queue.tracks.size === 0);
  if (!alone || !idle || !vc.joinable) return refusal;

  // Without a queue, playing opens a new connection, which moves the bot.
  if (!queue?.connection) return null;

  // player.play() never moves an existing queue. Rejoining moves the live
  // connection; leaving first would let the late "left" event delete the queue.
  if (!queue.connection.rejoin({ channelId: vc.id })) return refusal;
  queue.channel = vc;
  queue.setMetadata({ channel: interaction.channel, guild });
  return null;
}
