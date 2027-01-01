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
const urlOf = (name) => `${target}/${name}?version=3`;

/** @returns {Promise<Map<string, number>>} sizes by file name */
async function listShare() {
  const { stdout } = await run('nfs-ls', [`${target}?version=3`], LIMITS);
  const files = stdout.matchAll(/^-\S+\s+\d+\s+\d+\s+\d+\s+(\d+) (.+)$/gm);
  return new Map([...files].map(([, size, name]) => [name, Number(size)]));
}

async function hashOf(stream) {
  const hash = createHash('sha256');
  await pipeline(stream, hash);
  return hash.digest('hex');
}

async function hashOnShare(name) {
  const program = spawn('nfs-cat', [urlOf(name)], { stdio: ['ignore', 'pipe', 'ignore'], ...LIMITS });
  const ended = new Promise((done, fail) => program.once('close', done).once('error', fail));
  const [hash, code] = await Promise.all([hashOf(program.stdout), ended]);
  if (code !== 0) throw new Error(`nfs-cat stopped with status ${code}`);
  return hash;
}

async function copyFile(name) {
  const file = join(backupDir, name);
  await run('nfs-cp', [file, urlOf(name)], LIMITS);
  const [here, there] = await Promise.all([hashOf(createReadStream(file)), hashOnShare(name)]);
  if (here !== there) throw new Error('the copy differs from the original');
}

/** Copy what the share does not have yet. One bad file does not stop the others. */
async function copyNew() {
  const names = existsSync(backupDir)
    ? readdirSync(backupDir).filter((name) => name.endsWith('.tar.gz'))
    : [];
  const onShare = await listShare();
  let copied = 0;
  for (const name of names) {
    try {
      if (!onShare.has(name)) {
        await copyFile(name);
        copied++;
      } else if (onShare.get(name) !== statSync(join(backupDir, name)).size) {
        throw new Error('the copy on the share is incomplete. Delete it there to get a new one');
      }
    } catch (err) {
      process.exitCode = 1;
      console.error(`[Backup] Could not copy ${name}: ${(err.stderr || err.message).trim()}`);
    }
  }
  console.log(`[Backup] Copied ${copied} ${copied === 1 ? 'backup' : 'backups'} to the share`);
}

if (!target) {
  console.log('[Backup] BACKUP_COPY_TO is not set, so there is no second copy');
} else {
  await copyNew().catch((err) => {
    process.exitCode = 1;
    console.error(`[Backup] Could not reach the share: ${(err.stderr || err.message).trim()}`);
  });
}
