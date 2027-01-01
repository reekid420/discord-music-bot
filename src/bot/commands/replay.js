import { SlashCommandBuilder, EmbedBuilder, MessageFlags } from 'discord.js';
import { getMemberVoiceChannel } from '../utils/permissions.js';
import { getQueueSnapshot } from '../../db/database.js';
import { restoreSnapshot } from '../utils/queuePersist.js';
import { claimVoiceChannel } from '../utils/voiceClaim.js';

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

  const { total, added, cancelled, first } = await restoreSnapshot(
    interaction.client.player,
    vc,
    snapshot,
    {
      metadata: { channel: interaction.channel, guild: interaction.guild },
      requestedBy: interaction.user,
    }
  );

  if (total === 0) {
    return interaction.followUp({ content: '❌ Saved queue is empty.' });
  }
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
      `Restored **${added}/${total}** tracks.` +
        (first ? `\n\n▶️ Resuming: [${first.title}](${first.url})` : '')
    )
    .setTimestamp();

  await interaction.followUp({ embeds: [embed] });
}
