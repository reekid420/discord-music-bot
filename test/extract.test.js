import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeYtdlp } from './helpers/fakeYtdlp.js';
import { makeMedia } from './helpers/mediaServer.js';

const dir = mkdtempSync(join(tmpdir(), 'miyabi-test-'));
const temp = join(dir, 'temp');
mkdirSync(temp);
const fake = makeFakeYtdlp(dir);

vi.mock('youtube-dl-exec', async (importOriginal) => {
  const { default: real } = await importOriginal();
  return { default: { args: real.args, constants: { YOUTUBE_DL_PATH: fake.path } } };
});
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: vi.fn() }));
vi.mock('discord-player', () => ({ useQueue: () => ({ currentTrack }) }));

const { execute } = await import('../src/bot/commands/extract.js');
const { withDownload } = await import('../src/bot/utils/extractMedia.js');

const MB = 1024 * 1024;
const YOUTUBE = 'https://youtu.be/dQw4w9WgXcQ';
const TIKTOK = 'https://www.tiktok.com/@a/video/123';
const OTHER = 'https://example.com/youtube.com/a.mp4';

const mp3 = join(dir, 'a.mp3');
const m4a = join(dir, 'a.m4a');
const page = join(dir, 'page.mp4');
const picture = ['-f', 'lavfi', '-i', 'color=size=1920x1080:duration=1'];
const largeVideo = join(dir, 'large.mp4');
const silentVideo = join(dir, 'silent.mp4');
makeMedia(mp3);
makeMedia(m4a);
makeMedia(...picture, '-preset', 'ultrafast', largeVideo);
makeMedia('-f', 'lavfi', '-i', 'color=size=640x360:duration=1', '-map', '1:v', silentVideo);
writeFileSync(page, `<title>Secret page</title>${'text '.repeat(5000)}`);

let currentTrack;

function makeInteraction(url, { user = 'a', format = 'mp3', send = vi.fn() } = {}) {
  return {
    options: { getString: (name) => (name === 'url' ? url : format) },
    user: { id: user, tag: 'tester', createDM: async () => ({ send }) },
    guildId: 'guild',
    attachmentSizeLimit: 20 * MB,
    deferReply: vi.fn().mockResolvedValue(),
    editReply: vi.fn().mockResolvedValue(),
    send,
  };
}

async function run(...args) {
  const interaction = makeInteraction(...args);
  await execute(interaction);
  expect(interaction.editReply).toHaveBeenCalledTimes(1);
  const [reply] = interaction.editReply.mock.calls[0];
  return { reply: JSON.stringify(reply), send: interaction.send };
}

