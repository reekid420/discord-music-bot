import { describe, it, expect } from 'vitest';
import {
  getDb,
  getGuildSettings,
  updateGuildSettings,
  createPlaylist,
  getUserPlaylists,
  getPlaylistByName,
  getPlaylistByNameInGuild,
  getPublicPlaylistByName,
  getPlaylistById,
  deletePlaylist,
  updatePlaylist,
  addPlaylistTrack,
  getPlaylistTracks,
  removePlaylistTrack,
  addLocalFile,
  getAllLocalFiles,
  getLocalFileById,
  deleteLocalFile,
  createSession,
  getSession,
  deleteSession,
  cleanExpiredSessions,
  saveQueueSnapshot,
  getQueueSnapshot,
  deleteQueueSnapshot,
} from '../src/db/database.js';
import { useTempDatabase } from './helpers/database.js';

useTempDatabase();

describe('guild settings', () => {
  it('returns defaults until something is saved', () => {
    const s = getGuildSettings('111');
    expect(s.guild_id).toBe('111');
    expect(s.dj_role_id).toBeNull();
    expect(s.default_volume).toBe(80);
  });

  it('merges partial updates', () => {
    updateGuildSettings('111', { vote_threshold: 0.6 });
    const s = getGuildSettings('111');
    expect(s.vote_threshold).toBeCloseTo(0.6);
    expect(s.default_volume).toBe(80);
    expect(s.dj_role_id).toBeNull();
  });
});

describe('playlists', () => {
  it('creates, lists, renames and deletes', () => {
    const pl = createPlaylist('user-1', 'Chill', '222');
    expect(pl.name).toBe('Chill');
    expect(pl.owner_id).toBe('user-1');

    expect(getUserPlaylists('user-1')).toHaveLength(1);
    expect(getPlaylistByName('user-1', 'chill')?.id ?? getPlaylistByName('user-1', 'Chill')?.id).toBe(pl.id);

    updatePlaylist(pl.id, { name: 'Chill Mix' });
    expect(getPlaylistById(pl.id).name).toBe('Chill Mix');

    updatePlaylist(pl.id, { is_public: true });
    expect(getPlaylistById(pl.id).is_public).toBe(1);

    deletePlaylist(pl.id);
    expect(getPlaylistById(pl.id)).toBeUndefined();
  });

  it('finds playlists by name inside one server only', () => {
    const found = createPlaylist('a', 'Shared Name', '1');
    createPlaylist('b', 'Shared Name', '2');
    createPlaylist('c', 'Shared Name', null);
    expect(getPlaylistByNameInGuild('Shared Name', '1').id).toBe(found.id);
    expect(getPlaylistByNameInGuild('Shared Name', '3')).toBeUndefined();

    // Both are private, so the public lookup must not return any of them.
    expect(getPublicPlaylistByName('Shared Name')).toBeUndefined();
    updatePlaylist(found.id, { is_public: true });
    expect(getPublicPlaylistByName('Shared Name').id).toBe(found.id);
  });

  it('changes neither field when the new name is taken', () => {
    createPlaylist('u3', 'Taken', null);
    const pl = createPlaylist('u3', 'Free', null);
    expect(() => updatePlaylist(pl.id, { name: 'Taken', is_public: true })).toThrow();
    expect(getPlaylistById(pl.id)).toMatchObject({ name: 'Free', is_public: 0 });
  });

  it('orders playlist tracks sequentially', () => {
    const pl = createPlaylist('u2', 'Ordered', null);
    addPlaylistTrack(pl.id, { title: 'A', url: 'https://x/a' });
    addPlaylistTrack(pl.id, { title: 'B', url: 'https://x/b', duration_ms: 1000 });
    addPlaylistTrack(pl.id, { title: 'C', url: 'https://x/c' });

    const tracks = getPlaylistTracks(pl.id);
    expect(tracks.map((t) => t.title)).toEqual(['A', 'B', 'C']);
    expect(tracks[1].duration_ms).toBe(1000);
    expect(tracks[0].duration_ms).toBeNull();

    expect(removePlaylistTrack(pl.id + 1, tracks[0].id)).toBe(false);
    expect(removePlaylistTrack(pl.id, tracks[0].id)).toBe(true);
    expect(getPlaylistTracks(pl.id)).toHaveLength(2);
  });
});

describe('local files', () => {
  it('stores and deletes upload metadata', () => {
    const f = addLocalFile({ filename: 'abc.mp3', filepath: '/uploads/abc.mp3', title: 'Song' });
    expect(f.title).toBe('Song');
    expect(getAllLocalFiles()).toHaveLength(1);

    deleteLocalFile(f.id);
    expect(getLocalFileById(f.id)).toBeUndefined();
  });

  it('falls back to filename as title', () => {
    const f = addLocalFile({ filename: 'track.flac', filepath: '/uploads/track.flac' });
    expect(f.title).toBe('track.flac');
  });
});

describe('queue snapshots', () => {
  it('upserts, reads back JSON, and deletes', () => {
    saveQueueSnapshot('g9', { current: { url: 'a' }, tracks: [{ url: 'b' }], volume: 50 });
    saveQueueSnapshot('g9', { current: null, tracks: [], volume: 70 }); // overwrite

    const snap = getQueueSnapshot('g9');
    expect(snap.volume).toBe(70);
    expect(snap.tracks).toEqual([]);

    deleteQueueSnapshot('g9');
    expect(getQueueSnapshot('g9')).toBeNull();
  });

  it('returns null for unknown guilds', () => {
    expect(getQueueSnapshot('nope')).toBeNull();
  });
});

describe('sessions', () => {
  it('round-trips a live session and rejects expired ones', () => {
    const token = 'tok-live';
    createSession(token, Math.floor(Date.now() / 1000) + 60);
    expect(getSession(token)?.token).toBe(token);

    createSession('tok-dead', Math.floor(Date.now() / 1000) - 60);
    expect(getSession('tok-dead')).toBeUndefined();

    deleteSession(token);
    expect(getSession(token)).toBeUndefined();
  });

  it('cleans expired sessions', () => {
    // getSession hides expired sessions either way, so look at the stored rows.
    const stored = (token) =>
      getDb().prepare('SELECT COUNT(*) AS n FROM sessions WHERE token = ?').get(token).n;
    createSession('tok-old', Math.floor(Date.now() / 1000) - 10);
    createSession('tok-current', Math.floor(Date.now() / 1000) + 60);
    expect(stored('tok-old')).toBe(1);

    cleanExpiredSessions();
    expect(stored('tok-old')).toBe(0);
    expect(stored('tok-current')).toBe(1);
  });
});
