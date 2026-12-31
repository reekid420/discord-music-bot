import { beforeEach, describe, expect, it, vi } from 'vitest';

const ytdlp = vi.hoisted(() => Object.assign(vi.fn(), { exec: vi.fn() }));
vi.mock('youtube-dl-exec', () => ({ default: ytdlp }));

const { parseHttpUrl, runYtdlp, spawnYtdlp } = await import('../src/bot/utils/ytdlp.js');

const LINK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

const NOT_LINKS = [
  '--version',
  '-v',
  '--version https://youtu.be/dQw4w9WgXcQ',
  '--version=https://youtu.be/dQw4w9WgXcQ',
  '--version/youtu.be/dQw4w9WgXcQ',
  'file:///tmp/example.txt',
  'ftp://example.com/song.mp3',
  'never gonna give you up',
  'hello',
  '',
  '   ',
  'https://user:pass@example.com/song',
  'https://user@example.com/song',
  'https://example.com/a song',
  null,
  undefined,
];

beforeEach(() => {
  ytdlp.mockReset().mockResolvedValue({});
  ytdlp.exec.mockReset().mockReturnValue({});
});

describe('parseHttpUrl', () => {
  it('accepts http and https links', () => {
    expect(parseHttpUrl(LINK)).toBe(LINK);
    expect(parseHttpUrl('http://example.com/a')).toBe('http://example.com/a');
  });

  it('adds https:// when the scheme is missing', () => {
    expect(parseHttpUrl('www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(LINK);
    expect(parseHttpUrl('youtu.be/dQw4w9WgXcQ')).toBe('https://youtu.be/dQw4w9WgXcQ');
  });

  it('ignores surrounding spaces', () => {
    expect(parseHttpUrl(`  ${LINK}\n`)).toBe(LINK);
  });

  it.each(NOT_LINKS)('rejects %j', (text) => {
    expect(parseHttpUrl(text)).toBeNull();
  });
});

describe('runYtdlp and spawnYtdlp', () => {
  it.each(NOT_LINKS)('never start yt-dlp for %j', async (text) => {
    await expect(runYtdlp(text, {})).rejects.toThrow('Not a link yt-dlp may open');
    expect(() => spawnYtdlp(text, {})).toThrow('Not a link yt-dlp may open');
    expect(ytdlp).not.toHaveBeenCalled();
    expect(ytdlp.exec).not.toHaveBeenCalled();
  });

  it('pass on the normalized link and the flags', async () => {
    const flags = { dumpJson: true };
    await runYtdlp(' youtu.be/dQw4w9WgXcQ ', flags);
    spawnYtdlp(' youtu.be/dQw4w9WgXcQ ', flags);
    expect(ytdlp).toHaveBeenCalledWith('https://youtu.be/dQw4w9WgXcQ', flags);
    expect(ytdlp.exec).toHaveBeenCalledWith('https://youtu.be/dQw4w9WgXcQ', flags);
  });

  it('pass searches on unchanged', async () => {
    await runYtdlp('ytsearch5:goodkid', {});
    expect(ytdlp).toHaveBeenCalledWith('ytsearch5:goodkid', {});
  });
});
