import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { QueryType } from 'discord-player';
import { getMemberVoiceChannel } from '../utils/permissions.js';
import { isUrl, pickSearchEngine } from '../utils/urlHelpers.js';
import { shouldFallbackToSoundcloud } from '../utils/searchFallback.js';
import { addedEmbed } from '../utils/addedEmbed.js';
import { queueOptions } from '../utils/queueOptions.js';
import { claimVoiceChannel } from '../utils/voiceClaim.js';
import { joinEarly } from '../utils/earlyJoin.js';
import { offerSongs } from '../utils/songMenu.js';
import { parseHttpUrl } from '../utils/ytdlp.js';
import { EncryptedSongError, refuseEncrypted } from '../player/SoundCloudOpenExtractor.js';
import { refusalFor } from '../player/WebFileExtractor.js';

export const data = new SlashCommandBuilder()
  .setName('play')
  .setDescription(
    'Search for a song or provide a link from YouTube, SoundCloud, Spotify, or TikTok'
  )
  .addStringOption((opt) =>
    opt
      .setName('query')
      .setDescription('Search for a song, or paste a URL — YouTube playlists are also supported')
      .setRequired(true)
  )
  .addBooleanOption((opt) =>
    opt
      .setName('choose')
      .setDescription('Show 5 search results to pick from instead of playing the best match')
  );

export async function execute(interaction) {
  const vc = getMemberVoiceChannel(interaction.member);
  if (!vc) {
    return interaction.reply({ content: '❌ You need to be in a voice channel.', flags: MessageFlags.Ephemeral });
  }

  const refusal = claimVoiceChannel(interaction, vc);
  if (refusal) return interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });

  await interaction.deferReply();

  const query = interaction.options.getString('query', true);

  // A link already says which song it is
  if (interaction.options.getBoolean('choose') && !isUrl(query) && !parseHttpUrl(query)) {
    return offerSongs(interaction, query);
  }

  const player = interaction.client.player;

  // For YouTube playlist URLs use AUTO so the full playlist loads.
  // For plain text searches use YOUTUBE_SEARCH to prevent Mix auto-queue.
  const searchEngine = pickSearchEngine(query, QueryType);
  const nodeOptions = queueOptions(interaction.guildId, {
    channel: interaction.channel,
    guild: interaction.guild,
  });

  const joining = await joinEarly(player, vc, nodeOptions);
  let result;
  let viaSoundcloud = false;
  try {
    result = await player.play(vc, query, {
      nodeOptions,
      requestedBy: interaction.user,
      searchEngine,
      afterSearch: async (found) => refuseEncrypted(await joining.afterSearch(found)),
      // Text plays its best match, so ask YouTube for no more than that
      requestOptions: isUrl(query) ? undefined : { singleResult: true },
    });
  } catch (error) {
    // /stop (or a disconnect) cancels in-flight searches — not a real failure
    if (error?.message === 'Cancelled') {
      return interaction.followUp({ content: '⏹️ Playback request cancelled.' }).catch(() => {});
    }
    // YouTube filters explicit/edgy search terms into zero results — give
    // text queries one retry on SoundCloud before reporting failure.
    if (shouldFallbackToSoundcloud(query, error)) {
      try {
        result = await player.play(vc, query, {
          nodeOptions,
          requestedBy: interaction.user,
          searchEngine: QueryType.SOUNDCLOUD_SEARCH,
          afterSearch: joining.afterSearch,
        });
        viaSoundcloud = true;
      } catch (retryError) {
        if (retryError?.message === 'Cancelled') {
          return interaction.followUp({ content: '⏹️ Playback request cancelled.' }).catch(() => {});
        }
        console.error('[Play] SoundCloud retry failed:', retryError);
      }
    }
    if (!result) {
      console.error('[Play]', error);
      const refusal = error instanceof EncryptedSongError ? error.message : refusalFor(query);
      return interaction
        .followUp({ content: refusal ?? 'Something went wrong with that song. Please try again.' })
        .catch(() => {});
    }
  } finally {
    joining.finish(!!result);
  }

  // Stopped, or voice never connected, while the song was loading
  if (result.queue?.deleted) {
    return interaction.followUp({ content: '⏹️ Playback request cancelled.' }).catch(() => {});
  }

  const embed = addedEmbed(result, { query, user: interaction.user, viaSoundcloud });
  await interaction.followUp({ embeds: [embed] });
}
