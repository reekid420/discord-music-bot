// Copies new backups to an NFS share, so they survive a broken disk in this server.
// It needs no mount, which a container without extra rights could not make, but it does need
// the nfs-* programs (libnfs-utils on Debian). It never changes or deletes anything there.
//
//   node scripts/copy-backups.mjs
import 'dotenv/config';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

const LIMITS = { timeout: 10 * 60_000, killSignal: 'SIGKILL' };
const run = promisify(execFile);

const backupDir = resolve(process.env.BACKUP_DIR || './backups');
const target = (process.env.BACKUP_COPY_TO || '').replace(/\/+$/, '');

// Version 4 of these programs also sets the file mode, which a share with ACLs can refuse
const urlOf = (path) => `${target}/${path}?version=3`;

/** @returns {Promise<Map<string, number>>} sizes by file name */
async function listShare(folder) {
  const url = folder ? urlOf(folder) : `${target}?version=3`;
  const { stdout } = await run('nfs-ls', [url], LIMITS);
  const files = stdout.matchAll(/^-\S+\s+\d+\s+\d+\s+\d+\s+(\d+) (.+)$/gm);
  return new Map([...files].map(([, size, name]) => [name, Number(size)]));
}

async function hashOf(stream) {
  const hash = createHash('sha256');
  await pipeline(stream, hash);
  return hash.digest('hex');
}

async function hashOnShare(path) {
  const program = spawn('nfs-cat', [urlOf(path)], { stdio: ['ignore', 'pipe', 'ignore'], ...LIMITS });
  const ended = new Promise((done, fail) => program.once('close', done).once('error', fail));
  const [hash, code] = await Promise.all([hashOf(program.stdout), ended]);
  if (code !== 0) throw new Error(`nfs-cat stopped with status ${code}`);
  return hash;
}

async function copyFile(path) {
  const file = join(backupDir, path);
  await run('nfs-cp', [file, urlOf(path)], LIMITS);
  const [here, there] = await Promise.all([hashOf(createReadStream(file)), hashOnShare(path)]);
  if (here !== there) throw new Error('the copy differs from the original');
}

/** Copy what the share does not have yet. One bad file does not stop the others. */
async function copyFolder(folder, wanted) {
  const dir = join(backupDir, folder);
  const names = existsSync(dir) ? readdirSync(dir).filter(wanted) : [];
  const onShare = names.length ? await listShare(folder) : new Map();
  const result = { copied: 0, failed: 0 };

  for (const name of names) {
    const path = join(folder, name);
    try {
      if (!onShare.has(name)) {
        await copyFile(path);
        result.copied++;
      } else if (onShare.get(name) !== statSync(join(dir, name)).size) {
        throw new Error('the copy on the share is incomplete. Delete it there to get a new one');
      }
    } catch (err) {
      result.failed++;
      console.error(`[Backup] Could not copy ${path}: ${(err.stderr || err.message).trim()}`);
    }
  }
  return result;
}

if (!target) {
  console.log('[Backup] BACKUP_COPY_TO is not set, so there is no second copy');
} else {
  try {
    const databases = await copyFolder('', (name) => name.endsWith('.db'));
    const songs = await copyFolder('uploads', (name) => !name.endsWith('.unfinished'));
    console.log(
      `[Backup] Copied ${databases.copied} databases and ${songs.copied} uploaded songs to the share`
    );
    if (databases.failed + songs.failed > 0) process.exitCode = 1;
  } catch (err) {
    console.error(`[Backup] Could not reach the share: ${(err.stderr || err.message).trim()}`);
    process.exitCode = 1;
  }
}
