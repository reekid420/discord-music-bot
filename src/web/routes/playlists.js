import { Router } from 'express';
import { QueryType } from 'discord-player';
import { resolveVoiceChannel, queueNodeDefaults } from '../helpers.js';
import {
  getAllPlaylists,
  getPlaylistById,
  getPlaylistTracks,
  createPlaylist,
  updatePlaylist,
  deletePlaylist,
  addPlaylistTrack,
  importPlaylistTracks,
  isPlaylistNameTaken,
  removePlaylistTrack,
} from '../../db/database.js';

const NAME_TAKEN = { error: 'Playlist with that name already exists for this user' };

/** The name without outer spaces, or null when there is no usable text. */
function cleanName(name) {
  return (typeof name === 'string' && name.trim()) || null;
}

/**
 * Playlist CRUD routes.
 * @param {import('discord.js').Client} client
 */
export function playlistRoutes(client) {
  const router = Router();

  // GET /api/playlists — list all
  router.get('/', (req, res) => {
    res.json(getAllPlaylists().map(({ track_count, ...p }) => ({ ...p, trackCount: track_count })));
  });

  // GET /api/playlists/:id — get playlist + tracks
  router.get('/:id', (req, res) => {
    const playlist = getPlaylistById(parseInt(req.params.id));
    if (!playlist) return res.status(404).json({ error: 'Playlist not found' });

    const tracks = getPlaylistTracks(playlist.id);
    res.json({ ...playlist, tracks });
  });

  // POST /api/playlists — create { name, ownerId, guildId?, is_public? }
  router.post('/', (req, res) => {
    const { ownerId, guildId, is_public } = req.body ?? {};
    const name = cleanName(req.body?.name);
    if (!name || !ownerId) return res.status(400).json({ error: 'name and ownerId required' });

    try {
      let playlist = createPlaylist(ownerId, name, guildId || null);
      // Apply is_public if explicitly passed (default in DB is 0/false)
      if (is_public !== undefined) {
        playlist = updatePlaylist(playlist.id, { is_public: !!is_public });
      }
      res.json(playlist);
    } catch (err) {
      if (isPlaylistNameTaken(err)) return res.status(409).json(NAME_TAKEN);
      throw err;
    }
  });

  // PUT /api/playlists/:id — update { name?, is_public? }
  router.put('/:id', (req, res) => {
    const playlist = getPlaylistById(parseInt(req.params.id));
    if (!playlist) return res.status(404).json({ error: 'Playlist not found' });

    const { name, is_public } = req.body ?? {};
    if (name === undefined && is_public === undefined) {
      return res.status(400).json({ error: 'name or is_public required' });
    }
    const updates = { is_public };
    if (name !== undefined) {
      updates.name = cleanName(name);
      if (!updates.name) return res.status(400).json({ error: 'name must not be empty' });
    }

    try {
      res.json(updatePlaylist(playlist.id, updates));
    } catch (err) {
      if (isPlaylistNameTaken(err)) return res.status(409).json(NAME_TAKEN);
      throw err;
    }
  });

  // DELETE /api/playlists/:id
  router.delete('/:id', (req, res) => {
    const playlist = getPlaylistById(parseInt(req.params.id));
    if (!playlist) return res.status(404).json({ error: 'Playlist not found' });

    deletePlaylist(playlist.id);
    res.json({ success: true });
  });

  // POST /api/playlists/:id/tracks — add { title, url, duration_ms?, thumbnail? }
  router.post('/:id/tracks', (req, res) => {
    const playlist = getPlaylistById(parseInt(req.params.id));
    if (!playlist) return res.status(404).json({ error: 'Playlist not found' });

    const { title, url, duration_ms, thumbnail } = req.body ?? {};
    if (!title || !url) return res.status(400).json({ error: 'title and url required' });

    addPlaylistTrack(playlist.id, { title, url, duration_ms, thumbnail });
    const tracks = getPlaylistTracks(playlist.id);
    res.json({ success: true, trackCount: tracks.length });
  });

  // DELETE /api/playlists/:id/tracks/:trackId
  router.delete('/:id/tracks/:trackId', (req, res) => {
    if (!removePlaylistTrack(parseInt(req.params.id), parseInt(req.params.trackId))) {
      return res.status(404).json({ error: 'Track not found in this playlist' });
    }
    res.json({ success: true });
  });

  // POST /api/playlists/:id/play — enqueue all tracks { guild }
  router.post('/:id/play', async (req, res) => {
    const { guild: guildId } = req.body ?? {};
    if (!guildId) return res.status(400).json({ error: 'guild required' });

    const playlist = getPlaylistById(parseInt(req.params.id));
    if (!playlist) return res.status(404).json({ error: 'Playlist not found' });

    const tracks = getPlaylistTracks(playlist.id);
    if (tracks.length === 0) return res.status(400).json({ error: 'Playlist is empty' });

    const guild = client.guilds.cache.get(guildId);
    if (!guild) return res.status(404).json({ error: 'Guild not found' });

    const vc = await resolveVoiceChannel(client, guild);
    if (!vc) return res.status(400).json({ error: 'No voice channel to join' });

    const nodeOptions = { metadata: { guild }, ...queueNodeDefaults(guildId) };
    let added = 0;
    for (const t of tracks) {
      try {
        await client.player.play(vc, t.url, {
          nodeOptions,
          // Treat stored URLs as direct links; avoids keyword-search Mix resolution
          searchEngine: QueryType.AUTO,
        });
        added++;
      } catch (err) {
        console.warn(`[Web Playlist] Failed to enqueue ${t.title}: ${err.message}`);
      }
    }

    res.json({ success: true, added, total: tracks.length });
  });

  // POST /api/playlists/:id/import — bulk-import tracks from a YouTube playlist URL
  // Body: { url: string }. Links that are already in the playlist are skipped.
  router.post('/:id/import', async (req, res) => {
    const { url } = req.body ?? {};
    if (!url) return res.status(400).json({ error: 'url required' });

    const playlist = getPlaylistById(parseInt(req.params.id));
    if (!playlist) return res.status(404).json({ error: 'Playlist not found' });

    try {
      const result = await client.player.search(url, { searchEngine: QueryType.AUTO });
      if (!result || !result.tracks.length) {
        return res.status(400).json({ error: 'No tracks found at that URL' });
      }

      const { added, skipped } = importPlaylistTracks(playlist.id, result.tracks);
      res.json({
        success: true,
        added,
        skipped,
        total: result.tracks.length,
        playlistTitle: result.playlist?.title || null,
      });
    } catch (err) {
      console.error('[Playlist Import]', err);
      res.status(500).json({ error: 'Import failed' });
    }
  });

  return router;
}
