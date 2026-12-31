import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient, fakeGuild, fakeQueue, queues } from './helpers/fakes.js';

useTempDatabase();
const dashboard = useDashboard({ client: fakeClient({ guilds: [fakeGuild('1')] }) });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  queues.set('1', fakeQueue({ current: 'Now', tracks: ['A'] }));
});
afterEach(() => {
  queues.clear();
  vi.restoreAllMocks();
});

/** Send a body exactly as given. */
const sendRaw = (path, body, cookie = dashboard.cookie) =>
  fetch(dashboard.url + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
    body,
  });

describe('a player request that names no server', () => {
  const actions = ['play', 'seek', 'skip', 'pause', 'resume', 'loop', 'stop', 'volume'];

  it('covers every player action', () => {
    const found = dashboard.routes
      .filter(({ method, path }) => method === 'POST' && path.startsWith('/api/player/'))
      .map(({ path }) => path.split('/')[3]);
    expect(found.sort()).toEqual([...actions].sort());
  });

  it.each(actions)('is refused by %s', async (action) => {
    for (const body of [undefined, {}]) {
      const res = await dashboard.request(`/api/player/${action}`, { method: 'POST', body });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain('guild');
    }
    expect(queues.get('1').delete).not.toHaveBeenCalled();
  });
});

describe('a body the server cannot use', () => {
  it.each(['/api/player/skip', '/api/settings', '/api/playlists', '/api/login'])(
    'answers 400 for broken JSON on %s',
    async (path) => {
      const res = await sendRaw(path, '{"guild": ');
      expect(res.status).toBe(400);
      expect(Object.keys(await res.json())).toEqual(['error']);
    }
  );

  it('answers 413 when it is too large', async () => {
    const res = await sendRaw('/api/player/play', JSON.stringify({ query: 'x'.repeat(200_000) }));
    expect(res.status).toBe(413);
    expect(Object.keys(await res.json())).toEqual(['error']);
  });

  it('still answers 500 without details for any other error', async () => {
    queues.get('1').node.skip.mockImplementation(() => {
      throw Object.assign(new Error('secret detail'), { status: 418 });
    });
    const res = await dashboard.request('/api/player/skip', {
      method: 'POST',
      body: { guild: '1' },
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal server error' });
  });
});

describe('an unknown address', () => {
  const unknown = [
    ['GET', '/api'],
    ['GET', '/api/nothing'],
    ['GET', '/api/player/nothing'],
    ['POST', '/api/player/nothing'],
    ['DELETE', '/api/guilds'],
  ];

  it.each(unknown)('answers 404 as JSON for %s %s', async (method, path) => {
    const res = await dashboard.request(path, { method });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });

  it('looks like a real one without a session', async () => {
    const real = await dashboard.request('/api/guilds', { cookie: null });
    const expected = [real.status, await real.text()];
    expect(expected[0]).toBe(401);
    for (const [method, path] of unknown) {
      const res = await dashboard.request(path, { method, cookie: null });
      expect([res.status, await res.text()]).toEqual(expected);
    }
  });

  it('still opens the page outside /api', async () => {
    const res = await dashboard.request('/anything', { cookie: null });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
  });
});
