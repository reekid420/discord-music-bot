import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';

// A real child process that never finishes, in place of yt-dlp
const dir = mkdtempSync(join(tmpdir(), 'ytdlp-timeout-'));
const script = join(dir, 'yt-dlp');
writeFileSync(script, `#!/bin/sh\necho $$ > '${dir}/pid'\nexec sleep 60\n`, { mode: 0o755 });

vi.mock('youtube-dl-exec', async (importOriginal) => {
  const { create } = (await importOriginal()).default;
  return { default: create(process.env.TEST_YTDLP) };
});
process.env.TEST_YTDLP = script;

const { readFileSync } = await import('node:fs');
const { runYtdlp, spawnYtdlp } = await import('../src/bot/utils/ytdlp.js');

afterAll(() => {
  delete process.env.TEST_YTDLP;
  rmSync(dir, { recursive: true, force: true });
});

const expectEnded = () => {
  const pid = Number(readFileSync(join(dir, 'pid'), 'utf8'));
  expect(() => process.kill(pid, 0)).toThrow('ESRCH');
};

it('ends a yt-dlp run that takes too long', async () => {
  await expect(runYtdlp('ytsearch1:song', {}, { timeoutMs: 300 })).rejects.toThrow(
    'yt-dlp timed out after 0.3s'
  );
  expectEnded();
});

it('ends a yt-dlp stream that takes too long', async () => {
  await expect(spawnYtdlp('ytsearch1:song', {}, { timeoutMs: 300 })).rejects.toThrow();
  expectEnded();
});