const flag = (args, name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const isRunning = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

beforeEach(() => {
  vi.stubEnv('TMPDIR', temp);
  vi.stubEnv('YOUTUBE_COOKIES_FILE', '/cookies/youtube');
  vi.stubEnv('TIKTOK_COOKIES_FILE', '/cookies/tiktok');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  currentTrack = null;
  fake.plan({ details: { title: 'A song', duration: 3 }, file: mp3, extension: 'mp3' });
});

afterEach(() => {
  expect(readdirSync(temp)).toEqual([]);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

afterAll(() => rmSync(dir, { recursive: true }));

it.each(['--version', 'never gonna give you up', '--version https://youtu.be/dQw4w9WgXcQ'])(
  'asks for a link when given %j',
  async (text) => {
    expect((await run(text)).reply).toContain("doesn't look like a link");
    expect(fake.calls()).toEqual([]);
  }
);

it('says so when an uploaded file is playing', async () => {
  currentTrack = { url: '/srv/uploads/a.mp3' };
  expect((await run(null)).reply).toContain('no link to download');
  expect(fake.calls()).toEqual([]);
});

it('sends the file and its title', async () => {
  const { reply, send } = await run(YOUTUBE);
  expect(reply).toContain('Sent to your DMs');
  const [message] = send.mock.calls[0];
  expect(message.content).toContain('**A song** — `MP3`');
  expect(message.files[0].name).toBe('A song.mp3');
});

it('names the file after what it really is', async () => {
  fake.plan({ details: { title: 'A song', duration: 3 }, file: m4a, extension: 'm4a' });
  const { reply, send } = await run(YOUTUBE, { format: 'aac' });
  expect(send.mock.calls[0][0].files[0].name).toBe('A song.m4a');
  expect(reply).toContain('"value":"Audio"');
});

it('sends video without sound', async () => {
  fake.plan({ details: { title: 'A film', duration: 1 }, file: silentVideo, extension: 'mp4' });
  expect((await run(OTHER, { format: 'mp4' })).reply).toContain('Sent to your DMs');
});

describe('yt-dlp options', () => {
  it.each([
    [YOUTUBE, '/cookies/youtube', 'node', 'default,-generic'],
    [TIKTOK, '/cookies/tiktok', undefined, 'default,-generic'],
    ['https://soundcloud.com/a/b', undefined, undefined, 'default,-generic'],
    [OTHER, undefined, undefined, undefined],
    ['https://notyoutube.com/watch', undefined, undefined, undefined],
  ])('keep the cookies of %s with their site', async (link, cookies, runtime, extractors) => {
    await run(link);
    const calls = fake.calls();
    expect(calls).toHaveLength(2);
    for (const args of calls) {
      expect(flag(args, '--cookies')).toBe(cookies);
      expect(flag(args, '--js-runtimes')).toBe(runtime);
      expect(flag(args, '--use-extractors')).toBe(extractors);
      expect(args).toEqual(expect.arrayContaining(['--ignore-config', '--no-playlist']));
      expect(args.slice(-2)).toEqual(['--', link]);
    }
    expect(flag(calls[1], '--max-filesize')).toBe(String(20 * MB));
  });

  it('ask for video up to 720p', async () => {
    await run(YOUTUBE, { format: 'mp4' });
    expect(fake.calls().map((args) => flag(args, '--format-sort'))).toEqual(['res:720', 'res:720']);
  });
});

describe('refuses before downloading', () => {
  it.each([
    ['a livestream', { is_live: true }, 'livestreams'],
    ['a planned livestream', { live_status: 'is_upcoming' }, 'livestreams'],
    ['something long', { duration: 901 }, 'longer than 15 minutes'],
    ['a large picture', { duration: 3, width: 1080, height: 1920 }, 'up to 720p'],
  ])('%s', async (_name, details, message) => {
    fake.plan({ details });
    const { reply, send } = await run(YOUTUBE, { format: 'mp4' });
    expect(reply).toContain(message);
    expect(fake.calls()).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('refuses after downloading', () => {
  it.each([
    ['a web page', { file: page, extension: 'mp4' }, "isn't a real audio or video file"],
    ['a large picture', { file: largeVideo, extension: 'mp4' }, 'up to 720p'],
    ['what yt-dlp found too large', { says: 'File is larger than max-filesize' }, '20 MB'],
    ['a missing file', {}, 'Download failed'],
  ])('%s', async (_name, plan, message) => {
    fake.plan({ details: { title: 'Secret page' }, ...plan });
    const { reply, send } = await run(OTHER, { format: 'mp4' });
    expect(reply).toContain(message);
    expect(reply).not.toContain('Secret');
    expect(send).not.toHaveBeenCalled();
  });

  it('a file over the upload limit', async () => {
    const use = vi.fn();
    const result = withDownload(YOUTUBE, { format: 'mp3', maxBytes: 1000 }, use);
    await expect(result).rejects.toThrow('too large');
    expect(use).not.toHaveBeenCalled();
  });
});

describe('failures', () => {
  it.each([{ lookupError: 'ERROR: internal detail' }, { partial: true, error: 'internal detail' }])(
    'keep yt-dlp error text out of the reply: %j',
    async (plan) => {
      fake.plan(plan);
      const { reply } = await run(YOUTUBE);
      expect(reply).toContain('Download failed');
      expect(reply).not.toContain('internal detail');
    }
  );

  it.each([
    [{ code: 50007 }, 'send you a DM'],
    [{ code: 40005 }, 'too large to send in a DM'],
    [{}, "couldn't send the file"],
  ])('to send, %j', async (details, message) => {
    const send = vi.fn().mockRejectedValue(Object.assign(new Error('internal detail'), details));
    const { reply } = await run(YOUTUBE, { send });
    expect(reply).toContain(message);
    expect(reply).not.toContain('internal detail');
  });
});

it('ends yt-dlp and what it started when the time is up', async () => {
  fake.plan({ partial: true, hang: true });
  const options = { format: 'mp3', maxBytes: MB, timeLimitMs: 1500 };
  await expect(withDownload(YOUTUBE, options, vi.fn())).rejects.toThrow('took too long');
  expect(fake.childPid()).toBeGreaterThan(0);
  await vi.waitFor(() => expect(isRunning(fake.childPid())).toBe(false));
});

it('allows one download per person and two in total', async () => {
  let finish;
  const sending = new Promise((resolve) => (finish = resolve));
  const send = vi.fn(() => sending);
  const first = run(YOUTUBE, { user: 'a', send });
  const second = run(YOUTUBE, { user: 'b', send });
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));

  expect((await run(YOUTUBE, { user: 'a' })).reply).toContain('already have a download');
  expect((await run(YOUTUBE, { user: 'c' })).reply).toContain('Two downloads are already running');
  finish();
  await Promise.all([first, second]);
  expect((await run(YOUTUBE, { user: 'c' })).reply).toContain('Sent to your DMs');
});
