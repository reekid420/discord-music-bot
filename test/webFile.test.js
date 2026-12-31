import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allOf, checkFile } from '../src/bot/utils/mediaCheck.js';
import { openWebFile } from '../src/bot/utils/webFile.js';
import { makeMedia, startMediaServer } from './helpers/mediaServer.js';

const REFUSED = "That link isn't a real audio or video file.";
const dir = mkdtempSync(join(tmpdir(), 'miyabi-test-'));
/** @type {Awaited<ReturnType<typeof startMediaServer>>} */
let server;

function sample(name, ...args) {
  makeMedia(...args, join(dir, name));
  return readFileSync(join(dir, name));
}

const picture = ['-f', 'lavfi', '-i', 'color=red:size=64x64:duration=3'];
/** @type {Record<string, Buffer>} */
const samples = {};

beforeAll(async () => {
  server = await startMediaServer();
  samples.mp3 = sample('a.mp3', '-metadata', 'title=A tone', '-metadata', 'artist=Me');
  samples.plainMp3 = sample('plain.mp3', '-id3v2_version', '0', '-write_xing', '0');
  samples.aac = sample('a.aac');
  samples.m4a = sample('a.m4a');
  samples.fastM4a = sample('fast.m4a', '-movflags', '+faststart');
  samples.ogg = sample('a.ogg', '-c:a', 'libvorbis');
  samples.opus = sample('a.opus', '-c:a', 'libopus');
  samples.flac = sample('a.flac');
  samples.wav = sample('a.wav');
  samples.webm = sample('a.webm', '-c:a', 'libopus');
  samples.mkv = sample('a.mkv', ...picture);
  samples.mp4 = sample('a.mp4', ...picture);
  samples.silent = sample('silent.mp4', ...picture, '-map', '1:v');
  samples.png = sample('a.png', ...picture, '-map', '1:v', '-frames:v', '1');
  writeFileSync(join(dir, 'note.txt'), 'hello');
  samples.attached = sample(
    'attached.mkv',
    ...['-attach', join(dir, 'note.txt'), '-metadata:s:t', 'mimetype=text/plain']
  );
  samples.cover = sample(
    'cover.mp3',
    ...['-i', join(dir, 'a.png'), '-map', '0', '-map', '1', '-disposition:v', 'attached_pic']
  );
}, 30_000);

afterAll(async () => {
  await server.close();
  rmSync(dir, { recursive: true });
});

const savedByBot = () => readdirSync(tmpdir()).filter((name) => name.startsWith('miyabi-play-'));

async function openAs(path, file) {
  server.files.set(path.split('?')[0], file);
  server.files.set(path, file);
  const opened = await openWebFile(server.url(path));
  await opened.close();
  return opened;
}

describe('a link to a real file', () => {
  it.each([
    ['mp3', '/a.mp3', 'audio/mpeg'],
    ['plainMp3', '/a.mp3?token=1', 'audio/mpeg'],
    ['cover', '/a.mp3', 'audio/mpeg'],
    ['aac', '/a.aac', 'audio/aac'],
    ['m4a', '/a.m4a', 'audio/x-m4a'],
    ['fastM4a', '/a.m4a', 'audio/mp4'],
    ['ogg', '/a.ogg', 'application/ogg'],
    ['opus', '/a.opus', 'audio/ogg; codecs=opus'],
    ['flac', '/a.flac', 'audio/flac'],
    ['wav', '/a.wav', 'audio/x-wav'],
    ['webm', '/a.webm', 'audio/webm'],
    ['mkv', '/a.mkv', 'video/x-matroska'],
    ['mp4', '/a.MP4', 'video/mp4'],
    ['mp3', '/a.mp3', 'application/octet-stream'],
    ['mp3', '/a.mp3', undefined],
    ['mp3', '/listen', 'audio/mpeg'],
  ])('accepts %s at %s sent as %s', async (name, path, type) => {
    const { info } = await openAs(path, { type, body: samples[name] });
    expect(info.durationS).toBeGreaterThan(2.8);
    expect(info.durationS).toBeLessThan(3.4);
    expect(savedByBot()).toEqual([]);
  });

  it('reads the title and artist', async () => {
    const { info } = await openAs('/a.mp3', { type: 'audio/mpeg', body: samples.mp3 });
    expect(info).toMatchObject({ title: 'A tone', artist: 'Me' });
  });

  it('gives back every byte it looked at', async () => {
    const file = { type: 'audio/mpeg', body: samples.mp3 };
    server.files.set('/a.mp3', file);
    const opened = await openWebFile(server.url('/a.mp3'));
    const chunks = [];
    for await (const chunk of allOf(opened.started)) chunks.push(chunk);
    expect(Buffer.concat(chunks).equals(samples.mp3)).toBe(true);
  });

  it('follows five redirects and no more', async () => {
    server.files.set('/a.mp3', { type: 'audio/mpeg', body: samples.mp3 });
    for (let i = 0; i < 6; i++) {
      const location = i ? `/hop${i - 1}` : '/a.mp3';
      server.files.set(`/hop${i}`, { handle: (_, res) => res.writeHead(302, { location }).end() });
    }
    const opened = await openWebFile(server.url('/hop4'));
    await opened.close();
    await expect(openWebFile(server.url('/hop5'))).rejects.toThrow('redirects');
  });

  it('does not follow a redirect to a local file', async () => {
    const location = `file://${join(dir, 'a.mp3')}`;
    server.files.set('/out', { handle: (_, res) => res.writeHead(302, { location }).end() });
    await expect(openWebFile(server.url('/out'))).rejects.toThrow('file:');
  });
});

