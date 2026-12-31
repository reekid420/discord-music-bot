import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { useQueue } from 'discord-player';
import { ExtractError, isAudioFormat, takePlace, withDownload } from '../utils/extractMedia.js';
import { writeVerboseLog } from '../utils/logger.js';
import { parseHttpUrl } from '../utils/ytdlp.js';

// Discord says what the limit is for each command. This is its lowest one.
const LOWEST_UPLOAD_LIMIT = 10 * 1024 * 1024;

const FORMAT_CHOICES = [
  { name: 'mp4 — video (default)', value: 'mp4' },
  { name: 'mp3 — audio', value: 'mp3' },
  { name: 'wav — audio', value: 'wav' },
  { name: 'flac — audio', value: 'flac' },
  { name: 'aac — audio', value: 'aac' },
  { name: 'ogg — audio', value: 'ogg' },
  { name: 'webm — video', value: 'webm' },
  { name: 'mkv — video', value: 'mkv' },
];

export const data = new SlashCommandBuilder()
  .setName('extract')
  .setDescription('Download a track and send it to your DMs')
  .addStringOption((opt) =>
    opt
      .setName('url')
      .setDescription(
        "Link to extract (YouTube, TikTok, Spotify, SoundCloud…); leave blank to extract what's playing"
      )
      .setRequired(false)
  )
  .addStringOption((opt) =>
    opt
      .setName('format')
      .setDescription('Output format (default: mp4)')
      .setRequired(false)
      .addChoices(...FORMAT_CHOICES)
  );

export async function execute(interaction) {
  const url = interaction.options.getString('url') || null;
  const format = interaction.options.getString('format') || 'mp4';

  const log = (msg) => {
    console.log(`[Extract] ${msg}`);
    writeVerboseLog('Extract', msg);
  };

  log(`Request from ${interaction.user.tag} — url=${url ?? '(current track)'} format=${format}`);

  // Defer ephemerally — yt-dlp can take 10–30 s
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  let link;
  if (url) {
    link = parseHttpUrl(url);
    if (!link) {
      return interaction.editReply({
        content: "❌ That doesn't look like a link. Paste the full address, starting with https://",
      });
    }
  } else {
    // No URL provided → use the currently-playing track
    const queue = useQueue(interaction.guildId);
    if (!queue?.currentTrack) {
      return interaction.editReply({
        content: '❌ Nothing is playing right now and no URL was provided.',
      });
    }
    link = parseHttpUrl(queue.currentTrack.url);
    if (!link) {
      return interaction.editReply({
        content: '❌ An uploaded file is playing, so there is no link to download.',
      });
    }
    log(`Using current track: ${link}`);
  }

  let givePlaceBack;
  try {
    givePlaceBack = takePlace(interaction.user.id);
    const maxBytes = interaction.attachmentSizeLimit ?? LOWEST_UPLOAD_LIMIT;
    await withDownload(link, { format, maxBytes }, (file) =>
      sendFile(interaction, { ...file, isAudio: isAudioFormat(format) })
    );
    log('Done');
  } catch (err) {
    const known = err instanceof ExtractError;
    const reason = err.cause?.reason ?? err.cause?.message ?? err.message;
    console.error(`[Extract] ${known ? 'Refused' : 'Failed'}: ${reason}`);
    writeVerboseLog('Extract:error', `${err.stack ?? err}\n${reason}`);
    return interaction.editReply({
      content: known
        ? `❌ ${err.message}`
        : "❌ Download failed. The link may be private, removed or from a site I can't read.",
    });
  } finally {
    givePlaceBack?.();
  }
}

/** Send a finished download to the person who asked for it. */
async function sendFile(interaction, { path, title, extension, isAudio }) {
  const safeName =
    title
      .replace(/[^\w\s\-().&,!']/g, '') // keep common punctuation
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'track';
  const type = extension.toUpperCase();

  try {
    const dmChannel = await interaction.user.createDM();
    await dmChannel.send({
      content: `🎵 Here's your extracted track from DJ Miyabi!\n**${title}** — \`${type}\``,
      files: [{ attachment: path, name: `${safeName}.${extension}` }],
    });
  } catch (err) {
    // 50007: this person does not accept messages
    if (err.code === 50007) {
      throw new ExtractError(
        "I couldn't send you a DM.\n" +
          'Please enable **"Allow direct messages from server members"** in your Privacy Settings and try again.',
        { cause: err }
      );
    }
    // A server can have a higher limit than a DM.
    if (err.code === 40005 || err.status === 413) {
      throw new ExtractError('The file is too large to send in a DM.', { cause: err });
    }
    throw new ExtractError("I couldn't send the file.", { cause: err });
  }

  const embed = new EmbedBuilder()
    .setColor(0x7c3aed)
    .setTitle('✅ Sent to your DMs!')
    .setDescription(`**${title}**`)
    .addFields(
      { name: 'Format', value: type, inline: true },
      { name: 'Type', value: isAudio ? 'Audio' : 'Video', inline: true }
    )
    .setFooter({ text: 'Check your DMs — the file is on its way!' })
    .setTimestamp();
  await interaction.editReply({ embeds: [embed] });
}
