import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/copy-backups.mjs', import.meta.url));

// Stand-ins for the nfs-* programs. nfs://nas/share is the folder in $SHARE.
const toPath = 'path() { p=${1#nfs://nas/share}; echo "$SHARE${p%%\\?*}"; }';
const stubs = {
  'nfs-ls': `[ -d "$(path "$1")" ] || { echo "Failed to mount nfs share" >&2; exit 255; }
for f in "$(path "$1")"/*; do
  [ -d "$f" ] && t=d || t=-
  [ -e "$f" ] && printf '%srwxrwx---  1  3000  3000 %12s %s\\n' $t "$(stat -c %s "$f")" "\${f##*/}"
done; exit 0`,
  'nfs-cp': `[ -e "$(path "$2")" ] && { echo "NFS3ERR_EXIST" >&2; exit 10; }
if [ -n "$DAMAGE" ]; then echo damaged > "$(path "$2")"; else cat "$1" > "$(path "$2")"; fi`,
  'nfs-cat': 'cat "$(path "$1")"',
};

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'miyabi-copy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const share = join(dir, 'share');
  const backups = join(dir, 'backups');
  const bin = join(dir, 'bin');
  for (const folder of [join(share, 'uploads'), join(backups, 'uploads'), bin]) {
    mkdirSync(folder, { recursive: true });
  }
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${toPath}\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(backups, 'daily-1.db'), 'one');
  writeFileSync(join(backups, 'uploads', 'a.mp3'), 'song');

  return {
    share,
    backups,
    run(env = {}) {
      const result = spawnSync(process.execPath, [script], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          SHARE: share,
          BACKUP_DIR: 'backups',
          BACKUP_COPY_TO: 'nfs://nas/share/',
          ...env,
        },
      });
      return { status: result.status, output: result.stdout + result.stderr };
    },
  };
}

test('copies what is new, and only once', (t) => {
  const s = setup(t);
  writeFileSync(join(s.backups, 'daily-2.db.unfinished'), 'half');
  assert.match(s.run().output, /Copied 1 databases and 1 uploaded songs/);
  assert.equal(readFileSync(join(s.share, 'daily-1.db'), 'utf8'), 'one');
  assert.equal(readFileSync(join(s.share, 'uploads', 'a.mp3'), 'utf8'), 'song');
  assert.deepEqual(readdirSync(s.share).sort(), ['daily-1.db', 'uploads']);

  const again = s.run();
  assert.equal(again.status, 0);
  assert.match(again.output, /Copied 0 databases and 0 uploaded songs/);
});

test('leaves everything on the share alone, also backups that are gone here', (t) => {
  const s = setup(t);
  writeFileSync(join(s.share, 'holiday photos.zip'), 'mine');
  s.run();
  rmSync(join(s.backups, 'daily-1.db'));
  assert.equal(s.run().status, 0);
  assert.ok(existsSync(join(s.share, 'daily-1.db')));
  assert.equal(readFileSync(join(s.share, 'holiday photos.zip'), 'utf8'), 'mine');
});

test('reports an incomplete copy and still copies the rest', (t) => {
  const s = setup(t);
  writeFileSync(join(s.share, 'daily-1.db'), '');
  writeFileSync(join(s.backups, 'daily-2.db'), 'two');
  const result = s.run();
  assert.equal(result.status, 1);
  assert.match(result.output, /daily-1\.db: the copy on the share is incomplete/);
  assert.equal(readFileSync(join(s.share, 'daily-2.db'), 'utf8'), 'two');
});

test('notices a copy that differs from the original', (t) => {
  const result = setup(t).run({ DAMAGE: '1' });
  assert.equal(result.status, 1);
  assert.match(result.output, /differs from the original/);
});

test('fails when the share is away, and does nothing when none is set', (t) => {
  const s = setup(t);
  assert.equal(s.run({ BACKUP_COPY_TO: '' }).status, 0);
  rmSync(s.share, { recursive: true });
  const result = s.run();
  assert.equal(result.status, 1);
  assert.match(result.output, /Could not reach the share: Failed to mount/);
});
