import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDatabase } from '../src/db/database.js';

// The real scripts, tar and database, with stand-ins for systemd and the share.
const repo = fileURLToPath(new URL('..', import.meta.url));
const stubs = {
  id: 'echo 0',
  systemctl: `echo "systemctl $*" >> "$LOG"
case "$*" in *NRestarts*) echo 0;; *User*) echo root;; esac`,
  journalctl: '[ -f "$SILENT" ] || echo "[Ready] Logged in as Test"',
  pgrep: 'exit 1',
  sleep: 'exit 0',
  curl: 'exit 0',
  'nfs-ls': `[ -d "$SHARE" ] || exit 1
for f in "$SHARE"/*; do echo "-rwxrwx---  1  3000  3000 10 \${f##*/}"; done`,
  'nfs-cat': 'n=${1##*/}; cat "$SHARE/${n%%\\?*}"',
};

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'miyabi-restore-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [server, bin, share, log] = ['server', 'bin', 'share', 'log'].map((n) => join(dir, n));
  for (const folder of [server, bin, share]) mkdirSync(folder);
  cpSync(join(repo, 'scripts'), join(server, 'scripts'), { recursive: true });
  symlinkSync(join(repo, 'node_modules'), join(server, 'node_modules'));
  for (const folder of ['data', 'uploads', 'backups']) mkdirSync(join(server, folder));
  writeFileSync(
    join(server, '.env'),
    'DB_PATH=./data/bot.db\nUPLOADS_DIR=./uploads\nBACKUP_DIR=./backups\nBACKUP_COPY_TO=nfs://nas/share\n'
  );
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }

  const dbFile = join(server, 'data', 'bot.db');
  const withDb = (use) => {
    const db = new Database(dbFile);
    try {
      return use(db);
    } finally {
      db.close();
    }
  };
  initDatabase(dbFile).close();
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, LOG: log, SHARE: share, SILENT: join(dir, 'silent') };
  for (const name of ['DB_PATH', 'UPLOADS_DIR', 'BACKUP_DIR', 'BACKUP_COPY_TO']) delete env[name];

  const backups = () => readdirSync(join(server, 'backups')).sort();
  return {
    dir,
    server,
    share,
    backups,
    silence: () => writeFileSync(join(dir, 'silent'), ''),
    setPlaylist: (name) =>
      withDb((db) => {
        db.exec('DELETE FROM playlists');
        db.prepare("INSERT INTO playlists (owner_id, name) VALUES ('1', ?)").run(name);
      }),
    playlist: () => withDb((db) => db.prepare('SELECT name FROM playlists').get()?.name),
    addSong: (name) =>
      withDb((db) => {
        writeFileSync(join(server, 'uploads', name), name);
        db.prepare('INSERT INTO local_files (filename, filepath) VALUES (?, ?)').run(name, `/old/place/${name}`);
      }),
    songPath: () => withDb((db) => db.prepare('SELECT filepath FROM local_files').get()?.filepath),
    log: () => (existsSync(log) ? readFileSync(log, 'utf8') : ''),
    backUp() {
      execFileSync(process.execPath, ['scripts/backup.mjs'], { cwd: server, env, stdio: 'ignore' });
      return join(server, 'backups', backups()[0]);
    },
    run(answers = '', ...args) {
      const result = spawnSync('bash', [join(server, 'scripts/restore.sh'), ...args], {
        cwd: dir,
        encoding: 'utf8',
        input: answers,
        env,
      });
      return { status: result.status, output: result.stdout + result.stderr };
    },
  };
}

test('git keeps the script executable', () => {
  const listed = execFileSync('git', ['ls-files', '-s', 'scripts/restore.sh'], { cwd: repo, encoding: 'utf8' });
  assert.match(listed, /^100755 /);
});

test('puts back the database and a deleted song, and saves the present data first', (t) => {
  const s = setup(t);
  s.setPlaylist('old');
  s.addSong('a.mp3');
  const file = s.backUp();
  s.setPlaylist('new');
  rmSync(join(s.server, 'uploads', 'a.mp3'));
  renameSync(file, join(s.dir, 'from my laptop.tar.gz')); // any name and any folder

  const result = s.run('y\n', 'from my laptop.tar.gz');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Playlists: 1, with 0 songs\n {2}Uploaded songs: 1/);
  assert.equal(s.playlist(), 'old');
  assert.equal(readFileSync(join(s.server, 'uploads', 'a.mp3'), 'utf8'), 'a.mp3');
  assert.equal(s.songPath(), join(s.server, 'uploads', 'a.mp3'));

  const [before] = s.backups();
  assert.match(before, /-before-restore\.tar\.gz$/);
  assert.equal(s.run('y\n', join(s.server, 'backups', before)).status, 0);
  assert.equal(s.playlist(), 'new', 'the restore can be undone');
});

test('without a file it lists the backups, also those only on the share', (t) => {
  const s = setup(t);
  s.setPlaylist('old');
  renameSync(s.backUp(), join(s.share, 'dj-miyabi-2020-01-01-043000.tar.gz'));
  writeFileSync(join(s.share, 'private.tar.gz'), 'something else');
  s.setPlaylist('new');
  s.backUp();

  const result = s.run('2\ny\n');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /2\) dj-miyabi-2020-01-01-043000\.tar\.gz {2}\(on the share\)/);
  assert.doesNotMatch(result.output, /private/);
  assert.equal(s.playlist(), 'old');
});

test('changes nothing without a clear yes', (t) => {
  const s = setup(t);
  s.setPlaylist('old');
  const file = s.backUp();
  s.setPlaylist('new');
  for (const [answers, ...args] of [['', file], ['n\n', file], ['\n'], ['9\n'], ['1\nn\n']]) {
    s.run(answers, ...args);
    assert.equal(s.playlist(), 'new');
  }
  assert.doesNotMatch(s.log(), /stop/);
  rmSync(s.share, { recursive: true });
  assert.match(s.run('\n').output, /share .* cannot be reached/);
});

test('refuses damaged files and files with other contents', (t) => {
  const s = setup(t);
  const file = s.backUp();
  const bad = join(s.dir, 'bad.tar.gz');
  const refuse = (pattern) => {
    const result = s.run('y\n', bad);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, pattern);
  };

  writeFileSync(bad, readFileSync(file).subarray(0, 300));
  refuse(/damaged/);

  const make = (...names) => execFileSync('tar', ['-czPf', bad, '-C', s.dir, ...names], { stdio: 'ignore' });
  writeFileSync(join(s.dir, 'miyabi.db'), 'this is not a database');
  make('server/.env');
  refuse(/not a DJ Miyabi backup/);
  make('miyabi.db', 'server/../server/.env');
  refuse(/other things/);
  make('miyabi.db');
  refuse(/cannot be used/);
  rmSync(join(s.dir, 'miyabi.db'));
  symlinkSync('/etc/passwd', join(s.dir, 'miyabi.db'));
  make('miyabi.db');
  refuse(/other things/);
  assert.doesNotMatch(s.log(), /stop/);
});

test('returns to the present data when the bot does not start with the backup', (t) => {
  const s = setup(t);
  s.setPlaylist('old');
  const file = s.backUp();
  s.setPlaylist('new');
  s.silence();
  const result = s.run('y\n', file);
  assert.equal(result.status, 1);
  assert.match(result.output, /old data again/);
  assert.equal(s.playlist(), 'new');
  assert.match(s.log().trim(), /systemctl start dj-miyabi$/);
});
