import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import { QueryType } from 'discord-player';
import * as playlistCommand from '../src/bot/commands/playlist.js';
import {
  addPlaylistTrack,
  createPlaylist,
  deletePlaylist,
  getDb,
  getPlaylistById,
  getPlaylistTracks,
  movePlaylistTrack,
  resolvePlaylistByName,
  updatePlaylist,
} from '../src/db/database.js';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import {
  fakeClient,
  fakeGuild,
  fakeInteraction,
  fakeMember,
  fakeTrack,
  queues,
} from './helpers/fakes.js';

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
    const asDJ = (guildId) => resolvePlaylistByName('Secret', 'me', { djOverride: true, guildId });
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

describe('moving a track in a playlist', () => {
  const trackOf = (playlist, title) =>
    getPlaylistTracks(playlist.id).find((t) => t.title === title);
  const ordersOf = (playlist) =>
    Object.fromEntries(getPlaylistTracks(playlist.id).map((t) => [t.title, t.track_order]));
  const send = (playlist, trackId, body) =>
    dashboard.request(`/api/playlists/${playlist.id}/tracks/${trackId}/move`, {
      method: 'POST',
      body,
    });
  const move = (playlist, title, before) =>
    send(playlist, trackOf(playlist, title).id, {
      before: before && trackOf(playlist, before).id,
    });

  it('puts it before another track or at the end, and changes only that track', async () => {
    const list = playlistWithTracks('me', 'Move', '1', ['A', 'B', 'C', 'D']);
    const first = ordersOf(list);
    expect((await move(list, 'D', 'B')).status).toBe(200);
    expect(titlesOf(list)).toEqual(['A', 'D', 'B', 'C']);
    expect(ordersOf(list)).toEqual({ ...first, D: 1.5 });
    await move(list, 'C', 'A');
    expect(titlesOf(list)).toEqual(['C', 'A', 'D', 'B']);
    await move(list, 'A', null);
    expect(titlesOf(list)).toEqual(['C', 'D', 'B', 'A']);
    addPlaylistTrack(list.id, { title: 'New', url: 'https://example.com/New' });
    expect(titlesOf(list)).toEqual(['C', 'D', 'B', 'A', 'New']);
  });

  it('survives many moves between the same two tracks', () => {
    const list = playlistWithTracks('me', 'Many', '1', ['First', 'X', 'Y', 'Last']);
    const ids = Object.fromEntries(getPlaylistTracks(list.id).map((t) => [t.title, t.id]));
    for (let i = 0; i < 500; i++) {
      const [moved, other] = i % 2 ? ['X', 'Y'] : ['Y', 'X'];
      expect(movePlaylistTrack(list.id, ids[moved], ids[other])).toBe('moved');
      expect(titlesOf(list)).toEqual(['First', moved, other, 'Last']);
    }
  });

  it('numbers again when tracks have the same order, and leaves other playlists alone', async () => {
    const list = playlistWithTracks('me', 'Ties', '1', ['A', 'B', 'C']);
    const other = playlistWithTracks('me', 'Other ties', '1', ['P', 'Q']);
    const before = ordersOf(other);
    getDb()
      .prepare('UPDATE playlist_tracks SET track_order = 7 WHERE playlist_id = ?')
      .run(list.id);
    expect(titlesOf(list)).toEqual(['A', 'B', 'C']);
    await move(list, 'C', 'B');
    expect(titlesOf(list)).toEqual(['A', 'C', 'B']);
    expect(ordersOf(other)).toEqual(before);
  });

  it('moves the chosen copy of a track that is in it twice', async () => {
    const list = playlistWithTracks('me', 'Copies', '1', ['Same', 'A', 'Same']);
    const [firstCopy, , secondCopy] = getPlaylistTracks(list.id);
    await send(list, secondCopy.id, { before: firstCopy.id });
    expect(getPlaylistTracks(list.id).map((t) => t.id)).toEqual([
      secondCopy.id,
      firstCopy.id,
      trackOf(list, 'A').id,
    ]);
  });

  it('refuses tracks of another playlist, and a place that is gone', async () => {
    const list = playlistWithTracks('me', 'Mine only', '1', ['A', 'B']);
    const other = playlistWithTracks('me', 'Not this', '1', ['P', 'Q']);
    const foreign = trackOf(other, 'P').id;
    expect((await send(list, foreign, { before: null })).status).toBe(404);
    expect((await send({ id: 999_999 }, foreign, { before: null })).status).toBe(404);
    expect((await send(list, trackOf(list, 'A').id, { before: foreign })).status).toBe(409);
    for (const body of [undefined, {}, { before: 'x' }, { before: 1.5 }]) {
      expect((await send(list, trackOf(list, 'A').id, body)).status).toBe(400);
    }
    expect(titlesOf(list)).toEqual(['A', 'B']);
    expect(titlesOf(other)).toEqual(['P', 'Q']);
  });

  it('is what /playlist view and /playlist play use', async () => {
    const list = playlistWithTracks('me', 'Ordered', '1', ['One', 'Two', 'Three']);
    await move(list, 'Three', 'One');
    const guild = fakeGuild('1');
    const client = fakeClient({ guilds: [guild] });
    const run = async (subcommand) => {
      const member = fakeMember({
        id: 'me',
        guild,
        permissions: [PermissionFlagsBits.ManageChannels],
        inVoice: true,
      });
      const options = { name: 'Ordered' };
      const interaction = fakeInteraction({ client, member, subcommand, options });
      await playlistCommand.execute(interaction);
      return interaction;
    };

    await run('play');
    const { currentTrack, tracks } = queues.get('1');
    queues.clear();
    expect([currentTrack, ...tracks.store].map((t) => t.url)).toEqual([
      'https://example.com/Three',
      'https://example.com/One',
      'https://example.com/Two',
    ]);
    expect((await run('view')).text()).toMatch(/1\.\*\* Three.*2\.\*\* One.*3\.\*\* Two/);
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

  it('keeps a track that belongs to a different playlist', async () => {
    const named = playlistWithTracks('me', 'Named in the address', '1', ['A']);
    const owner = playlistWithTracks('me', 'Owner of the track', '1', ['B']);
    expect((await remove(named, getPlaylistTracks(owner.id)[0])).status).toBe(404);
    expect(titlesOf(owner)).toEqual(['B']);
  });
});

describe('changing a playlist from the dashboard', () => {
  const send = (method, path, body) => dashboard.request(`/api/playlists${path}`, { method, body });

  it('renames, and refuses a taken or empty name without changing anything', async () => {
    createPlaylist('web', 'Taken', null);
    const { id } = createPlaylist('web', 'Before', null);

    expect((await send('PUT', `/${id}`, { name: 'Taken', is_public: true })).status).toBe(409);
    expect((await send('PUT', `/${id}`, { name: '  ' })).status).toBe(400);
    expect((await send('PUT', `/${id}`, { name: 5 })).status).toBe(400);
    expect(getPlaylistById(id)).toMatchObject({ name: 'Before', is_public: 0 });

    const res = await send('PUT', `/${id}`, { name: 'After', is_public: true });
    expect(await res.json()).toMatchObject({ name: 'After', is_public: 1 });
  });

  it('refuses requests without a body', async () => {
    const { id } = createPlaylist('web', 'No body', null);
    const calls = [
      ['POST', ''],
      ['PUT', `/${id}`],
      ['POST', `/${id}/tracks`],
      ['POST', `/${id}/play`],
      ['POST', `/${id}/import`],
    ];
    for (const [method, path] of calls) expect((await send(method, path)).status).toBe(400);
  });

  it('lists track counts', async () => {
    const { id } = playlistWithTracks('web', 'Counted', null, ['A', 'B']);
    const found = (await (await send('GET', '')).json()).find((p) => p.id === id);
    expect(found.trackCount).toBe(2);
    expect(found).not.toHaveProperty('track_count');
  });

  it('allows the same track to be added by hand twice', async () => {
    const playlist = createPlaylist('web', 'Twice', null);
    const track = { title: 'A', url: 'https://example.com/A' };
    await send('POST', `/${playlist.id}/tracks`, track);
    await send('POST', `/${playlist.id}/tracks`, track);
    expect(titlesOf(playlist)).toEqual(['A', 'A']);
  });
});

describe('importing a playlist', () => {
  const LINK = 'https://www.youtube.com/playlist?list=PL1';
  const found = (titles) => ({
    tracks: titles.map((t) => fakeTrack(t)),
    playlist: { title: 'Mix' },
  });

  async function viaDashboard(playlist, titles) {
    dashboard.client.player.search.mockResolvedValueOnce(found(titles));
    return dashboard.request(`/api/playlists/${playlist.id}/import`, {
      method: 'POST',
      body: { url: LINK },
    });
  }

  async function viaCommand(playlist, titles) {
    const client = fakeClient();
    client.player.search.mockResolvedValueOnce(found(titles));
    const interaction = fakeInteraction({
      client,
      member: fakeMember({ id: playlist.owner_id, guild: fakeGuild('1') }),
      subcommand: 'add',
      options: { name: playlist.name, query: LINK },
    });
    await playlistCommand.execute(interaction);
    return interaction.text();
  }

  /** Make the database refuse one title while `action` runs. */
  async function refusing(title, action) {
    getDb().exec(`CREATE TRIGGER refuse_track BEFORE INSERT ON playlist_tracks
      WHEN NEW.title = '${title}' BEGIN SELECT RAISE(ABORT, 'refused by test'); END`);
    try {
      return await action();
    } finally {
      getDb().exec('DROP TRIGGER refuse_track');
    }
  }

  /** The same request from Discord and from the dashboard. Both give the reply as text. */
  const ways = {
    async Discord(playlist, query, result) {
      const client = fakeClient();
      client.player.search.mockResolvedValueOnce(result);
      const member = fakeMember({ id: playlist.owner_id, guild: fakeGuild('1') });
      const options = { name: playlist.name, query };
      const interaction = fakeInteraction({ client, member, subcommand: 'add', options });
      await playlistCommand.execute(interaction);
      return interaction.text();
    },
    async dashboard(playlist, url, result) {
      dashboard.client.player.search.mockResolvedValueOnce(result);
      const path = `/api/playlists/${playlist.id}/import`;
      return (await dashboard.request(path, { method: 'POST', body: { url } })).text();
    },
  };
  const SET = 'https://soundcloud.com/artist/sets/mix';
  const ALBUM = 'https://open.spotify.com/album/1NAmidJlEaVgA3MpcPFYGq';

  describe.each(Object.entries(ways))('from %s', (from, add) => {
    it.each([SET, ALBUM, 'https://music.apple.com/us/album/lover/1468058165'])(
      'adds every track of %s',
      async (link) => {
        const playlist = playlistWithTracks('me', `All ${from} ${link}`, '1', ['A']);
        const text = await add(playlist, link, found(['A', 'B', 'C']));
        expect(titlesOf(playlist)).toEqual(['A', 'B', 'C']);
        expect(text).toMatch(/Mix/);
        expect(text).toMatch(
          from === 'Discord' ? /\*\*2\*\*.*Skipped \*\*1\*\*/ : /"added":2,"skipped":1/
        );
      }
    );

    it('takes the first 200 tracks and says what it left out', async () => {
      const titles = Array.from({ length: 228 }, (_, i) => `T${i}`);
      const playlist = createPlaylist('me', `Cut ${from}`, '1');
      const text = await add(playlist, SET, found(titles));
      expect(titlesOf(playlist)).toEqual(titles.slice(0, 200));
      expect(text).toMatch(from === 'Discord' ? /first \*\*200\*\* of \*\*228\*\*/ : /"cut":28\b/);
    });

    it('says nothing about a limit at exactly 200', async () => {
      const titles = Array.from({ length: 200 }, (_, i) => `T${i}`);
      const playlist = createPlaylist('me', `Full ${from}`, '1');
      const text = await add(playlist, SET, found(titles));
      expect(titlesOf(playlist)).toHaveLength(200);
      expect(text).toMatch(from === 'Discord' ? /^(?!.*first)/ : /"cut":0\b/);
    });

    it('adds one track for a link that is not a playlist', async () => {
      const playlist = createPlaylist('me', `One ${from}`, '1');
      await add(playlist, 'https://soundcloud.com/artist/song', {
        tracks: [fakeTrack('Match'), fakeTrack('Other')],
        playlist: null,
      });
      expect(titlesOf(playlist)).toEqual(['Match']);
    });
  });

  it('skips links it already has, from the dashboard', async () => {
    const playlist = playlistWithTracks('me', 'Import web', '1', ['A']);
    const res = await viaDashboard(playlist, ['A', 'B', 'B', 'C']);
    expect(await res.json()).toMatchObject({ added: 2, skipped: 2, total: 4 });
    expect(titlesOf(playlist)).toEqual(['A', 'B', 'C']);
  });

  it('skips links it already has, from Discord', async () => {
    const playlist = playlistWithTracks('me', 'Import chat', '1', ['A']);
    const text = await viaCommand(playlist, ['A', 'B']);
    expect(text).toContain('Imported **1**');
    expect(text).toContain('Skipped **1**');
    expect(titlesOf(playlist)).toEqual(['A', 'B']);
  });

  it('says when a playlist or album link has no tracks', async () => {
    const playlist = createPlaylist('me', 'Import empty', '1');
    const text = await ways.Discord(playlist, ALBUM, { tracks: [], playlist: null });
    expect(text).toContain('No tracks found in that playlist or album.');
  });

  it('reports a database error and adds nothing', async () => {
    const playlist = playlistWithTracks('me', 'Import broken', '1', ['A']);
    const res = await refusing('C', () => viaDashboard(playlist, ['B', 'C']));
    expect(res.status).toBe(500);

    const text = await refusing('C', () => viaCommand(playlist, ['B', 'C']));
    expect(text).toContain('❌');
    expect(text).not.toContain('refused by test');
    expect(titlesOf(playlist)).toEqual(['A']);
  });
});

describe('/playlist add with a query', () => {
  it.each([
    ['https://soundcloud.com/artist/song', QueryType.AUTO],
    ['https://open.spotify.com/track/1', QueryType.AUTO],
    ['https://www.youtube.com/watch?v=abc', QueryType.AUTO],
    ['artist song', QueryType.YOUTUBE_SEARCH],
  ])('looks up %s with %s', async (query, searchEngine) => {
    const playlist = createPlaylist('me', `For ${query}`, '1');
    const client = fakeClient();
    client.player.search.mockResolvedValueOnce({ tracks: [fakeTrack('Found')] });
    const member = fakeMember({ id: 'me', guild: fakeGuild('1') });
    const options = { name: playlist.name, query };
    await playlistCommand.execute(fakeInteraction({ client, member, subcommand: 'add', options }));

    expect(client.player.search).toHaveBeenCalledExactlyOnceWith(
      query,
      expect.objectContaining({ searchEngine })
    );
    expect(titlesOf(playlist)).toEqual(['Found']);
  });
});

describe('long lists in Discord', () => {
  async function describeAs(user, subcommand, options) {
    const member = fakeMember({ id: user, guild: fakeGuild('1') });
    const interaction = fakeInteraction({ client: fakeClient(), member, subcommand, options });
    await playlistCommand.execute(interaction);
    return interaction.replies[0].embeds[0].data.description;
  }

  /** Every line is whole, and shown plus left out is everything. */
  function expectCut(description, total, line) {
    expect(description.length).toBeLessThanOrEqual(4096);
    const lines = description.split('\n');
    const left = Number(lines.pop().match(/^and (\d+) more$/)[1]);
    for (const text of lines) expect(text).toMatch(line);
    expect(lines.length + left).toBe(total);
    // One more line would not have fitted.
    expect(description.length + lines.at(-1).length + 1).toBeGreaterThan(4096);
  }

  it('cuts a playlist with too many tracks', async () => {
    const titles = Array.from({ length: 150 }, (_, i) => `${i} `.padEnd(50, 'x'));
    playlistWithTracks('long', 'Big', '1', titles);
    expectCut(await describeAs('long', 'view', { name: 'Big' }), 150, /^\*\*\d+\.\*\* \d+ x+$/);
  });

  it('cuts a list with too many playlists', async () => {
    for (let i = 0; i < 99; i++) createPlaylist('many', `${i} `.padEnd(50, 'y'), '1');
    playlistWithTracks('many', 'z'.repeat(5000), '1', ['A', 'B']); // a name only the dashboard allows
    expectCut(await describeAs('many', 'list'), 100, / — \d+ tracks$/);
  });

  it('shows short lists in full, with their track counts', async () => {
    playlistWithTracks('few', 'Two', '1', ['A', 'B']);
    expect(await describeAs('few', 'list')).toBe('**1.** 🔒 Two — 2 tracks');
    expect(await describeAs('few', 'view', { name: 'Two' })).toBe('**1.** A\n**2.** B');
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

describe('playing a playlist from the dashboard', () => {
  const guild = fakeGuild('play');
  const { client } = dashboard;
  let playlist;

  beforeAll(() => {
    guild.channels.cache.set('vc', {
      id: 'vc',
      guild,
      isVoiceBased: () => true,
      members: { filter: () => ({ size: 1 }) },
    });
    client.guilds.cache.set(guild.id, guild);
    playlist = createPlaylist('me', 'From dashboard', guild.id);
    for (const id of ['aaaaaaaaaaa', 'bbbbbbbbbbb']) {
      const url = `https://www.youtube.com/watch?v=${id}`;
      addPlaylistTrack(playlist.id, { title: id, url, duration_ms: 60_000 });
    }
  });
  afterEach(() => {
    queues.clear();
    vi.restoreAllMocks();
  });

  const play = () =>
    dashboard.request(`/api/playlists/${playlist.id}/play`, {
      method: 'POST',
      body: { guild: guild.id },
    });

  it('uses the stored details instead of looking up each track', async () => {
    client.player.search.mockClear();
    const res = await play();
    expect(await res.json()).toEqual({ success: true, added: 2, total: 2 });
    expect(client.player.search).not.toHaveBeenCalled();
    expect(queues.get(guild.id).currentTrack.title).toBe('aaaaaaaaaaa');
    expect(queues.get(guild.id).titles()).toEqual(['bbbbbbbbbbb']);
  });

  it('answers 500 without details when it cannot join', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(client.player.nodes, 'create').mockImplementationOnce(() => {
      throw new Error('internal detail');
    });
    const res = await play();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to play playlist' });
  });
});
