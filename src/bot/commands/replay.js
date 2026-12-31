import { SlashCommandBuilder, EmbedBuilder, MessageFlags } from 'discord.js';
import { getMemberVoiceChannel } from '../utils/permissions.js';
import { getQueueSnapshot } from '../../db/database.js';
import { queueOptions } from '../utils/queueOptions.js';
import { queueSavedTracks } from '../player/savedTracks.js';
import { claimVoiceChannel } from '../utils/voiceClaim.js';

const MIN_RESUME_MS = 5_000;

export const data = new SlashCommandBuilder()
  .setName('replay')
  .setDescription('Restore your last queue (survives restarts and /stop)');

export async function execute(interaction) {
  const vc = getMemberVoiceChannel(interaction.member);
  if (!vc) {
    return interaction.reply({
      content: '❌ You need to be in a voice channel first.',
      flags: MessageFlags.Ephemeral,
    });
  }

  const snapshot = getQueueSnapshot(interaction.guildId);
  if (!snapshot) {
    return interaction.reply({
      content: '❌ No saved queue for this server. Play something first!',
      flags: MessageFlags.Ephemeral,
    });
  }

  const refusal = claimVoiceChannel(interaction, vc);
  if (refusal) return interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });

  const queue = interaction.client.player.queues.get(interaction.guildId);
  if (queue?.currentTrack || queue?.tracks.size > 0) {
    return interaction.reply({
      content: '❌ Something is already playing. Use /stop first, then /replay.',
      flags: MessageFlags.Ephemeral,
    });
  }

  await interaction.deferReply();

  const saved = [snapshot.current, ...(snapshot.tracks || [])].filter((t) => t?.url);
  if (saved.length === 0) {
    return interaction.followUp({ content: '❌ Saved queue is empty.' });
  }

  // Continue the interrupted track near where it left off
  const interrupted = snapshot.current?.url && snapshot.position > MIN_RESUME_MS;
  const { added, cancelled, first } = await queueSavedTracks({
    player: interaction.client.player,
    vc,
    nodeOptions: queueOptions(
      interaction.guildId,
      { channel: interaction.channel, guild: interaction.guild },
      snapshot.volume || 80
    ),
    saved,
    requestedBy: interaction.user,
    startAt: interrupted ? Math.floor(snapshot.position) : 0,
  });

  if (cancelled) {
    return interaction.followUp({ content: '⏹️ Playback request cancelled.' });
  }
  if (added === 0) {
    return interaction.followUp({
      content: '❌ Could not restore any tracks (sources may have expired).',
    });
  }

  const embed = new EmbedBuilder()
    .setColor(0x7c3aed)
    .setTitle('🔁 Queue Restored')
    .setDescription(
      `Restored **${added}/${saved.length}** tracks.` +
        (first ? `\n\n▶️ Resuming: [${first.title}](${first.url})` : '')
    )
    .setTimestamp();

  await interaction.followUp({ embeds: [embed] });
}
