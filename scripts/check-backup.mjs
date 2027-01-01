// Checks a database from a backup and says what is in it. scripts/restore.sh runs it on a
// copy, before the bot gets that copy. It also points the uploaded songs at this server's
// folder, which can be another one than where the backup was made.
//
//   node scripts/check-backup.mjs <database> <uploads folder>
import Database from 'better-sqlite3';
import { basename, join, resolve } from 'node:path';

const [file, uploads] = process.argv.slice(2);

try {
  const db = new Database(file, { fileMustExist: true });
  const result = db.pragma('integrity_check', { simple: true });
  if (result !== 'ok') throw new Error(result);

  const songs = db.prepare('SELECT id, filepath FROM local_files').all();
  const move = db.prepare('UPDATE local_files SET filepath = ? WHERE id = ?');
  db.transaction(() => {
    for (const { id, filepath } of songs) move.run(join(resolve(uploads), basename(filepath)), id);
  })();

  const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  const inPlaylists = count('playlist_tracks');
  console.log(
    `  Playlists: ${count('playlists')}, with ${inPlaylists} songs\n` +
      `  Uploaded songs: ${songs.length}\n` +
      `  Servers with settings: ${count('guild_settings')}`
  );
  db.close();
} catch (err) {
  console.error(`The database in this backup cannot be used: ${err.message}`);
  process.exitCode = 1;
}
