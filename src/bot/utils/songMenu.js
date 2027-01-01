import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  StringSelectMenuBuilder,
  escapeMarkdown,
} from 'discord.js';
import { QueryType } from 'discord-player';
import { addedEmbed } from './addedEmbed.js';
import { joinEarly } from './earlyJoin.js';
import { truncate } from './formatters.js';
import { getMemberVoiceChannel } from './permissions.js';
import { queueOptions } from './queueOptions.js';
import { claimVoiceChannel } from './voiceClaim.js';

const MAX_SONGS = 5;
const MENU_TIMEOUT_MS = 60_000;
const MAX_OPTION_TEXT = 100; // Discord's limit
const MAX_ARTIST = 80; // leaves room for the length

const PICK = 'song-pick:';
const CANCEL = 'song-cancel:';

/**
 * Open menus by the id of the command that asked for them. They are lost in a restart.
 * @type {Map<string, { userId: string, query: string, tracks: import('discord-player').Track[],
 *   viaSoundcloud: boolean, timer: NodeJS.Timeout }>}
 */
const menus = new Map();

function closeMenu(id) {
  clearTimeout(menus.get(id)?.timer);
  menus.delete(id);
}

const replyPrivately = (interaction, content) =>
  interaction.reply({ content, flags: MessageFlags.Ephemeral });

/** Options show plain text, so they need the title as it was before the player escaped it. */
function toOption(track, index) {
  const title = (track.raw?.title ?? track.title).trim() || 'Untitled';
  const length = track.live ? 'Live' : track.durationMS > 0 ? track.duration : 'Unknown length';
  return {
    label: truncate(title, MAX_OPTION_TEXT),
    description: `${truncate(track.author, MAX_ARTIST) || 'Unknown'} · ${length}`,
    value: `${index}`,
  };
}

async function findSongs(player, query, requestedBy) {
  const search = async (searchEngine) =>
    (await player.search(query, { searchEngine, requestedBy })).tracks.slice(0, MAX_SONGS);

  const tracks = await search(QueryType.YOUTUBE_SEARCH);
  if (tracks.length) return { tracks, viaSoundcloud: false };
  return { tracks: await search(QueryType.SOUNDCLOUD_SEARCH), viaSoundcloud: true };
}

/**
 * Answer `/play` with a menu of search results. The bot joins voice only after a pick.
 *
 * @param {import('discord.js').ChatInputCommandInteraction} interaction Already deferred
 * @param {string} query
 */
export async function offerSongs(interaction, query) {
  const { id, client, user } = interaction;
  const { tracks, viaSoundcloud } = await findSongs(client.player, query, user);
  const shownQuery = escapeMarkdown(truncate(query, 100));
  if (!tracks.length) {
    return interaction.editReply({
      content: `❌ Nothing found for "${shownQuery}" on YouTube or SoundCloud.`,
    });
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId(PICK + id)
    .setPlaceholder('Pick a song')
    .addOptions(tracks.map(toOption));
  const cancel = new ButtonBuilder()
    .setCustomId(CANCEL + id)
    .setLabel('Cancel')
    .setStyle(ButtonStyle.Secondary);

  const timer = setTimeout(() => {
    closeMenu(id);
    interaction
      .editReply({ content: '⌛ No song was picked in time. Nothing was added.', components: [] })
      .catch((err) => console.warn(`[Play] Could not close a menu: ${err.code ?? err.name}`));
  }, MENU_TIMEOUT_MS);
  menus.set(id, { userId: user.id, query, tracks, viaSoundcloud, timer });

  const note = viaSoundcloud ? 'YouTube found nothing, so these are from SoundCloud. ' : '';
  try {
    await interaction.editReply({
      content: `🔎 Results for "${shownQuery}". ${note}Pick one within 60 seconds.`,
      components: [
        new ActionRowBuilder().addComponents(select),
        new ActionRowBuilder().addComponents(cancel),
      ],
    });
  } catch (err) {
    closeMenu(id);
    throw err;
  }
}

/** Queue a picked song. It was found already, so the player only needs its stream address. */
async function addPick(interaction, vc, track, { query, viaSoundcloud }) {
  const { client, guild, guildId, channel, user } = interaction;
  const nodeOptions = queueOptions(guildId, { channel, guild });
  const joining = await joinEarly(client.player, vc, nodeOptions);
  const show = (reply) =>
    interaction.editReply(reply).catch((err) => {
      console.warn(`[Play] Could not show the picked song: ${err.code ?? err.name}`);
    });

  let result;
  try {
    result = await client.player.play(vc, track, {
      nodeOptions,
      requestedBy: user,
      afterSearch: joining.afterSearch,
    });
  } catch (error) {
    if (error?.message !== 'Cancelled') {
      console.error('[Play]', error);
      return show({ content: 'Something went wrong with that song. Please try again.' });
    }
  } finally {
    joining.finish(!!result);
  }

  if (!result || result.queue?.deleted) return show({ content: '⏹️ Playback request cancelled.' });
  return show({ content: '', embeds: [addedEmbed(result, { query, user, viaSoundcloud })] });
}

export const isSongMenu = (interaction) =>
  Boolean(interaction.isMessageComponent?.()) &&
  [PICK, CANCEL].some((prefix) => interaction.customId.startsWith(prefix));

/**
 * Handle a click on a menu or its Cancel button.
 * @param {import('discord.js').MessageComponentInteraction} interaction
 */
export async function handleSongMenu(interaction) {
  const id = interaction.customId.slice(interaction.customId.indexOf(':') + 1);
  const menu = menus.get(id);
  if (!menu) return replyPrivately(interaction, 'This menu has ended. Use /play again.');
  if (interaction.user.id !== menu.userId) {
    return replyPrivately(interaction, 'Only the person who used /play can pick a song here.');
  }

  if (interaction.customId.startsWith(CANCEL)) {
    closeMenu(id);
    return interaction.update({ content: 'Cancelled. Nothing was added.', components: [] });
  }

  // The menu stays open when voice is the problem, so the person can fix it and pick again
  const vc = getMemberVoiceChannel(interaction.member);
  if (!vc) return replyPrivately(interaction, '❌ You need to be in a voice channel.');
  const refusal = claimVoiceChannel(interaction, vc);
  if (refusal) return replyPrivately(interaction, refusal);

  closeMenu(id);
  const track = menu.tracks[Number(interaction.values[0])];
  await interaction.update({ content: 'Adding your song…', components: [] });
  await addPick(interaction, vc, track, menu);
}
