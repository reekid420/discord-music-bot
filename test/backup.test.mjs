import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/backup.mjs', import.meta.url));

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'miyabi-backup-'));
  const db = new Database(join(dir, 'bot.db'));
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE local_files (filepath TEXT); CREATE TABLE notes (text TEXT)');
  mkdirSync(join(dir, 'uploads'));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const backups = join(dir, 'backups');
  return {
    db,
    dir,
    backups,
    databases: () => readdirSync(backups).filter((f) => f.endsWith('.db')).sort(),
    songs: () => readdirSync(join(backups, 'uploads')).sort(),
    addSong(name) {
      writeFileSync(join(dir, 'uploads', name), name);
      db.prepare('INSERT INTO local_files VALUES (?)').run(`/somewhere/else/${name}`);
    },
    run: (args = [], env = {}) =>
      spawnSync(process.execPath, [script, ...args], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, DB_PATH: 'bot.db', UPLOADS_DIR: 'uploads', BACKUP_DIR: 'backups', ...env },
      }),
  };
}

test('saves the newest data while the bot has the database open', (t) => {
  const s = setup(t);
  s.db.prepare('INSERT INTO notes VALUES (?)').run('only in the -wal file');
  s.addSong('a.mp3');

  const result = s.run();
  assert.equal(result.status, 0, result.stderr);

  const [file, ...others] = s.databases();
  assert.match(file, /^daily-\d{4}-\d\d-\d\d-\d{6}\.db$/);
  assert.deepEqual(others, []);
  assert.deepEqual(readdirSync(s.backups).sort(), [file, 'uploads']);
  assert.deepEqual(s.songs(), ['a.mp3']);

  const copy = new Database(join(s.backups, file), { readonly: true });
  assert.equal(copy.prepare('SELECT text FROM notes').get().text, 'only in the -wal file');
  copy.close();
});

test('keeps the 14 newest daily backups and leaves the others alone', (t) => {
  const s = setup(t);
  s.run(['--before-update']);
  const [beforeUpdate] = s.databases();
  const empty = new Database(':memory:');
  empty.exec('CREATE TABLE local_files (filepath TEXT)');
  for (let day = 10; day < 30; day++) {
    writeFileSync(join(s.backups, `daily-2020-01-${day}-043000.db`), empty.serialize());
  }
  empty.close();

  assert.equal(s.run().status, 0);
  const left = s.databases();
  assert.equal(left.filter((f) => f.startsWith('daily-')).length, 14);
  assert.ok(left.includes(beforeUpdate));
  assert.ok(left.includes('daily-2020-01-29-043000.db'));
  assert.ok(!left.includes('daily-2020-01-16-043000.db'));
});

test('keeps a deleted song for as long as a backup mentions it', (t) => {
  const s = setup(t);
  s.addSong('old.mp3');
  s.run();
  const [withSong] = s.databases();

  s.db.exec('DELETE FROM local_files');
  rmSync(join(s.dir, 'uploads', 'old.mp3'));
  s.run(['--before-update']);
  assert.deepEqual(s.songs(), ['old.mp3']);

  rmSync(join(s.backups, withSong));
  s.run(['--before-update']);
  assert.deepEqual(s.songs(), []);
});

test('fails, and makes no new database, when there is none', (t) => {
  const s = setup(t);
  const result = s.run([], { DB_PATH: 'missing.db' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Failed/);
  assert.deepEqual(s.databases(), []);
  assert.ok(!readdirSync(s.dir).includes('missing.db'));
});
