import Database from 'better-sqlite3';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { mkdirSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));

let db;

/**
 * Initialize the database connection and run migrations.
 * @param {string} dbPath - Path to the SQLite database file
 * @returns {Database} The database instance
 */
export function initDatabase(dbPath) {
  // Ensure the directory exists
  mkdirSync(dirname(dbPath), { recursive: true });

  db = new Database(dbPath);

  // Performance pragmas
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');

  // Run schema migrations
  const schema = readFileSync(join(__dirname, 'schema.sql'), 'utf-8');
  db.exec(schema);

  console.log('[DB] Database initialized at', dbPath);
  return db;
}

/**
 * Get the database instance (must call initDatabase first).
 * @returns {Database}
 */
export function getDb() {
  if (!db) throw new Error('Database not initialized. Call initDatabase() first.');
  return db;
}

// ─── Guild Settings ───

/** What a server gets until someone changes a setting. Keep equal to the defaults in schema.sql. */
const DEFAULT_GUILD_SETTINGS = {
  dj_role_id: null,
  vote_threshold: 0.51,
  auto_leave_s: 300,
  default_volume: 80,
};

/** Allowed values, shared by /settings and the dashboard. */
export const SETTING_RANGES = {
  vote_threshold: { min: 0.01, max: 1 },
  auto_leave_s: { min: 0, max: 3600 },
  default_volume: { min: 1, max: 100 },
};

/** Read a server's settings, or the defaults. Reading never stores anything. */
export function getGuildSettings(guildId) {
  return (
    getDb().prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId) ?? {
      guild_id: guildId,
      ...DEFAULT_GUILD_SETTINGS,
      created_at: null,
    }
  );
}

export function updateGuildSettings(guildId, settings) {
  getDb().prepare('INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)').run(guildId);
  const current = getGuildSettings(guildId);
  const merged = { ...current, ...settings };
  getDb()
    .prepare(
      `
    UPDATE guild_settings SET
      dj_role_id = ?,
      vote_threshold = ?,
      auto_leave_s = ?,
      default_volume = ?
    WHERE guild_id = ?
  `
    )
    .run(
      merged.dj_role_id,
      merged.vote_threshold,
      merged.auto_leave_s,
      merged.default_volume,
      guildId
    );
  return getGuildSettings(guildId);
}

// ─── Playlists ───

/** Selects playlists together with their number of tracks, in one query. */
const PLAYLISTS_WITH_COUNT = `
  SELECT p.*, (SELECT COUNT(*) FROM playlist_tracks t WHERE t.playlist_id = p.id) AS track_count
  FROM playlists p`;

/** True when saving failed because the owner already has a playlist with that name. */
export function isPlaylistNameTaken(err) {
  return err?.code === 'SQLITE_CONSTRAINT_UNIQUE';
}

export function createPlaylist(ownerId, name, guildId = null) {
  const result = getDb()
    .prepare('INSERT INTO playlists (owner_id, name, guild_id) VALUES (?, ?, ?)')
    .run(ownerId, name, guildId);
  return getDb().prepare('SELECT * FROM playlists WHERE id = ?').get(result.lastInsertRowid);
}

export function getUserPlaylists(ownerId) {
  return getDb()
    .prepare(`${PLAYLISTS_WITH_COUNT} WHERE p.owner_id = ? ORDER BY p.created_at DESC`)
    .all(ownerId);
}

export function getPlaylistByName(ownerId, name) {
  return getDb()
    .prepare('SELECT * FROM playlists WHERE owner_id = ? AND name = ?')
    .get(ownerId, name);
}

/**
 * Find a playlist made in one server by name, whoever owns it. Used for DJ access.
 * The newest one wins when several people used the same name.
 */
export function getPlaylistByNameInGuild(name, guildId) {
  return getDb()
    .prepare('SELECT * FROM playlists WHERE name = ? AND guild_id = ? ORDER BY created_at DESC')
    .get(name, guildId);
}

/**
 * Find a public playlist by name (any owner).
 */
export function getPublicPlaylistByName(name) {
  return getDb().prepare('SELECT * FROM playlists WHERE name = ? AND is_public = 1').get(name);
}

