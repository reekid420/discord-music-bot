import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { getMemberVoiceChannel, isDJ } from '../utils/permissions.js';
import { QueryType, useQueue } from 'discord-player';
import { isYouTubePlaylistUrl, pickSearchEngine } from '../utils/urlHelpers.js';
import {
  createPlaylist,
  getUserPlaylists,
  getPlaylistsForDJ,
  getPlaylistByName,
  resolvePlaylistByName,
  getPlaylistTracks,
  addPlaylistTrack,
  deletePlaylist,
  updatePlaylist,
} from '../../db/database.js';
import { truncate } from '../utils/formatters.js';
import { queueOptions } from '../utils/queueOptions.js';
import { importSearchResult, MAX_IMPORT } from '../player/importPlaylist.js';
import { queueSavedTracks } from '../player/savedTracks.js';
import { claimVoiceChannel } from '../utils/voiceClaim.js';

export const data = new SlashCommandBuilder()
  .setName('playlist')
  .setDescription('Manage your playlists')
  .addSubcommand((sub) =>
    sub
      .setName('create')
      .setDescription('Create a new playlist')
      .addStringOption((opt) =>
        opt.setName('name').setDescription('Playlist name').setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('add')
      .setDescription('Add the current track or a query to a playlist')
      .addStringOption((opt) =>
        opt.setName('name').setDescription('Playlist name').setRequired(true)
      )
      .addStringOption((opt) =>
        opt
          .setName('query')
          .setDescription('Optional: URL or search query to add instead of current track')
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('play')
      .setDescription('Enqueue all tracks from a playlist')
      .addStringOption((opt) =>
        opt.setName('name').setDescription('Playlist name').setRequired(true)
      )
  )
  .addSubcommand((sub) => sub.setName('list').setDescription('List your playlists'))
  .addSubcommand((sub) =>
    sub
      .setName('view')
      .setDescription('View tracks in a playlist')
      .addStringOption((opt) =>
        opt.setName('name').setDescription('Playlist name').setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('delete')
      .setDescription('Delete a playlist you own')
      .addStringOption((opt) =>
        opt.setName('name').setDescription('Playlist name').setRequired(true)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('share')
      .setDescription('Toggle a playlist as public/private')
      .addStringOption((opt) =>
        opt.setName('name').setDescription('Playlist name').setRequired(true)
      )
  );

const MAX_DESCRIPTION = 4096; // Discord's limit for an embed description

/** Join as many whole lines as fit in an embed, then say how many are left out. */
function fitLines(lines) {
  const all = lines.join('\n');
  if (all.length <= MAX_DESCRIPTION) return all;

  let text = '';
  for (const [i, line] of lines.entries()) {
    const next = `${text}${line}\n`;
    // The number only gets smaller, so this leaves enough room for the last line.
    if (next.length + `and ${lines.length - i} more`.length > MAX_DESCRIPTION) {
      return `${text}and ${lines.length - i} more`;
    }
    text = next;
  }
}

export async function execute(interaction) {
  const sub = interaction.options.getSubcommand();

  switch (sub) {
    case 'create':
      return handleCreate(interaction);
    case 'add':
      return handleAdd(interaction);
    case 'play':
      return handlePlay(interaction);
    case 'list':
      return handleList(interaction);
    case 'view':
      return handleView(interaction);
    case 'delete':
      return handleDelete(interaction);
    case 'share':
      return handleShare(interaction);
  }
}

async function handleCreate(interaction) {
  const name = interaction.options.getString('name', true).trim();
  if (name.length > 50) {
    return interaction.reply({
      content: '❌ Playlist name must be 50 characters or less.',
      flags: MessageFlags.Ephemeral,
    });
  }

  const existing = getPlaylistByName(interaction.user.id, name);
  if (existing) {
    return interaction.reply({
      content: `❌ You already have a playlist called **${name}**.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  const playlist = createPlaylist(interaction.user.id, name, interaction.guildId);
  await interaction.reply(`✅ Created playlist **${name}** (ID: ${playlist.id})`);
}

async function handleAdd(interaction) {
  const name = interaction.options.getString('name', true).trim();
  const query = interaction.options.getString('query');

  // Own playlists, or any playlist made in this server for admins/DJs
  const playlist = resolvePlaylistByName(name, interaction.user.id, {
    includePublic: false,
    djOverride: isDJ(interaction.member),
    guildId: interaction.guildId,
  });

  if (!playlist) {
    return interaction.reply({
      content: `❌ You don't have a playlist called **${name}**.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  if (query) {
    await interaction.deferReply();
    try {
      const player = interaction.client.player;

      const result = await player.search(query, {
        requestedBy: interaction.user,
        searchEngine: pickSearchEngine(query, QueryType),
      });
      if (!result || !result.tracks.length) {
        return interaction.followUp({
          content: isYouTubePlaylistUrl(query)
            ? '❌ No tracks found in that YouTube playlist.'
            : '❌ No results found for that query.',
        });
      }

      // ── A playlist or album → import all tracks ──
      if (result.playlist) {
        const { added, skipped, total, cut } = importSearchResult(playlist.id, result);
        // Spotify titles can contain line breaks
        const plName = result.playlist.title?.replace(/\s+/g, ' ').trim() || 'that playlist';
        const skipNote = skipped ? ` Skipped **${skipped}** already in it.` : '';
        const cutNote = cut
          ? ` Only the first **${MAX_IMPORT}** of **${total}** tracks were read.`
          : '';
        return interaction.followUp(
          `✅ Imported **${added}** tracks from **${plName}** into playlist **${name}**.${skipNote}${cutNote}`
        );
      }

      // ── Single track: a link, or words to search for ──
      const track = result.tracks[0];
      addPlaylistTrack(playlist.id, {
        title: track.title,
        url: track.url,
        duration_ms: track.durationMS,
        thumbnail: track.thumbnail,
      });
      return interaction.followUp(`✅ Added **${track.title}** to playlist **${name}**.`);
    } catch (err) {
      console.error('[Playlist Add]', err);
      return interaction.followUp({
        content: '❌ Could not add that to the playlist. Please try again.',
      });
    }
  }

  // No query → add currently playing track
  const queue = useQueue(interaction.guildId);
  if (!queue || !queue.currentTrack) {
    return interaction.reply({
      content: '❌ Nothing is playing. Provide a query or play a track first.',
      flags: MessageFlags.Ephemeral,
    });
  }

  const track = queue.currentTrack;
  addPlaylistTrack(playlist.id, {
    title: track.title,
    url: track.url,
    duration_ms: track.durationMS,
    thumbnail: track.thumbnail,
  });
  await interaction.reply(`✅ Added **${track.title}** to playlist **${name}**.`);
}

async function handlePlay(interaction) {
  const vc = getMemberVoiceChannel(interaction.member);
  if (!vc) {
    return interaction.reply({ content: '❌ You need to be in a voice channel.', flags: MessageFlags.Ephemeral });
  }

  const name = interaction.options.getString('name', true).trim();

  // Own → public → (DJ) made in this server
  const playlist = resolvePlaylistByName(name, interaction.user.id, {
    djOverride: isDJ(interaction.member),
    guildId: interaction.guildId,
  });

  if (!playlist) {
    return interaction.reply({ content: `❌ Playlist **${name}** not found.`, flags: MessageFlags.Ephemeral });
  }

  const tracks = getPlaylistTracks(playlist.id);
  if (tracks.length === 0) {
    return interaction.reply({ content: `❌ Playlist **${name}** is empty.`, flags: MessageFlags.Ephemeral });
  }

  const refusal = claimVoiceChannel(interaction, vc);
  if (refusal) return interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });

  await interaction.deferReply();

  const { added, cancelled } = await queueSavedTracks({
    player: interaction.client.player,
    vc,
    nodeOptions: queueOptions(interaction.guildId, {
      channel: interaction.channel,
      guild: interaction.guild,
    }),
    saved: tracks.map((t) => ({ ...t, durationMs: t.duration_ms })),
    requestedBy: interaction.user,
  });
  if (cancelled) {
    return interaction.followUp({ content: '⏹️ Playback request cancelled.' });
  }

  await interaction.followUp(
    `📋 Enqueued **${added}/${tracks.length}** tracks from playlist **${name}**.`
  );
}

async function handleList(interaction) {
  const isAdmin = isDJ(interaction.member);

  // Admins/DJs also see public playlists and everything made in this server
  const playlists = isAdmin
    ? getPlaylistsForDJ(interaction.user.id, interaction.guildId)
    : getUserPlaylists(interaction.user.id);

  if (playlists.length === 0) {
    return interaction.reply({
      content: 'No playlists yet. Create one with `/playlist create`.',
      flags: MessageFlags.Ephemeral,
    });
  }

  const embed = new EmbedBuilder()
    .setColor(0x7c3aed)
    .setTitle(isAdmin ? '📋 All Playlists' : '📋 Your Playlists')
    .setDescription(
      fitLines(
        playlists.map((p, i) => {
          const pub = p.is_public ? '🌐' : '🔒';
          const owner =
            p.owner_id === interaction.user.id
              ? ''
              : ` *(by ${p.owner_id === 'dashboard' ? 'web dashboard' : `<@${p.owner_id}>`})*`;
          return `**${i + 1}.** ${pub} ${truncate(p.name, 100)}${owner} — ${p.track_count} tracks`;
        })
      )
    )
    .setTimestamp();

  await interaction.reply({ embeds: [embed] });
}

async function handleView(interaction) {
  const name = interaction.options.getString('name', true).trim();

  // Own → public → (DJ) made in this server
  const playlist = resolvePlaylistByName(name, interaction.user.id, {
    djOverride: isDJ(interaction.member),
    guildId: interaction.guildId,
  });

  if (!playlist) {
    return interaction.reply({ content: `❌ Playlist **${name}** not found.`, flags: MessageFlags.Ephemeral });
  }

  const tracks = getPlaylistTracks(playlist.id);

  const embed = new EmbedBuilder()
    .setColor(0x7c3aed)
    .setTitle(`📋 ${truncate(playlist.name, 100)}`)
    .setDescription(
      tracks.length === 0
        ? 'This playlist is empty.'
        : fitLines(tracks.map((t, i) => `**${i + 1}.** ${truncate(t.title, 50)}`))
    )
    .setFooter({ text: `${tracks.length} tracks | ${playlist.is_public ? 'Public' : 'Private'}` })
    .setTimestamp();

  await interaction.reply({ embeds: [embed] });
}

async function handleDelete(interaction) {
  const name = interaction.options.getString('name', true).trim();
  const playlist = getPlaylistByName(interaction.user.id, name);

  if (!playlist) {
    return interaction.reply({
      content: `❌ You don't have a playlist called **${name}**.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  deletePlaylist(playlist.id);
  await interaction.reply(`🗑️ Deleted playlist **${name}**.`);
}

async function handleShare(interaction) {
  const name = interaction.options.getString('name', true).trim();
  const playlist = getPlaylistByName(interaction.user.id, name);

  if (!playlist) {
    return interaction.reply({
      content: `❌ You don't have a playlist called **${name}**.`,
      flags: MessageFlags.Ephemeral,
    });
  }

  const newPublic = !playlist.is_public;
  updatePlaylist(playlist.id, { is_public: newPublic });
  await interaction.reply(
    `${newPublic ? '🌐' : '🔒'} Playlist **${name}** is now **${newPublic ? 'public' : 'private'}**.`
  );
}
