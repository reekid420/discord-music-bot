import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ytdlp = vi.hoisted(() => Object.assign(vi.fn(), { exec: vi.fn() }));
vi.mock('youtube-dl-exec', () => ({ default: ytdlp }));
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: vi.fn() }));
vi.mock('discord-player', () => ({
  BaseExtractor: class {
    constructor(context) {
      this.context = context;
    }
    createResponse(playlist = null, tracks = []) {
      return { playlist, tracks };
    }
  },
  Playlist: class {
    constructor(_player, data) {
      Object.assign(this, data);
    }
  },
  Track: class {
    constructor(_player, data) {
      Object.assign(this, data);
    }
  },
  QueryType: {
    YOUTUBE: 'youtube',
    YOUTUBE_SEARCH: 'youtubeSearch',
    YOUTUBE_PLAYLIST: 'youtubePlaylist',
  },
}));

const { YoutubeDlpExtractor } = await import('../src/bot/player/YoutubeDlpExtractor.js');
const { TikTokExtractor } = await import('../src/bot/player/TikTokExtractor.js');
const { writeVerboseLog } = await import('../src/bot/utils/logger.js');

beforeEach(() => {
  ytdlp.mockReset();
  ytdlp.exec.mockReset();
  writeVerboseLog.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// Every call, so that yt-dlp never opens a page as an unknown website
afterEach(() => {
  for (const [, flags] of [...ytdlp.mock.calls, ...ytdlp.exec.mock.calls]) {
    expect(flags.useExtractors).toBe('default,-generic');
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('YoutubeDlpExtractor.handle', () => {
  const extractor = new YoutubeDlpExtractor({ player: {} });
  const entry = { id: 'dQw4w9WgXcQ', title: 'Song' };

  it.each([
    '--version ?list=abc',
    '--version?list=abc',
    'goodkid ?list=abc',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=abc and more',
  ])('searches for %j', async (query) => {
    ytdlp.mockResolvedValue({ entries: [entry] });
    const result = await extractor.handle(query, {});
    expect(ytdlp).toHaveBeenCalledTimes(1);
    expect(ytdlp.mock.calls[0][0]).toBe(`ytsearch5:${query}`);
    expect(result.playlist).toBeNull();
  });

  it.each([
    ['https://www.youtube.com/playlist?list=PL123', 'https://www.youtube.com/playlist?list=PL123'],
    [
      'youtube.com/watch?v=dQw4w9WgXcQ&list=PL123',
      'https://youtube.com/watch?v=dQw4w9WgXcQ&list=PL123',
    ],
    [
      'https://music.youtube.com/playlist?list=PL123',
      'https://music.youtube.com/playlist?list=PL123',
    ],
  ])('loads the playlist from %s', async (query, link) => {
    ytdlp.mockResolvedValue({ id: 'PL123', title: 'Mix', entries: [entry] });
    const result = await extractor.handle(query, {});
    expect(ytdlp.mock.calls[0]).toMatchObject([link, { yesPlaylist: true }, { timeout: 90_000 }]);
    expect(result.playlist.title).toBe('Mix');
    expect(result.tracks).toHaveLength(1);
  });

  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
  ])('loads the single video from %s', async (query) => {
    ytdlp.mockResolvedValue(entry);
    const result = await extractor.handle(query, {});
    expect(ytdlp.mock.calls[0]).toMatchObject([query, { noPlaylist: true }, { timeout: 30_000 }]);
    expect(result.tracks).toHaveLength(1);
  });
});

describe('TikTokExtractor', () => {
  const extractor = new TikTokExtractor({ player: {} });
  const VIDEO = 'https://www.tiktok.com/@user/video/1234567890123';

  it.each([
    VIDEO,
    ` ${VIDEO} `,
    'https://vm.tiktok.com/ZMabc123/',
    'https://vt.tiktok.com/ZSabc123/',
    'https://www.tiktok.com/t/ZTabc123/',
    'https://www.tiktok.com/music/original-sound-1234567890123',
    'https://www.tiktok.com/audio/original-sound-1234567890123',
  ])('accepts %j', async (query) => {
    expect(await extractor.validate(query)).toBe(true);
  });

  it.each([
    `--version ${VIDEO}`,
    `--version=${VIDEO}`,
    `look ${VIDEO}`,
    `https://example.com/${VIDEO}`,
    '--version https://vm.tiktok.com/ZMabc123/',
  ])('refuses %j', async (query) => {
    expect(await extractor.validate(query)).toBe(false);
  });

  it('logs a failed stream without an unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const failure = Object.assign(new Error('The command spawned as:\n\nyt-dlp'), {
        stderr: '[TikTok] Extracting URL\nERROR: Video not available\nmore detail',
      });
      const stdout = {};
      ytdlp.exec.mockReturnValue(
        Object.assign(Promise.reject(failure), { stdout, stderr: { on() {} }, on() {} })
      );
      expect(await extractor.stream({ url: VIDEO })).toBe(stdout);
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect(unhandled).not.toHaveBeenCalled();
    const line = 'yt-dlp failed: ERROR: Video not available';
    expect(writeVerboseLog).toHaveBeenCalledWith('TikTokExtractor:Stream', line);
    expect(console.error).toHaveBeenCalledWith(`[TikTokExtractor] ${line}`);
  });
});
