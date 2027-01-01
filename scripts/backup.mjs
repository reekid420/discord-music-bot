// Saves a checked copy of the database and of the uploaded songs.
// It is safe while the bot is running. docs/deployment.md says how to put one back.
//
//   node scripts/backup.mjs                  the daily backup
//   node scripts/backup.mjs --before-update  kept apart, so updates never push out daily ones
import 'dotenv/config';
import Database from 'better-sqlite3';
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const KEEP = { daily: 14, 'before-update': 5 };

const kind = process.argv.includes('--before-update') ? 'before-update' : 'daily';
const dbPath = resolve(process.env.DB_PATH || './data/miyabi.db');
const uploadsDir = resolve(process.env.UPLOADS_DIR || './uploads');
const backupDir = resolve(process.env.BACKUP_DIR || './backups');
const songsDir = join(backupDir, 'uploads');

/** Local time, so that the names sort by age: 2026-12-31-043000 */
function stamp(now = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  return `${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

const backupsOf = (name) =>
  readdirSync(backupDir)
    .filter((file) => file.startsWith(`${name}-`) && file.endsWith('.db'))
    .sort();

async function copyDatabase() {
  const target = join(backupDir, `${kind}-${stamp()}.db`);
  const unfinished = `${target}.unfinished`;
  rmSync(unfinished, { force: true });

  const source = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    await source.backup(unfinished);
  } finally {
    source.close();
  }

  const copy = new Database(unfinished);
  try {
    copy.pragma('journal_mode = DELETE'); // one file, without -wal and -shm next to it
    const result = copy.pragma('integrity_check', { simple: true });
    if (result !== 'ok') throw new Error(`The copy is damaged: ${result}`);
  } finally {
    copy.close();
  }
  renameSync(unfinished, target);
  return target;
}

function copySongs() {
  if (!existsSync(uploadsDir)) return 0;
  mkdirSync(songsDir, { recursive: true });
  let copied = 0;
  for (const entry of readdirSync(uploadsDir, { withFileTypes: true })) {
    const target = join(songsDir, entry.name);
    if (!entry.isFile() || existsSync(target)) continue;
    copyFileSync(join(uploadsDir, entry.name), `${target}.unfinished`);
    renameSync(`${target}.unfinished`, target);
    copied++;
  }
  return copied;
}

/** Remove old backups, then the songs that none of the remaining ones mention. */
function removeOld() {
  for (const [name, keep] of Object.entries(KEEP)) {
    for (const file of backupsOf(name).slice(0, -keep)) rmSync(join(backupDir, file));
  }
  if (!existsSync(songsDir)) return;

  const wanted = new Set(existsSync(uploadsDir) ? readdirSync(uploadsDir) : []);
  for (const file of Object.keys(KEEP).flatMap(backupsOf)) {
    const db = new Database(join(backupDir, file), { readonly: true });
    try {
      for (const { filepath } of db.prepare('SELECT filepath FROM local_files').all()) {
        wanted.add(basename(filepath));
      }
    } finally {
      db.close();
    }
  }
  for (const song of readdirSync(songsDir)) {
    if (!wanted.has(song)) rmSync(join(songsDir, song));
  }
}

try {
  mkdirSync(backupDir, { recursive: true });
  const target = await copyDatabase();
  const songs = copySongs();
  removeOld();
  console.log(`[Backup] Saved ${target}, and ${songs} new uploaded ${songs === 1 ? 'song' : 'songs'}`);
} catch (err) {
  console.error('[Backup] Failed:', err.message);
  process.exitCode = 1;
}
