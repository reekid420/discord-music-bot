import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ytdlp = vi.hoisted(() => Object.assign(vi.fn(), { exec: vi.fn() }));
vi.mock('youtube-dl-exec', () => ({ default: ytdlp }));
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: vi.fn() }));

const { YoutubeDlpExtractor } = await import('../src/bot/player/YoutubeDlpExtractor.js');
const { TikTokExtractor } = await import('../src/bot/player/TikTokExtractor.js');

const track = { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' };

describe('YouTube stream address', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000_000_000 });
    ytdlp.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  async function openAfter(availableIn) {
    ytdlp.mockResolvedValue({
      url: 'https://media.example/audio',
      available_at: availableIn === undefined ? undefined : Date.now() / 1000 + availableIn,
    });
    const opened = vi.fn();
    const pending = new YoutubeDlpExtractor({ player: {} }).stream(track).then(opened);
    await vi.advanceTimersByTimeAsync(0);
    return { opened, pending };
  }

  it('is held back until YouTube accepts it', async () => {
    const { opened } = await openAfter(6);
    await vi.advanceTimersByTimeAsync(6000);
    expect(opened).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(opened).toHaveBeenCalledWith('https://media.example/audio');
  });

  it('is never held back for more than 15 seconds', async () => {
    const { opened } = await openAfter(3600);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(opened).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(opened).toHaveBeenCalled();
  });

  it.each([undefined, -5])('is used at once when available_at is %s', async (availableIn) => {
    const { opened } = await openAfter(availableIn);
    expect(opened).toHaveBeenCalled();
  });
});

describe('TikTok stream', () => {
  function startStream() {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
      catch: vi.fn(),
    });
    ytdlp.exec.mockReturnValue(child);
    return { child, extractor: new TikTokExtractor({ player: {} }) };
  }

  it('ends yt-dlp when ffmpeg closes', async () => {
    const { child, extractor } = startStream();
    const stream = await extractor.stream({ url: 'https://www.tiktok.com/@a/video/123' });
    const ffmpeg = new PassThrough();
    stream.pipe(ffmpeg);
    expect(child.kill).not.toHaveBeenCalled();
    ffmpeg.destroy();
    await new Promise((resolve) => setImmediate(resolve));
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
  });
});

describe('YouTube HLS address', () => {
  const NORMAL = 'https://media.example/audio?expire=4000000000';
  const url = 'https://www.youtube.com/watch?v=hls';
  let extractor;

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    ytdlp.mockReset();
    extractor = new YoutubeDlpExtractor({ player: {} });
  });
  afterEach(() => vi.useRealTimers());

  const hls = (id, language, extra) => ({
    format_id: id,
    language,
    vcodec: 'none',
    url: `https://hls.example/${id}/expire/4000000000/index.m3u8`,
    ...extra,
  });

  function lookup({ wait = 6, formats = [hls('233'), hls('234')], language } = {}) {
    const available_at = Date.now() / 1000 + wait;
    ytdlp.mockResolvedValue({ url: NORMAL, available_at, formats, language });
  }

  /** The address and how long it was held back. */
  async function open() {
    const start = Date.now();
    const opened = extractor.stream({ url }).then((address) => [address, Date.now() - start]);
    await vi.advanceTimersByTimeAsync(20_000);
    return opened;
  }

  it('is used at once when the normal one is not ready', async () => {
    lookup();
    expect(await open()).toEqual([hls('234').url, 0]);
  });

  it.each([
    ['ready', -5, 0],
    ['almost ready', 0.75, 1250],
  ])('is not used when the normal one is %s', async (_name, wait, held) => {
    lookup({ wait });
    expect(await open()).toEqual([NORMAL, held]);
  });

  it('is left for the normal one once that is ready, without a new lookup', async () => {
    lookup();
    await extractor.loadAddress(url);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await open()).toEqual([NORMAL, 500]);
    expect(ytdlp).toHaveBeenCalledOnce();
  });

  it('gives way to the normal one, with its wait, after it failed', async () => {
    lookup({ wait: 30 });
    expect((await open())[0]).toBe(hls('234').url);
    extractor.forgetAddress(url);
    expect(await open()).toEqual([NORMAL, 10_500]); // 20 of 30 seconds have passed
    expect(ytdlp).toHaveBeenCalledOnce();
    extractor.forgetAddress(url);
    await open();
    expect(ytdlp).toHaveBeenCalledTimes(2);
  });

  it('tells which kind of address was used, and when the normal one is ready', async () => {
    expect(extractor.addressKind(url)).toBeNull();
    lookup({ wait: 30 });
    await open(); // takes 20 seconds
    expect(extractor.addressKind(url)).toBe('HLS');

    const ready = vi.fn();
    extractor.waitForNormalAddress(url).then(ready);
    await vi.advanceTimersByTimeAsync(10_499);
    expect(ready).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ready).toHaveBeenCalledOnce();
    expect(extractor.addressKind(url)).toBe('HLS');

    extractor.forgetAddress(url);
    await open();
    expect(extractor.addressKind(url)).toBe('normal');
  });

  it.each([
    ['the original language', 'en', '234-1'],
    ['no guess when the language is unknown', undefined, null],
    ['no dub when the original is missing', 'fr', null],
  ])('uses %s of a dubbed video', async (_name, language, expected) => {
    const formats = [hls('234-0', 'de'), hls('233-1', 'en'), hls('234-1', 'en')];
    lookup({ language, formats });
    expect((await open())[0]).toBe(expected ? hls(expected).url : NORMAL);
  });

  it('is not used when the only one is in another language', async () => {
    lookup({ language: 'en', formats: [hls('234', 'de')] });
    expect((await open())[0]).toBe(NORMAL);
  });

  it.each([
    ['protected', hls('234', null, { has_drm: true })],
    ['with a picture', hls('234', null, { vcodec: 'avc1' })],
    ['of another kind', hls('2340')],
  ])('is not used when it is %s', async (_name, format) => {
    lookup({ formats: [format] });
    expect((await open())[0]).toBe(NORMAL);
  });
});
