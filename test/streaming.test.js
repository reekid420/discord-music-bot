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