/**
 * Standard playlist access resolution:
 *   own → public (optional) → made in this server (DJ override)
 * The DJ override finds nothing without a guildId.
 * @param {string} name
 * @param {string} userId
 * @param {{ includePublic?: boolean, djOverride?: boolean, guildId?: string }} [opts]
 * @returns {object|null}
 */
export function resolvePlaylistByName(name, userId, opts = {}) {
  const { includePublic = true, djOverride = false, guildId = null } = opts;
  return (
    getPlaylistByName(userId, name) ||
    (includePublic ? getPublicPlaylistByName(name) : null) ||
    (djOverride && guildId ? getPlaylistByNameInGuild(name, guildId) : null) ||
    null
  );
}

export function getPlaylistById(id) {
  return getDb().prepare('SELECT * FROM playlists WHERE id = ?').get(id);
}

/**
 * Playlists a DJ may see in one server: made there, their own, or public.
 */
export function getPlaylistsForDJ(userId, guildId) {
  return getDb()
    .prepare(
      `${PLAYLISTS_WITH_COUNT} WHERE p.guild_id = ? OR p.owner_id = ? OR p.is_public = 1
       ORDER BY p.created_at DESC`
    )
    .all(guildId, userId);
}

/** Every playlist from every server. For the dashboard only, never for a slash command. */
export function getAllPlaylists() {
  return getDb().prepare(`${PLAYLISTS_WITH_COUNT} ORDER BY p.created_at DESC`).all();
}

export function deletePlaylist(id) {
  getDb().prepare('DELETE FROM playlists WHERE id = ?').run(id);
}

/** Change the name, the visibility or both. If one fails, neither is changed. */
export function updatePlaylist(id, updates) {
  getDb().transaction(() => {
    if (updates.is_public !== undefined) {
      getDb()
        .prepare('UPDATE playlists SET is_public = ? WHERE id = ?')
        .run(updates.is_public ? 1 : 0, id);
    }
    if (updates.name !== undefined) {
      getDb().prepare('UPDATE playlists SET name = ? WHERE id = ?').run(updates.name, id);
    }
  })();
  return getPlaylistById(id);
}

// ─── Playlist Tracks ───

export function getPlaylistTracks(playlistId) {
  return getDb()
    .prepare('SELECT * FROM playlist_tracks WHERE playlist_id = ? ORDER BY track_order, id')
    .all(playlistId);
}

export function addPlaylistTrack(playlistId, track) {
  // Get next order value
  const last = getDb()
    .prepare('SELECT MAX(track_order) as max_order FROM playlist_tracks WHERE playlist_id = ?')
    .get(playlistId);
  const order = (last?.max_order ?? 0) + 1;

  return getDb()
    .prepare(
      'INSERT INTO playlist_tracks (playlist_id, title, url, duration_ms, thumbnail, track_order) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      playlistId,
      track.title,
      track.url,
      track.duration_ms || null,
      track.thumbnail || null,
      order
    );
}

/**
 * Add the tracks of a discord-player search result, leaving out links the playlist already has.
 * If the database refuses one, none are added and the error is thrown.
 * @param {number} playlistId
 * @param {import('discord-player').Track[]} tracks
 * @returns {{ added: number, skipped: number }}
 */
export function importPlaylistTracks(playlistId, tracks) {
  return getDb().transaction(() => {
    const known = new Set(getPlaylistTracks(playlistId).map((t) => t.url));
    let added = 0;
    for (const track of tracks) {
      if (known.has(track.url)) continue;
      addPlaylistTrack(playlistId, {
        title: track.title,
        url: track.url,
        duration_ms: track.durationMS,
        thumbnail: track.thumbnail,
      });
      known.add(track.url);
      added++;
    }
    return { added, skipped: tracks.length - added };
  })();
}

/** Remove a track from a playlist. Returns false when that playlist has no such track. */
export function removePlaylistTrack(playlistId, trackId) {
  const result = getDb()
    .prepare('DELETE FROM playlist_tracks WHERE id = ? AND playlist_id = ?')
    .run(trackId, playlistId);
  return result.changes > 0;
}

/**
 * Move one track of a playlist to just before another one, or to the end. Only that track gets
 * a new `track_order`, halfway between its neighbours, until there is no number left between
 * them. Then the whole playlist is numbered again.
 * @param {number} playlistId
 * @param {number} trackId
 * @param {number | null} beforeId The track that comes after it, null for the end
 * @returns {'moved' | 'unknown track' | 'unknown place'}
 */
