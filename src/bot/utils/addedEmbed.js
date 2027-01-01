import { EmbedBuilder } from 'discord.js';
import { isPreview } from '../player/SoundCloudOpenExtractor.js';
import { safeEmbedUrl } from './formatters.js';

/**
 * The message that says what `/play` added.
 *
 * @param {Awaited<ReturnType<import('discord-player').Player['play']>>} result
 * @param {{ query: string, user: import('discord.js').User, viaSoundcloud: boolean }} request
 */
export function addedEmbed(result, { query, user, viaSoundcloud }) {
  const isPlaylistResult = !!result.searchResult?.playlist;
  const embed = new EmbedBuilder().setColor(0x7c3aed).setTimestamp();

  if (isPlaylistResult) {
    const pl = result.searchResult.playlist;
    const trackCount = result.searchResult.tracks.length;
    embed
      .setTitle('📋 Playlist Added to Queue')
      .setDescription(`[${pl.title}](${pl.url || query})`)
      .addFields(
        { name: 'Tracks', value: `${trackCount}`, inline: true },
        { name: 'Requested by', value: user.tag, inline: true },
        { name: 'Source', value: pl.source || 'YouTube', inline: true }
      )
      .setThumbnail(safeEmbedUrl(pl.thumbnail || result.track?.thumbnail));
  } else {
    const track = result.track;
    const note = isPreview(track)
      ? '\nSoundCloud only gives a 30-second preview of this song.'
      : '';
    embed
      .setTitle('🎵 Added to Queue')
      .setDescription(`[${track.title}](${track.url})${note}`)
      .addFields(
        { name: 'Duration', value: track.duration || 'Live', inline: true },
        { name: 'Requested by', value: user.tag, inline: true },
        { name: 'Source', value: track.source || 'Unknown', inline: true }
      )
      .setThumbnail(safeEmbedUrl(track.thumbnail));
    if (viaSoundcloud) {
      embed.setFooter({ text: 'via SoundCloud — YouTube search came up empty' });
    }
  }
  return embed;
}
