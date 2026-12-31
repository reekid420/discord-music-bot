import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import * as playlistCommand from '../src/bot/commands/playlist.js';
import {
  addPlaylistTrack,
  createPlaylist,
  deletePlaylist,
  getDb,
  getPlaylistTracks,
  resolvePlaylistByName,
  updatePlaylist,
} from '../src/db/database.js';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient, fakeGuild, fakeInteraction, fakeMember, queues } from './helpers/fakes.js';

vi.mock('discord-player', async (importOriginal) => ({
  ...(await importOriginal()),
  useQueue: (await import('./helpers/fakes.js')).useFakeQueue,
}));

useTempDatabase();
const dashboard = useDashboard();

function playlistWithTracks(owner, name, guildId, titles) {
  const playlist = createPlaylist(owner, name, guildId);
  for (const title of titles) {
    addPlaylistTrack(playlist.id, { title, url: `https://example.com/${title}` });
  }
  return playlist;
}

const titlesOf = (playlist) => getPlaylistTracks(playlist.id).map((t) => t.title);

describe('finding a playlist by name', () => {
  let mine, open, secret;

  beforeAll(() => {
    mine = createPlaylist('me', 'Mine', '1');
    open = createPlaylist('other', 'Open', '1');
    updatePlaylist(open.id, { is_public: true });
    secret = createPlaylist('other', 'Secret', '1');
  });

  it('finds your own, and public ones made by others', () => {
    expect(resolvePlaylistByName('Mine', 'me').id).toBe(mine.id);
    expect(resolvePlaylistByName('Open', 'me').id).toBe(open.id);
  });

  it('hides private ones made by others, except from a DJ of that server', () => {
    expect(resolvePlaylistByName('Secret', 'me')).toBeNull();
    const asDJ = (guildId) =>
      resolvePlaylistByName('Secret', 'me', { djOverride: true, guildId });
    expect(asDJ('1').id).toBe(secret.id);
    expect(asDJ('2')).toBeNull();
    expect(asDJ(undefined)).toBeNull();
  });

  it('leaves public ones out when only your own are asked for', () => {
    expect(resolvePlaylistByName('Open', 'me', { includePublic: false })).toBeNull();
  });

  it('prefers your own over a public one with the same name', () => {
    const theirs = createPlaylist('other', 'Same', '1');
    updatePlaylist(theirs.id, { is_public: true });
    const own = createPlaylist('me', 'Same', '1');
    expect(resolvePlaylistByName('Same', 'me').id).toBe(own.id);
  });
});

describe('playlist tracks', () => {
  it('are removed together with their playlist', () => {
    const count = (id) =>
      getDb().prepare('SELECT COUNT(*) AS n FROM playlist_tracks WHERE playlist_id = ?').get(id).n;
    const doomed = playlistWithTracks('me', 'Doomed', '1', ['A', 'B']);
    const kept = playlistWithTracks('me', 'Kept', '1', ['C']);

    deletePlaylist(doomed.id);
    expect(count(doomed.id)).toBe(0);
    expect(count(kept.id)).toBe(1);
  });

  it('follow track_order, not the order they were added in', () => {
    const playlist = playlistWithTracks('me', 'Reordered', '1', ['A', 'B', 'C']);
    getDb()
      .prepare("UPDATE playlist_tracks SET track_order = 0.5 WHERE playlist_id = ? AND title = 'C'")
      .run(playlist.id);
    expect(titlesOf(playlist)).toEqual(['C', 'A', 'B']);
  });
});

describe('DELETE /api/playlists/:id/tracks/:trackId', () => {
  const remove = (playlist, track) =>
    dashboard.request(`/api/playlists/${playlist.id}/tracks/${track.id}`, { method: 'DELETE' });

  it('removes a track from its own playlist', async () => {
    const playlist = playlistWithTracks('me', 'Trimmed', '1', ['A', 'B']);
    const res = await remove(playlist, getPlaylistTracks(playlist.id)[0]);
    expect(res.status).toBe(200);
    expect(titlesOf(playlist)).toEqual(['B']);
  });

  it.fails('keeps a track that belongs to a different playlist', async () => {
    const named = playlistWithTracks('me', 'Named in the address', '1', ['A']);
    const owner = playlistWithTracks('me', 'Owner of the track', '1', ['B']);
    await remove(named, getPlaylistTracks(owner.id)[0]);
    expect(titlesOf(owner)).toEqual(['B']);
  });
});

describe('/playlist used by a DJ', () => {
  const client = fakeClient();
  const NAME = 'Hidden';
  let playlist;

  beforeAll(() => {
    playlist = playlistWithTracks('someone-else', NAME, 'home', ['Original']);
  });

  afterEach(() => queues.clear());

  /** Run a subcommand as a DJ of the given server. */
  async function run(subcommand, guildId, options = { name: NAME }) {
    const member = fakeMember({
      id: 'dj',
      guild: fakeGuild(guildId),
      permissions: [PermissionFlagsBits.ManageChannels],
      inVoice: true,
    });
    const interaction = fakeInteraction({ client, member, subcommand, options });
    await playlistCommand.execute(interaction);
    return interaction;
  }

  async function add(guildId, title) {
    client.player.search.mockResolvedValueOnce({
      tracks: [{ title, url: `https://example.com/${title}` }],
    });
    await run('add', guildId, { name: NAME, query: title });
  }

  it('opens a private playlist made in the same server', async () => {
    expect((await run('view', 'home')).text()).toContain('Original');
    expect((await run('list', 'home')).text()).toContain(NAME);

    await run('play', 'home');
    expect(queues.get('home').currentTrack.url).toBe('https://example.com/Original');

    await add('home', 'Added at home');
    expect(titlesOf(playlist)).toContain('Added at home');
  });

  it('cannot view a private playlist made in another server', async () => {
    const text = (await run('view', 'away')).text();
    expect(text).toContain('not found');
    expect(text).not.toContain('Original');
  });

  it('does not see a private playlist made in another server in the list', async () => {
    expect((await run('list', 'away')).text()).not.toContain(NAME);
  });

  it('cannot play a private playlist made in another server', async () => {
    expect((await run('play', 'away')).text()).toContain('not found');
    expect(queues.has('away')).toBe(false);
  });

  it('cannot add to a private playlist made in another server', async () => {
    await add('away', 'Added from away');
    expect(titlesOf(playlist)).not.toContain('Added from away');
  });

  it('still sees public playlists and their own from anywhere in the list', async () => {
    const shared = playlistWithTracks('dashboard', 'From the web', null, ['Web song']);
    updatePlaylist(shared.id, { is_public: true });
    playlistWithTracks('dj', 'My own', 'home', ['Own song']);

    const list = (await run('list', 'away')).text();
    expect(list).toContain('From the web');
    expect(list).toContain('My own');

    expect((await run('view', 'away', { name: 'From the web' })).text()).toContain('Web song');
    expect((await run('view', 'away', { name: 'My own' })).text()).toContain('Own song');
  });
});
