import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync } from 'fs';
import { Server } from 'net';
import { createSession } from '../src/db/database.js';
import { COOKIE_NAME } from '../src/web/middleware/auth.js';
import { startWebServer } from '../src/web/server.js';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient } from './helpers/fakes.js';

useTempDatabase();
const dashboard = useDashboard();

const now = () => Math.floor(Date.now() / 1000);

describe('API access', () => {
  const PUBLIC = ['POST /api/login', 'POST /api/logout'];

  /** Call every protected route and return the status of each. */
  async function callAll(cookie) {
    const routes = dashboard.routes.filter(
      ({ method, path }) => path.startsWith('/api') && !PUBLIC.includes(`${method} ${path}`)
    );
    const results = {};
    for (const { method, path } of routes) {
      const res = await dashboard.request(path.replace(/:\w+/g, '1'), {
        method,
        cookie,
        body: method === 'GET' ? undefined : {},
      });
      results[`${method} ${path}`] = res.status;
    }
    return results;
  }

  it('finds the routes of every route file', () => {
    const routeFiles = readdirSync(new URL('../src/web/routes/', import.meta.url));
    const bases = new Set(dashboard.routes.map(({ path }) => path.split('/')[2]));
    for (const name of ['login', 'logout', undefined]) bases.delete(name);
    bases.delete('{*path}');
    expect(bases.size).toBe(routeFiles.length);
  });

  it('refuses every route without a session', async () => {
    const results = await callAll(null);
    expect(Object.keys(results).length).toBeGreaterThan(20);
    expect(Object.entries(results).filter(([, status]) => status !== 401)).toEqual([]);
  });

  it('refuses a made-up session and an expired one', async () => {
    createSession('expired-api', now() - 1);
    for (const token of ['made-up', 'expired-api']) {
      const res = await dashboard.request('/api/guilds', { cookie: `${COOKIE_NAME}=${token}` });
      expect(res.status).toBe(401);
    }
  });

  it('lets a logged-in user reach every route', async () => {
    const results = await callAll(dashboard.cookie);
    expect(Object.entries(results).filter(([, status]) => status === 401)).toEqual([]);
  });

  it('stops accepting a session after logout', async () => {
    createSession('logging-out', now() + 60);
    const cookie = `${COOKIE_NAME}=logging-out`;
    expect((await dashboard.request('/api/guilds', { cookie })).status).toBe(200);
    await dashboard.request('/api/logout', { method: 'POST', cookie });
    expect((await dashboard.request('/api/guilds', { cookie })).status).toBe(401);
  });
});

describe('live updates connection', () => {
  /** Open a Socket.io connection over plain HTTP and return the server's answer to it. */
  async function connect(cookie) {
    const base = '/socket.io/?EIO=4&transport=polling';
    const opened = await (await dashboard.request(base, { cookie })).text();
    const session = `${base}&sid=${JSON.parse(opened.slice(1)).sid}`;
    await fetch(dashboard.url + session, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', ...(cookie && { cookie }) },
      body: '40',
    });
    return (await dashboard.request(session, { cookie })).text();
  }

  const connected = () => dashboard.io.of('/').sockets.size;

  it('is refused without a valid session', async () => {
    createSession('expired-socket', now() - 1);
    for (const token of [null, 'made-up', 'expired-socket']) {
      const answer = await connect(token && `${COOKIE_NAME}=${token}`);
      expect(answer).toMatch(/^44/);
      expect(answer).toContain('unauthorized');
    }
    expect(connected()).toBe(0);
  });

  it('is accepted with a valid session', async () => {
    expect(await connect(dashboard.cookie)).toMatch(/^40\{"sid":/);
    expect(connected()).toBe(1);
  });
});

describe('dashboard port', () => {
  const original = process.env.DASHBOARD_PORT;

  afterEach(() => {
    vi.restoreAllMocks();
    if (original === undefined) delete process.env.DASHBOARD_PORT;
    else process.env.DASHBOARD_PORT = original;
  });

  it.each([
    [undefined, 3000],
    ['', 3000],
    ['abc', 3000],
    ['-1', 3000],
    ['70000', 3000],
    ['8080', 8080],
    ['0', 0],
  ])('DASHBOARD_PORT=%s listens on %i', (value, expected) => {
    if (value === undefined) delete process.env.DASHBOARD_PORT;
    else process.env.DASHBOARD_PORT = value;
    const listen = vi.spyOn(Server.prototype, 'listen').mockReturnThis();

    const { io } = startWebServer(fakeClient());
    expect(listen.mock.calls[0][0]).toBe(expected);
    io.engine.close();
  });
});
