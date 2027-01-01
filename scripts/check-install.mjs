// Loads the whole bot without signing in to Discord, and looks up one song.
// scripts/update.sh runs it before it starts a new version.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DASHBOARD_PASSWORD ||= 'only-for-this-check';
const src = new URL('../src/', import.meta.url);
const folder = mkdtempSync(join(tmpdir(), 'miyabi-check-'));

try {
  const { initDatabase } = await import(new URL('db/database.js', src));
  initDatabase(join(folder, 'check.db'));
  for (const part of ['bot/commands/', 'bot/events/', 'bot/player/']) {
    const files = readdirSync(new URL(part, src)).filter((file) => file.endsWith('.js'));
    for (const file of files) await import(new URL(part + file, src));
  }
  await import(new URL('web/server.js', src));

  const { runYtdlp } = await import(new URL('bot/utils/ytdlp.js', src));
  const found = await runYtdlp(
    'ytsearch1:never gonna give you up',
    { dumpSingleJson: true, flatPlaylist: true, noWarnings: true },
    { timeoutMs: 60_000 }
  );
  if (!found?.entries?.length) throw new Error('YouTube found nothing for a well-known song');
  console.log('The new version loads, and looking up a song works');
} catch (err) {
  console.error('The check failed:', err.message);
  process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true, force: true });
}
process.exit(); // the modules keep timers running