describe('a link to something else', () => {
  const page = Buffer.from(
    `<!doctype html><title>Secret page</title>${'<p>text</p>'.repeat(2000)}`
  );
  const playlist = Buffer.from(
    `#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXTINF:3,\nhttp://127.0.0.1/a.mp3\n#EXT-X-ENDLIST\n`
  );
  const program = Buffer.concat([Buffer.from('\x7fELF\x02\x01\x01'), Buffer.alloc(4000, 7)]);
  const zip = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(4000, 7)]);
  const labelled = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\0'), page]);

  it.each([
    ['a web page', '/', 'text/html', () => page],
    ['a web page named .mp3', '/a.mp3', 'audio/mpeg', () => page],
    ['a web page with an mp3 label', '/a.mp3', 'audio/mpeg', () => labelled],
    ['a zip named .mp3', '/a.mp3', 'audio/mpeg', () => zip],
    ['a program named .mp3', '/a.mp3', 'application/octet-stream', () => program],
    ['a playlist sent as audio', '/live', 'audio/mpeg', () => playlist],
    ['a playlist named .mp3', '/a.mp3', 'audio/mpeg', () => playlist],
    ['an mp3 named .mp4', '/a.mp4', 'video/mp4', () => samples.mp3],
    ['an mp3 named .exe', '/a.exe', 'audio/mpeg', () => samples.mp3],
    ['an mp3 sent as a web page', '/a.mp3', 'text/html', () => samples.mp3],
    ['an mp3 with no name and no type', '/a', 'application/octet-stream', () => samples.mp3],
    ['an image', '/a.png', 'image/png', () => samples.png],
    ['an image named .mp4', '/a.mp4', 'video/mp4', () => samples.png],
    ['a video without sound', '/a.mp4', 'video/mp4', () => samples.silent],
    ['a video with a file inside', '/a.mkv', 'video/x-matroska', () => samples.attached],
    ['a cut-off m4a', '/a.m4a', 'audio/mp4', () => samples.m4a.subarray(0, 9000)],
    ['an empty file', '/a.mp3', 'audio/mpeg', () => Buffer.alloc(0)],
  ])('refuses %s', async (_name, path, type, body) => {
    await expect(openAs(path, { type, body: body() })).rejects.toThrow(REFUSED);
    expect(savedByBot()).toEqual([]);
  });

  it('goes by the name the server gives, not only the address', async () => {
    const headers = { 'content-disposition': 'attachment; filename="setup.exe"' };
    const file = { type: 'audio/mpeg', headers, body: samples.mp3 };
    await expect(openAs('/get', file)).rejects.toThrow(REFUSED);
  });

  it('stops reading an endless file that hides behind a label', async () => {
    let sent = 0;
    const handle = (_req, res) => {
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      res.write(Buffer.from('ID3\x04\0\0\x7f\x7f\x7f\x7f', 'latin1')); // claims 256 MB of tags
      const more = () => {
        while (!res.destroyed && res.write(Buffer.alloc(65536))) sent += 65536;
      };
      res.on('drain', more);
      more();
    };
    server.files.set('/endless', { handle });
    await expect(openWebFile(server.url('/endless'))).rejects.toThrow(REFUSED);
    expect(sent).toBeLessThan(40 * 1024 * 1024);
  });

  it('refuses a page that is not there', async () => {
    await expect(openWebFile(server.url('/missing.mp3'))).rejects.toThrow(REFUSED);
  });
});

it('accepts radio, which never ends and can start inside a frame', async () => {
  let timer;
  const handle = (_req, res) => {
    res.writeHead(200, { 'content-type': 'audio/mpeg' });
    res.write(samples.plainMp3.subarray(50));
    timer = setInterval(() => res.write(samples.plainMp3.subarray(0, 4000)), 20);
  };
  server.files.set('/radio', { handle });
  const opened = await openWebFile(server.url('/radio'));
  clearInterval(timer);
  expect(opened).toMatchObject({ length: null, info: { durationS: 0 } });
  await opened.close();
});

it('checks a file on disk the same way', async () => {
  expect(await checkFile(join(dir, 'a.mp4'))).toMatchObject({ videoSize: 64 });
  writeFileSync(join(dir, 'page.mp4'), '<!doctype html><title>Secret page</title>');
  await expect(checkFile(join(dir, 'page.mp4'))).rejects.toThrow(REFUSED);
});
