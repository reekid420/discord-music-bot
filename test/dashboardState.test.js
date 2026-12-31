import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { once } from 'events';
import { createSession, getDb } from '../src/db/database.js';
import { COOKIE_NAME } from '../src/web/middleware/auth.js';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient, fakeGuild, fakeQueue, fakeTrack, queues } from './helpers/fakes.js';

useTempDatabase();
const client = fakeClient({ guilds: [fakeGuild('1'), fakeGuild('2')] });
const dashboard = useDashboard({ client });

beforeEach(() => {
  queues.set('1', fakeQueue({ current: 'Now', tracks: ['A', 'B'], position: 42_000 }));
  queues.set('2', fakeQueue({ current: 'Elsewhere' }));
});
afterEach(() => {
  queues.clear();
  delete client.isReady;
  dashboard.io.disconnectSockets(true);
});

/** Open a live connection over plain HTTP. `read` waits for messages and returns the events. */
async function connect(cookie = dashboard.cookie) {
  const base = '/socket.io/?EIO=4&transport=polling';
  const opened = await (await dashboard.request(base, { cookie })).text();
  const path = `${base}&sid=${JSON.parse(opened.slice(1)).sid}`;
  const send = (body) =>
    fetch(dashboard.url + path, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', cookie },
      body,
    });
  const readRaw = async () => (await dashboard.request(path, { cookie })).text();

  const connection = once(dashboard.io, 'connection');
  await send('40');
  await readRaw();
  const [socket] = await connection;
  return {
    socket,
    select: (guildId) => send(`42${JSON.stringify(['selectGuild', guildId])}`),
    read: async () =>
      (await readRaw())
        .split('\x1e')
        .filter((packet) => packet.startsWith('42'))
        .map((packet) => JSON.parse(packet.slice(2))),
  };
}

const guildRooms = (socket) => [...socket.rooms].filter((room) => room.startsWith('guild:'));
const getState = async (guild) => (await dashboard.request(`/api/player?guild=${guild}`)).json();

describe('player state', () => {
  it('is the same from the API and the live connection', async () => {
    const page = await connect();
    await page.select('1');
    const [[event, state]] = await page.read();
    expect(event).toBe('playerState');
    expect(state).toEqual(await getState('1'));
    expect(state).toMatchObject({
      guildId: '1',
      active: true,
      isLive: false,
      paused: false,
      progress: { current: 42_000, total: 180_000 },
    });
    expect(state.queue.map((t) => t.title)).toEqual(['A', 'B']);

    dashboard.io.emitState('1');
    expect(await page.read()).toEqual([['playerState', state]]);
  });

  it('is inactive with an empty queue when nothing plays', async () => {
    queues.delete('1');
    expect(await getState('1')).toEqual({ guildId: '1', active: false, queue: [] });
  });

  it.each([
    ['the library says so', { live: true }, true],
    ['yt-dlp says so for a link', { raw: { is_live: true } }, true],
    ['yt-dlp says so for a search', { raw: { live_status: 'is_live' } }, true],
    ['it is a finished stream', { raw: { is_live: false, live_status: 'was_live' } }, false],
    ['only the length is unknown', { durationMS: 0 }, false],
  ])('knows whether a track is live when %s', async (_, extra, expected) => {
    queues.set('1', fakeQueue({ current: fakeTrack('Radio', extra) }));
    expect((await getState('1')).isLive).toBe(expected);
  });

  it('goes to every page when playback is stopped', async () => {
    const page = await connect();
    await page.select('1');
    await page.read();
    queues.get('1').delete.mockImplementation(() => queues.delete('1'));
    await dashboard.request('/api/player/stop', { method: 'POST', body: { guild: '1' } });
    expect(await page.read()).toEqual([
      ['playerState', { guildId: '1', active: false, queue: [] }],
    ]);
  });
});

describe('choosing a server', () => {
  it('leaves the server chosen before', async () => {
    const page = await connect();
    await page.select('1');
    await page.read();
    expect(guildRooms(page.socket)).toEqual(['guild:1']);
    await page.select('2');
    const events = await page.read();
    expect(events.map(([, state]) => state.guildId)).toEqual(['2']);
    expect(guildRooms(page.socket)).toEqual(['guild:2']);
  });

  it('sends the first state only to the page that asked', async () => {
    const first = await connect();
    await first.select('1');
    await first.read();
    const second = await connect();
    await second.select('1');
    await second.read();

    // The next thing the first page hears is this update, with nothing before it
    client.emit('playerDisconnect', '1');
    expect(await first.read()).toEqual([['playerDisconnect', { guildId: '1' }]]);
  });

  it('survives a player that throws', async () => {
    const page = await connect();
    queues.get('1').node.getTimestamp = () => {
      throw new Error('no stream');
    };
    await page.select('1');
    await page.select('2');
    expect((await page.read())[0][1].guildId).toBe('2');
  });
});

describe('ending a session', () => {
  const later = () => Math.floor(Date.now() / 1000) + 60;

  it('closes its live connections on logout, and only its own', async () => {
    createSession('leaving', later());
    const cookie = `${COOKIE_NAME}=leaving`;
    const leaving = [await connect(cookie), await connect(cookie)];
    const staying = await connect();
    await dashboard.request('/api/logout', { method: 'POST', cookie });
    expect(leaving.map(({ socket }) => socket.connected)).toEqual([false, false]);
    expect(staying.socket.connected).toBe(true);
  });

  it('closes an expired connection when it asks for a server', async () => {
    createSession('expiring', later());
    const page = await connect(`${COOKIE_NAME}=expiring`);
    getDb().prepare('UPDATE sessions SET expires_at = 0 WHERE token = ?').run('expiring');
    await page.select('1');
    expect(page.socket.connected).toBe(false);
    expect(guildRooms(page.socket)).toEqual([]);
  });
});

describe('server list', () => {
  it('says the bot is starting until Discord is ready', async () => {
    let ready = false;
    client.isReady = () => ready;
    const res = await dashboard.request('/api/guilds');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'starting' });

    ready = true;
    const guilds = await (await dashboard.request('/api/guilds')).json();
    expect(guilds.map((g) => g.id)).toEqual(['1', '2']);
  });
});

describe('searching for a playlist track', () => {
  it.each([
    ['https://soundcloud.com/artist/song', 'auto'],
    ['some song', 'youtubeSearch'],
  ])('%s uses %s', async (query, searchEngine) => {
    await dashboard.request(`/api/player/search?query=${encodeURIComponent(query)}`);
    expect(client.player.search).toHaveBeenLastCalledWith(query, { searchEngine });
  });
});

describe('a session that expires while the page is open', () => {
  it('ends its live connection by itself, and no other', async () => {
    const endsAt = Math.floor(Date.now() / 1000) + 2;
    createSession('ending-soon', endsAt);
    const staying = await connect();
    const ending = await connect(`${COOKIE_NAME}=ending-soon`);
    expect(ending.socket.connected).toBe(true);

    await once(ending.socket, 'disconnect');
    expect(Date.now()).toBeGreaterThanOrEqual(endsAt * 1000 - 5);
    expect(staying.socket.connected).toBe(true);
  });
});
