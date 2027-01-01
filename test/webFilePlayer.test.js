import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'discord.js';
import { QueryType, createFFmpegStream } from 'discord-player';
import { makeMedia, startMediaServer } from './helpers/mediaServer.js';

vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: vi.fn() }));
vi.mock('../src/bot/utils/queuePersist.js', () => ({
  captureQueueSnapshot: vi.fn(),
  clearQueueSnapshot: vi.fn(),
  keepForReplay: vi.fn(),
}));
vi.mock('../src/db/database.js', () => ({ getGuildSettings: () => null }));

const { setupPlayer } = await import('../src/bot/player/setup.js');
const { refusalFor } = await import('../src/bot/player/WebFileExtractor.js');

// The real player and the real ffmpeg, without Discord.
const dir = mkdtempSync(join(tmpdir(), 'miyabi-test-'));
let player;
/** @type {Awaited<ReturnType<typeof startMediaServer>>} */
let server;
let mp3;
let m4a;

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  server = await startMediaServer();
  mp3 = makeMedia('-metadata', 'title=A tone', '-f', 'mp3', 'pipe:1');
  makeMedia(join(dir, 'a.m4a'));
  m4a = readFileSync(join(dir, 'a.m4a'));
  player = await setupPlayer(new Client({ intents: [] }));
}, 30_000);

afterAll(async () => {
  await server.close();
  rmSync(dir, { recursive: true });
  vi.restoreAllMocks();
});

beforeEach(() => {
  server.requests.length = 0;
  server.files.clear();
});

const find = async (query, searchEngine = QueryType.AUTO) =>
  (await player.search(query, { searchEngine })).tracks;

/** Seconds of sound that the player gets, through the same ffmpeg step that it uses itself. */
async function secondsPlayed(track, seek = 0) {
  const source = await track.extractor.stream(track);
  expect(source).not.toBeTypeOf('string');
  let bytes = 0;
  const sound = createFFmpegStream(source.stream ?? source, { fmt: 's16le', seek });
  sound.on('data', (chunk) => (bytes += chunk.length));
  await once(sound, 'end');
  return bytes / (48_000 * 2 * 2);
}

describe('a real file on a local server', () => {
  it.each([
    ['/a.mp3', 'audio/mpeg', () => mp3],
    ['/a.m4a', 'audio/mp4', () => m4a],
  ])('plays %s and can seek in it', async (path, type, body) => {
    server.files.set(path, { type, body: body() });
    const [track] = await find(server.url(path));
    expect(track.duration).toBe('0:03');
    expect(track.url).toBe(server.url(path));
    expect(await secondsPlayed(track)).toBeCloseTo(3, 0);
    expect(await secondsPlayed(track, 2)).toBeCloseTo(1, 0);
  });

  it('shows the title', async () => {
    server.files.set('/title.mp3', { type: 'audio/mpeg', body: mp3 });
    const [track] = await find(server.url('/title.mp3'));
    expect(track).toMatchObject({ title: 'A tone', author: '127.0.0.1' });
  });

  it('goes on where it stopped when the connection breaks', async () => {
    const long = makeMedia('-af', 'apad=pad_dur=57', '-f', 'mp3', 'pipe:1');
    const half = Math.floor(long.length / 2);
    const handle = (req, res) => {
      const from = Number(/bytes=(\d+)-/.exec(req.headers.range)?.[1] ?? 0);
      const range = `bytes ${from}-${long.length - 1}/${long.length}`;
      res.writeHead(from ? 206 : 200, {
        'content-type': 'audio/mpeg',
        'content-length': long.length - from,
        ...(from && { 'content-range': range }),
      });
      if (from) return res.end(long.subarray(from));
      res.write(long.subarray(0, half), () => setTimeout(() => res.destroy(), 500));
    };
    server.files.set('/broken.mp3', { handle });
    const [track] = await find(server.url('/broken.mp3'));
    expect(await secondsPlayed(track)).toBeCloseTo(60, 0);
    expect(server.requests.at(-1).range).toBe(`bytes=${half}-`);
  });

  it('stops loading when the player goes away', async () => {
    let connection;
    const handle = (_req, res) => {
      connection = res;
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      const more = () => {
        while (!res.destroyed && res.write(mp3));
      };
      res.on('drain', more);
      more();
    };
    server.files.set('/radio', { handle });
    const [track] = await find(server.url('/radio'));
    const sound = createFFmpegStream(await track.extractor.stream(track), {
      fmt: 's16le',
      seek: 0,
    });
    await once(sound, 'data');
    const closed = once(connection, 'close');
    sound.destroy();
    await closed;
  });
});

describe('a web page on a local server', () => {
  const page = Buffer.from(`<title>Secret page</title>${'text '.repeat(5000)}`);

  it.each([
    ['text/html', '/page1.mp3'],
    ['audio/mpeg', '/page2.mp3'],
  ])('is refused when sent as %s', async (type, path) => {
    server.files.set(path, { type, body: page });
    const result = await player.search(server.url(path), { searchEngine: QueryType.AUTO });
    expect(result.tracks).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('Secret');
    expect(refusalFor(server.url(path))).toBe("That link isn't a real audio or video file.");
  });

  it('is no longer called refused once it has become a song', async () => {
    server.files.set('/later.mp3', { type: 'audio/mpeg', body: page });
    await find(server.url('/later.mp3'));
    server.files.set('/later.mp3', { type: 'audio/mpeg', body: mp3 });
    expect(await find(server.url('/later.mp3'))).toHaveLength(1);
    expect(refusalFor(server.url('/later.mp3'))).toBeNull();
  });

  it('is refused when it replaces a song that was already found', async () => {
    server.files.set('/replaced.mp3', { type: 'audio/mpeg', body: mp3 });
    const [track] = await find(server.url('/replaced.mp3'));
    server.files.set('/replaced.mp3', { type: 'audio/mpeg', body: page });
    await expect(track.extractor.stream(track)).rejects.toThrow("isn't a real audio");
  });
});

it('does not call a link refused when its server cannot be reached', async () => {
  const link = 'http://127.0.0.1:1/a.mp3';
  expect(await find(link)).toEqual([]);
  expect(refusalFor(link)).toBeNull();
});

it.each(['mp3', 'wav'])('still plays an uploaded %s', async (format) => {
  const path = join(dir, `upload.${format}`);
  makeMedia('-metadata', 'title=A tone', path);
  const [track] = await find(path, QueryType.FILE);
  expect(track.title).toBe(format === 'mp3' ? 'A tone' : 'upload.wav');
  expect(await secondsPlayed(track)).toBeCloseTo(3, 0);
});
