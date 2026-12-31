import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createSession, getDb, initDatabase } from '../src/db/database.js';
import { COOKIE_NAME } from '../src/web/middleware/auth.js';
import { startWebServer } from '../src/web/server.js';

const TOKEN = 'socket-test-token';
const ODD_COOKIE = 'theme=100%';
const client = Object.assign(new EventEmitter(), { guilds: { cache: new Map() } });
let base;

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  initDatabase(join(tmpdir(), `miyabi-socket-test-${process.pid}-${Date.now()}.db`));
  createSession(TOKEN, Math.floor(Date.now() / 1000) + 60);

  const port = await freePort();
  vi.stubEnv('DASHBOARD_PORT', String(port));
  startWebServer(client);
  base = `http://127.0.0.1:${port}`;
  await vi.waitFor(() => fetch(base));
});

afterAll(async () => {
  await client.io?.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Connect over long polling and return the server's answer to the connect packet. */
async function connect(cookie) {
  const headers = { cookie, 'content-type': 'text/plain' };
  const signal = AbortSignal.timeout(2000);
  const url = `${base}/socket.io/?EIO=4&transport=polling`;
  const { sid } = JSON.parse((await (await fetch(url, { headers, signal })).text()).slice(1));
  await fetch(`${url}&sid=${sid}`, { method: 'POST', body: '40', headers, signal });
  return (await fetch(`${url}&sid=${sid}`, { headers, signal })).text();
}

it('answers unauthorized for an undecodable cookie', async () => {
  expect(await connect(`${COOKIE_NAME}=100%`)).toBe('44{"message":"unauthorized"}');
  expect(await connect(ODD_COOKIE)).toBe('44{"message":"unauthorized"}');
  expect((await fetch(base)).status).toBe(200);
});

it('accepts a valid session next to a malformed unrelated cookie', async () => {
  expect(await connect(`${ODD_COOKIE}; ${COOKIE_NAME}=${TOKEN}`)).toMatch(/^40\{"sid":/);
  expect(await connect(`${COOKIE_NAME}=${TOKEN}; ${ODD_COOKIE}`)).toMatch(/^40\{"sid":/);
});

it('refuses the connection when the session check throws', async () => {
  const prepare = vi.spyOn(getDb(), 'prepare').mockImplementation(() => {
    throw new Error('database unavailable');
  });
  try {
    expect(await connect(`${COOKIE_NAME}=${TOKEN}`)).toBe('44{"message":"unauthorized"}');
  } finally {
    prepare.mockRestore();
  }
});
