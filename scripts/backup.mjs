// Saves the database and the uploaded songs in one compressed file, which scripts/restore.sh
// puts back. It is safe while the bot is running. docs/deployment.md has more.
//
//   node scripts/backup.mjs                   the daily backup
//   node scripts/backup.mjs --before-update   kept apart, so these never push out daily ones
//   node scripts/backup.mjs --before-restore  the same
import 'dotenv/config';
import Database from 'better-sqlite3';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';

const KEEP = { daily: 14, 'before-update': 5, 'before-restore': 5 };
const KEEP_WHEN_FULL = 3;
const SPARE_BYTES = 1024 ** 3; // left free on the disk, which other programs need too

const NOTE = `A backup of the DJ Miyabi music bot: its database and the uploaded songs.
Put it back on the server with: dj-miyabi-restore <this file>
The settings in .env and the cookie files are not in it.
`;

process.umask(0o077); // the database has dashboard sign-ins in it

const kind = Object.keys(KEEP).find((name) => process.argv.includes(`--${name}`)) ?? 'daily';
const dbPath = resolve(process.env.DB_PATH || './data/miyabi.db');
const uploadsDir = resolve(process.env.UPLOADS_DIR || './uploads');
const backupDir = resolve(process.env.BACKUP_DIR || './backups');

/** Local time, so that the names sort by age: 2026-12-31-043000 */
function stamp(now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  return `${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

const fileName = (name) => `dj-miyabi-${stamp()}${name === 'daily' ? '' : `-${name}`}.tar.gz`;

/** @returns {string | null} null for a file that is not ours */
function kindOf(file) {
  const match = /^dj-miyabi-\d{4}-\d\d-\d\d-\d{6}(?:-([a-z-]+))?\.tar\.gz$/.exec(file);
  return match && (match[1] ?? 'daily');
}

/** Backups of one kind, or all of them, oldest first. */
const listBackups = (name) =>
  readdirSync(backupDir)
    .filter((file) => kindOf(file) && (!name || kindOf(file) === name))
    .sort();

/** @returns {Promise<string[]>} the names of the uploaded songs the copy mentions */
async function copyDatabase(target) {
  const source = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    await source.backup(target);
  } finally {
    source.close();
  }

  const copy = new Database(target);
  try {
    copy.pragma('journal_mode = DELETE'); // one file, without -wal and -shm next to it
    const result = copy.pragma('integrity_check', { simple: true });
    if (result !== 'ok') throw new Error(`The copy is damaged: ${result}`);
    return copy
      .prepare('SELECT filepath FROM local_files')
      .all()
      .map(({ filepath }) => basename(filepath));
  } finally {
    copy.close();
  }
}

/** Remove the oldest backups when the disk is nearly full. */
function makeRoom(bytes) {
  const isFull = () => {
    const { bavail, bsize } = statfsSync(backupDir);
    return bavail * bsize < bytes + SPARE_BYTES;
  };
  const old = listBackups().slice(0, -KEEP_WHEN_FULL);
  while (isFull() && old.length) rmSync(join(backupDir, old.shift()));
  if (isFull()) throw new Error('There is not enough space on the disk');
}

const work = {};
try {
  mkdirSync(backupDir, { recursive: true });
  work.dir = mkdtempSync(join(backupDir, '.unfinished-'));
  const songs = (await copyDatabase(join(work.dir, 'miyabi.db'))).filter((name) =>
    existsSync(join(uploadsDir, name))
  );
  const sizes = songs.map((name) => statSync(join(uploadsDir, name)).size);
  makeRoom(sizes.reduce((sum, size) => sum + size, statSync(join(work.dir, 'miyabi.db')).size));

  writeFileSync(join(work.dir, 'how-to-restore.txt'), NOTE);
  symlinkSync(uploadsDir, join(work.dir, 'uploads')); // so that they are in `uploads/`
  const members = ['miyabi.db', 'how-to-restore.txt', ...songs.map((name) => `uploads/${name}`)];
  const archive = join(work.dir, 'backup.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', work.dir, '--null', '-T', '-'], {
    input: members.join('\0'),
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  execFileSync('tar', ['-tzf', archive], { stdio: ['ignore', 'ignore', 'inherit'] }); // reads it all

  const target = join(backupDir, fileName(kind));
  renameSync(archive, target);
  for (const file of listBackups(kind).slice(0, -KEEP[kind])) rmSync(join(backupDir, file));
  const megabytes = (statSync(target).size / 1024 ** 2).toFixed(1);
  console.log(
    `[Backup] Saved ${target} (${megabytes} MB, ${songs.length} uploaded ${songs.length === 1 ? 'song' : 'songs'})`
  );
} catch (err) {
  console.error('[Backup] Failed:', err.message);
  process.exitCode = 1;
} finally {
  if (work.dir) rmSync(work.dir, { recursive: true, force: true });
}
