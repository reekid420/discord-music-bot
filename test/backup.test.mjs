import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/backup.mjs', import.meta.url));

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'miyabi-backup-'));
  const db = new Database(join(dir, 'bot.db'));
  db.pragma('journal_mode = WAL');
  db.exec('CREATE TABLE local_files (filepath TEXT); CREATE TABLE notes (text TEXT)');
  mkdirSync(join(dir, 'music'));
  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const backups = join(dir, 'backups');
  return {
    db,
    dir,
    backups,
    files: () => readdirSync(backups).sort(),
    addSong(name) {
      writeFileSync(join(dir, 'music', name), name);
      db.prepare('INSERT INTO local_files VALUES (?)').run(`/somewhere/else/${name}`);
    },
    run: (args = [], env = {}) =>
      spawnSync(process.execPath, [script, ...args], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, DB_PATH: 'bot.db', UPLOADS_DIR: 'music', BACKUP_DIR: 'backups', ...env },
      }),
  };
}

test('saves the newest data and the songs in one file, while the database is in use', (t) => {
  const s = setup(t);
  s.db.prepare('INSERT INTO notes VALUES (?)').run('only in the -wal file');
  s.addSong('a.mp3');
  writeFileSync(join(s.dir, 'music', 'unfinished-upload.mp3'), 'half'); // not in the database

  const result = s.run();
  assert.equal(result.status, 0, result.stderr);
  const [file, ...others] = s.files();
  assert.match(file, /^dj-miyabi-\d{4}-\d\d-\d\d-\d{6}\.tar\.gz$/);
  assert.deepEqual(others, []);

  const out = join(s.dir, 'out');
  mkdirSync(out);
  execFileSync('tar', ['-xzf', join(s.backups, file), '-C', out]);
  assert.deepEqual(readdirSync(out).sort(), ['how-to-restore.txt', 'miyabi.db', 'uploads']);
  assert.deepEqual(readdirSync(join(out, 'uploads')), ['a.mp3']);
  assert.equal(readFileSync(join(out, 'uploads', 'a.mp3'), 'utf8'), 'a.mp3');

  const copy = new Database(join(out, 'miyabi.db'), { readonly: true });
  assert.equal(copy.prepare('SELECT text FROM notes').get().text, 'only in the -wal file');
  copy.close();
});

test('keeps the 14 newest daily backups and leaves the others alone', (t) => {
  const s = setup(t);
  s.run(['--before-update']);
  const [beforeUpdate] = s.files();
  assert.match(beforeUpdate, /-before-update\.tar\.gz$/);
  for (let day = 10; day < 30; day++) {
    writeFileSync(join(s.backups, `dj-miyabi-2020-01-${day}-043000.tar.gz`), '');
  }
  writeFileSync(join(s.backups, 'holiday.tar.gz'), 'not ours');

  assert.equal(s.run().status, 0);
  const left = s.files();
  assert.equal(left.filter((file) => /-\d{6}\.tar\.gz$/.test(file)).length, 14);
  assert.ok(left.includes(beforeUpdate));
  assert.ok(left.includes('holiday.tar.gz'));
  assert.ok(left.includes('dj-miyabi-2020-01-29-043000.tar.gz'));
  assert.ok(!left.includes('dj-miyabi-2020-01-16-043000.tar.gz'));
});

test('still saves the rest when an uploaded song is missing', (t) => {
  const s = setup(t);
  s.addSong('gone.mp3');
  rmSync(join(s.dir, 'music', 'gone.mp3'));
  const result = s.run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0 uploaded songs/);
});

test('fails and leaves nothing behind when there is no database', (t) => {
  const s = setup(t);
  const result = s.run([], { DB_PATH: 'missing.db' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Failed/);
  assert.deepEqual(s.files(), []);
  assert.ok(!readdirSync(s.dir).includes('missing.db'));
});
