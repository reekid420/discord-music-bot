import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The real script and the real git, with stand-ins for systemd, pnpm and the network.
const realScript = fileURLToPath(new URL('../scripts/update.sh', import.meta.url));
const commonScript = fileURLToPath(new URL('../scripts/common.sh', import.meta.url));
const ytdlp = (version) => `#!/bin/sh
# ${version}
if [ "$1" = -U ]; then sed -i 's/^# .*/# 2026.02.02/' "$0"; echo Updated; exit; fi
sed -n 's/^# //p' "$0"
`;
const stubs = {
  id: 'echo 0',
  systemctl: `echo "systemctl $*" >> "$LOG"
case "$*" in *NRestarts*) echo 0;; *User*) echo miyabi;; esac`,
  journalctl: '[ -f "$SILENT" ] || echo "[Ready] Logged in as Test"',
  runuser: 'shift 3; exec "$@"',
  pgrep: 'exit 1',
  sleep: 'exit 0',
  // Like the real install, this brings another yt-dlp
  pnpm: 'echo "pnpm $*" >> "$LOG"; echo "# 2099.09.09" > node_modules/youtube-dl-exec/bin/yt-dlp',
  curl: 'case "$*" in *github.com*) printf "https://github.com/yt-dlp/yt-dlp/releases/tag/$LATEST";; esac',
};

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'miyabi-update-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const origin = join(dir, 'github');
  const server = join(dir, 'server');
  const bin = join(dir, 'bin');
  const units = join(dir, 'units');
  const log = join(dir, 'log');
  const git = (cwd, ...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd,
      encoding: 'utf8',
    }).trim();
  const write = (root, files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
  };
  const publish = (message, files) => {
    write(origin, files);
    git(origin, 'add', '-A');
    git(origin, 'commit', '-qm', message);
  };

  mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  mkdirSync(join(origin, 'scripts'));
  cpSync(realScript, join(origin, 'scripts/update.sh'));
  cpSync(commonScript, join(origin, 'scripts/common.sh'));
  publish('first', {
    '.gitignore': 'node_modules/\n.env\n',
    'dj-miyabi.service': 'old unit\n',
    'src/bot/commands/play.js': 'old',
    'src/bot/deploy-commands.js': 'console.log("registered")',
    'scripts/backup.mjs': 'console.log("backed up")',
    'scripts/check-install.mjs': 'console.log("loads")',
  });
  git(dir, 'clone', '-q', origin, server);
  const binary = join(server, 'node_modules/youtube-dl-exec/bin/yt-dlp');
  write(server, { '.env': 'DASHBOARD_PORT=3000\n', 'node_modules/youtube-dl-exec/bin/yt-dlp': ytdlp('2026.01.01') });
  chmodSync(binary, 0o755);
  write(units, { 'dj-miyabi.service': 'old unit\n' });
  for (const [name, body] of Object.entries(stubs)) {
    write(bin, { [name]: `#!/bin/sh\n${body}\n` });
    chmodSync(join(bin, name), 0o755);
  }

  return {
    publish,
    units,
    server,
    silence: () => writeFileSync(join(dir, 'silent'), ''),
    unit: () => readFileSync(join(units, 'dj-miyabi.service'), 'utf8').trim(),
    version: () => git(server, 'log', '-1', '--format=%s'),
    ytdlp: () => execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim(),
    log: () => (existsSync(log) ? readFileSync(log, 'utf8') : ''),
    run({ args = [], answers = '', latest = '2026.01.01' } = {}) {
      const result = spawnSync('bash', [join(server, 'scripts/update.sh'), ...args], {
        cwd: dir,
        encoding: 'utf8',
        input: answers,
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          LOG: log,
          LATEST: latest,
          SILENT: join(dir, 'silent'),
          SYSTEMD_UNITS_DIR: units,
        },
      });
      return { ...result, output: result.stdout + result.stderr };
    },
  };
}
const all = { args: ['--accept-all'] };

test('git keeps the script executable', () => {
  const listed = execFileSync('git', ['ls-files', '-s', realScript], {
    cwd: dirname(realScript),
    encoding: 'utf8',
  });
  assert.match(listed, /^100755 /);
});

test('does nothing when everything is up to date', (t) => {
  const s = setup(t);
  const result = s.run();
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Nothing installed/);
  assert.doesNotMatch(s.log(), /stop|pnpm/);
});

test('--accept-all installs the code, the unit, the commands and yt-dlp', (t) => {
  const s = setup(t);
  s.publish('second', { 'dj-miyabi.service': 'new unit\n', 'src/bot/commands/play.js': 'new' });
  const result = s.run({ ...all, latest: '2026.02.02' });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /backed up[\s\S]*loads[\s\S]*registered[\s\S]*Done/);
  assert.equal(s.version(), 'second');
  assert.equal(s.unit(), 'new unit');
  assert.equal(s.ytdlp(), '2026.02.02');
});

test('no answer or "n" changes nothing', (t) => {
  const s = setup(t);
  s.publish('second', { a: '1' });
  for (const answers of ['', 'n\n', 'y\nn\n']) {
    const result = s.run({ answers });
    assert.equal(result.status, 0, result.output);
    assert.equal(s.version(), 'first');
  }
  assert.doesNotMatch(s.log(), /stop|pnpm/);
});

test('each step can be refused on its own', (t) => {
  const s = setup(t);
  s.publish('second', { 'dj-miyabi.service': 'new unit\n', 'src/bot/commands/play.js': 'new' });
  // code yes, unit no, commands no, yt-dlp no, restart yes
  const result = s.run({ answers: 'y\nn\nn\nn\ny\n', latest: '2026.02.02' });
  assert.equal(result.status, 0, result.output);
  assert.equal(s.version(), 'second');
  assert.equal(s.unit(), 'old unit');
  assert.equal(s.ytdlp(), '2026.01.01', 'the install must not change yt-dlp unasked');
  assert.doesNotMatch(result.output, /registered/);
});

test('leaves a unit that was edited on the server alone', (t) => {
  const s = setup(t);
  writeFileSync(join(s.units, 'dj-miyabi.service'), 'edited by hand\n');
  s.publish('second', { 'dj-miyabi.service': 'new unit\n' });
  const result = s.run(all);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /changed by hand/);
  assert.equal(s.unit(), 'edited by hand');
});

for (const [name, breakIt] of [
  ['does not load', (s) => s.publish('second', { 'dj-miyabi.service': 'new unit\n', 'scripts/check-install.mjs': 'process.exit(1)' })],
  ['never signs in', (s) => { s.publish('second', { 'dj-miyabi.service': 'new unit\n' }); s.silence(); }],
]) {
  test(`goes back when the new version ${name}`, (t) => {
    const s = setup(t);
    breakIt(s);
    const result = s.run({ ...all, latest: '2026.02.02' });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /old version is running again/);
    assert.equal(s.version(), 'first');
    assert.equal(s.unit(), 'old unit');
    assert.equal(s.ytdlp(), '2026.01.01');
    assert.match(s.log().trim(), /systemctl start dj-miyabi$/);
  });
}

test('stops before touching anything when files were edited by hand', (t) => {
  const s = setup(t);
  writeFileSync(join(s.server, 'src/bot/commands/play.js'), 'edited');
  s.publish('second', { a: '1' });
  const result = s.run(all);
  assert.equal(result.status, 1);
  assert.match(result.output, /changed here by hand/);
  assert.equal(s.version(), 'first');
});
