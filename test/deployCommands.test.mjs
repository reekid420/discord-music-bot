import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

// Runs the real script in a subprocess. discord.js and .env are replaced, so nothing reaches Discord.
const harness = `
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceTextModule, SyntheticModule } from 'node:vm';

const { failing = [], loginFails = false } = JSON.parse(process.argv[1]);
const realTimeout = setTimeout;
globalThis.setTimeout = (fn) => realTimeout(fn, 0); // do not wait for the server list

class REST {
  setToken() { return this; }
  async put(route) {
    if (failing.includes(route)) throw new Error('Missing Access');
    console.log('[Test] registered ' + route);
  }
}
class Client {
  guilds = { cache: new Map(['a', 'b'].map((id) => [id, { id, name: 'Server ' + id }])) };
  async login() {
    this.connection = setInterval(() => {}, 1000); // an open connection keeps Node running
    if (loginFails) throw new Error('An invalid token was provided.');
  }
  destroy() { clearInterval(this.connection); }
}
const mocks = {
  'dotenv/config': {},
  'discord.js': {
    REST,
    Client,
    Routes: { applicationGuildCommands: (app, guild) => guild },
    GatewayIntentBits: { Guilds: 1 },
  },
  fs: { readdirSync: () => [] },
  path: { dirname, join },
  url: { fileURLToPath },
};
const entry = new URL('../src/bot/deploy-commands.js', ${JSON.stringify(import.meta.url)});
const module = new SourceTextModule(readFileSync(entry, 'utf8'), {
  initializeImportMeta(meta) { meta.url = entry.href; },
});
await module.link(specifier => {
  if (!(specifier in mocks)) throw new Error('Unexpected import: ' + specifier);
  const exports = mocks[specifier];
  return new SyntheticModule(Object.keys(exports), function () {
    for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
  });
});
await module.evaluate();
`;

function deploy(scenario, guildId = '') {
  const args = ['--experimental-vm-modules', '--input-type=module', '-e', harness];
  const result = spawnSync(process.execPath, [...args, JSON.stringify(scenario)], {
    encoding: 'utf8',
    timeout: 5000,
    env: { ...process.env, DISCORD_TOKEN: 'mock', CLIENT_ID: 'mock', GUILD_ID: guildId },
  });
  assert.ifError(result.error);
  return result;
}

test('registering everywhere exits with 0', () => {
  const { status, stdout } = deploy({});
  assert.equal(status, 0);
  assert.match(stdout, /registered a\n[^]*registered b\n/);
  assert.match(stdout, /live on all servers/);
});

test('one failed server exits with 1, after trying the others', () => {
  const { status, stdout, stderr } = deploy({ failing: ['a'] });
  assert.equal(status, 1);
  assert.match(stdout, /registered b/);
  assert.match(stderr, /Server a \(a\): Missing Access/);
  assert.doesNotMatch(stdout, /live on all servers/);
});

test('a failed login exits with 1', () => {
  const { status, stderr } = deploy({ loginFails: true });
  assert.equal(status, 1);
  assert.match(stderr, /An invalid token was provided/);
});

test('one chosen server exits with 0 or 1', () => {
  assert.equal(deploy({}, 'only').status, 0);
  assert.equal(deploy({ failing: ['only'] }, 'only').status, 1);
});
