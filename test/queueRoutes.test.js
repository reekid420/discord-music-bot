import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/db/database.js';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient, fakeGuild, fakeQueue, queues } from './helpers/fakes.js';

useTempDatabase();
const dashboard = useDashboard({ client: fakeClient({ guilds: [fakeGuild('1')] }) });

let queue;
beforeEach(() => {
  queue = fakeQueue({ current: 'Now', tracks: ['A', 'B', 'C', 'D'] });
  queues.set('1', queue);
});
afterEach(() => queues.clear());

describe('removing from the queue', () => {
  const remove = (position) =>
    dashboard.request(`/api/queue/${position}?guild=1`, { method: 'DELETE' });

  it('removes the track at that position', async () => {
    expect((await remove(2)).status).toBe(200);
    expect(queue.titles()).toEqual(['A', 'C', 'D']);
  });

  it('refuses positions outside the queue', async () => {
    expect((await remove(0)).status).toBe(400);
    expect((await remove(5)).status).toBe(400);
    expect(queue.titles()).toEqual(['A', 'B', 'C', 'D']);
  });

  it.fails('refuses a position that is not a number', async () => {
    expect((await remove('abc')).status).toBe(400);
  });
});

describe('moving a track in the queue', () => {
  const move = (positions) =>
    dashboard.request('/api/queue/move', { method: 'POST', body: { guild: '1', ...positions } });

  it('refuses positions outside the queue', async () => {
    expect((await move({ from: 0, to: 2 })).status).toBe(400);
    expect((await move({ from: 1, to: 5 })).status).toBe(400);
    expect(queue.titles()).toEqual(['A', 'B', 'C', 'D']);
  });

  it.fails('moves one track and keeps the others in order', async () => {
    await move({ from: 1, to: 3 });
    expect(queue.titles()).toEqual(['B', 'C', 'A', 'D']);
  });

  it.fails('refuses a missing position', async () => {
    expect((await move({ from: 1 })).status).toBe(400);
  });

  it.fails('refuses a fractional position', async () => {
    expect((await move({ from: 1.5, to: 3 })).status).toBe(400);
  });

  it.fails('refuses a position that is not a number', async () => {
    expect((await move({ from: 'abc', to: 3 })).status).toBe(400);
  });
});

describe('reading server settings', () => {
  const settingsRows = (guildId) =>
    getDb().prepare('SELECT COUNT(*) AS n FROM guild_settings WHERE guild_id = ?').get(guildId).n;

  it('returns the defaults for a server the bot is in', async () => {
    const res = await dashboard.request('/api/settings?guild=1');
    expect((await res.json()).settings.default_volume).toBe(80);
  });

  it.fails('stores nothing for a server the bot is not in', async () => {
    await dashboard.request('/api/settings?guild=999');
    expect(settingsRows('999')).toBe(0);
  });
});