export function movePlaylistTrack(playlistId, trackId, beforeId) {
  return getDb().transaction(() => {
    const tracks = getPlaylistTracks(playlistId);
    const from = tracks.findIndex((t) => t.id === trackId);
    if (from < 0) return 'unknown track';
    const [track] = tracks.splice(from, 1);

    const to = beforeId === null ? tracks.length : tracks.findIndex((t) => t.id === beforeId);
    if (to < 0) return 'unknown place';
    const before = tracks[to - 1]?.track_order ?? -Infinity;
    const after = tracks[to]?.track_order ?? Infinity;
    tracks.splice(to, 0, track);

    const order = orderBetween(before, after);
    const setOrder = getDb().prepare('UPDATE playlist_tracks SET track_order = ? WHERE id = ?');
    if (order > before && order < after) setOrder.run(order, trackId);
    else tracks.forEach((t, i) => setOrder.run(i + 1, t.id));
    return 'moved';
  })();
}

/** A number between two others. The result equals one of them when they are too close. */
function orderBetween(before, after) {
  if (before === -Infinity) return after === Infinity ? 1 : after - 1;
  return after === Infinity ? before + 1 : (before + after) / 2;
}

// ─── Local Files ───

export function addLocalFile(file) {
  const result = getDb()
    .prepare('INSERT INTO local_files (filename, filepath, title, duration_ms) VALUES (?, ?, ?, ?)')
    .run(file.filename, file.filepath, file.title || file.filename, file.duration_ms || null);
  return getDb().prepare('SELECT * FROM local_files WHERE id = ?').get(result.lastInsertRowid);
}

export function getAllLocalFiles() {
  return getDb().prepare('SELECT * FROM local_files ORDER BY uploaded_at DESC').all();
}

export function getLocalFileById(id) {
  return getDb().prepare('SELECT * FROM local_files WHERE id = ?').get(id);
}

export function deleteLocalFile(id) {
  getDb().prepare('DELETE FROM local_files WHERE id = ?').run(id);
}

// ─── Sessions ───

export function createSession(token, expiresAt) {
  getDb().prepare('INSERT INTO sessions (token, expires_at) VALUES (?, ?)').run(token, expiresAt);
}

export function getSession(token) {
  const now = Math.floor(Date.now() / 1000);
  return getDb()
    .prepare('SELECT * FROM sessions WHERE token = ? AND expires_at > ?')
    .get(token, now);
}

export function deleteSession(token) {
  getDb().prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function cleanExpiredSessions() {
  const now = Math.floor(Date.now() / 1000);
  getDb().prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
}

// ─── Queue snapshots ───

export function saveQueueSnapshot(guildId, payload) {
  getDb()
    .prepare(
      `INSERT INTO queue_snapshots (guild_id, payload, saved_at) VALUES (?, ?, unixepoch())
       ON CONFLICT(guild_id) DO UPDATE SET payload = excluded.payload, saved_at = excluded.saved_at`
    )
    .run(guildId, JSON.stringify(payload));
}

export function getQueueSnapshot(guildId) {
  const row = getDb().prepare('SELECT * FROM queue_snapshots WHERE guild_id = ?').get(guildId);
  if (!row) return null;
  try {
    return JSON.parse(row.payload);
  } catch {
    return null;
  }
}

/** Snapshots of queues that were playing when the bot went down. */
export function getInterruptedSnapshots() {
  const rows = getDb().prepare('SELECT * FROM queue_snapshots').all();
  return rows.flatMap((row) => {
    try {
      const snapshot = JSON.parse(row.payload);
      if (snapshot?.interrupted !== true) return [];
      return [{ guildId: row.guild_id, savedAt: row.saved_at, snapshot }];
    } catch {
      return [];
    }
  });
}

/** Keep a snapshot for /replay, but do not resume it after a restart. */
export function clearInterruptedMark(guildId) {
  getDb()
    .prepare(
      `UPDATE queue_snapshots SET payload = json_set(payload, '$.interrupted', json('false'))
       WHERE guild_id = ? AND json_valid(payload)`
    )
    .run(guildId);
}

export function deleteQueueSnapshot(guildId) {
  getDb().prepare('DELETE FROM queue_snapshots WHERE guild_id = ?').run(guildId);
}
