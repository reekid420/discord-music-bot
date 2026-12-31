import { afterAll, beforeAll } from 'vitest';
import express from 'express';
import { once } from 'events';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { startWebServer } from '../../src/web/server.js';
import { COOKIE_NAME } from '../../src/web/middleware/auth.js';
import { fakeClient } from './fakes.js';

export const PASSWORD = 'test-only-password';

/**
 * Run the real dashboard on a free port for the calling test file, with a logged-in session.
 * Call `useTempDatabase()` first, so the database outlives the server.
 */
export function useDashboard({ client = fakeClient() } = {}) {
  const dashboard = { client };
  const savedEnv = {};
  const env = { DASHBOARD_PORT: '0', DASHBOARD_PASSWORD: PASSWORD };
  let stop;

  /** Call the dashboard. `body` is sent as JSON unless it is a FormData. */
  dashboard.request = (path, { method = 'GET', body, cookie = dashboard.cookie } = {}) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(dashboard.url + path, { method, headers, body });
  };

  dashboard.login = (password) =>
    dashboard.request('/api/login', { method: 'POST', body: { password }, cookie: null });

  beforeAll(async () => {
    dashboard.uploadsDir = mkdtempSync(join(tmpdir(), 'miyabi-test-uploads-'));
    env.UPLOADS_DIR = dashboard.uploadsDir;
    for (const [key, value] of Object.entries(env)) {
      savedEnv[key] = process.env[key];
      process.env[key] = value;
    }

    const recorder = recordMounts();
    let started;
    try {
      started = startWebServer(client);
    } finally {
      recorder.restore();
    }
    const { app, server, io } = started;
    stop = async () => {
      server.closeAllConnections();
      await io.close();
    };
    if (!server.listening) await once(server, 'listening');

    dashboard.io = io;
    dashboard.routes = listRoutes(app, recorder.mounts);
    dashboard.url = `http://127.0.0.1:${server.address().port}`;

    const res = await dashboard.login(PASSWORD);
    dashboard.cookie = res.headers.getSetCookie()[0]?.split(';')[0];
    if (!dashboard.cookie?.startsWith(`${COOKIE_NAME}=`)) throw new Error('Test login failed');
  });

  afterAll(async () => {
    await stop?.();
    rmSync(dashboard.uploadsDir, { recursive: true, force: true });
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  return dashboard;
}

/** Express does not keep the path a router was mounted on, so note it while the app is built. */
function recordMounts() {
  const mounts = [];
  const original = express.application.use;
  express.application.use = function (...args) {
    const path = typeof args[0] === 'function' ? '/' : args[0];
    for (const handler of args.flat(Infinity)) if (handler?.stack) mounts.push({ path, handler });
    return original.apply(this, args);
  };
  return { mounts, restore: () => (express.application.use = original) };
}

/** Every route the app answers, read from the app and the routers mounted on it. */
function listRoutes(app, mounts) {
  return [{ path: '', handler: app.router }, ...mounts].flatMap(({ path: base, handler }) =>
    handler.stack.flatMap((layer) => {
      if (!layer.route) {
        // A router inside a router would be missed without a word, so refuse it.
        if (layer.handle.stack && handler !== app.router) {
          throw new Error(`Nested router under ${base}: teach listRoutes about it`);
        }
        return [];
      }
      return Object.keys(layer.route.methods).map((method) => ({
        method: method.toUpperCase(),
        path: `${base}${layer.route.path}`,
      }));
    })
  );
}
