import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const ytdlp = vi.hoisted(() => Object.assign(vi.fn(), { exec: vi.fn() }));
vi.mock('youtube-dl-exec', () => ({ default: ytdlp }));
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: vi.fn() }));

const { execute } = await import('../src/bot/commands/extract.js');

function makeInteraction(url) {
  return {
    options: { getString: (name) => (name === 'url' ? url : null) },
    user: { tag: 'tester' },
    guildId: 'guild',
    deferReply: vi.fn().mockResolvedValue(),
    editReply: vi.fn().mockResolvedValue(),
  };
}

beforeEach(() => {
  ytdlp.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

it.each(['--version', 'never gonna give you up', '--version https://youtu.be/dQw4w9WgXcQ'])(
  'asks for a link when given %j',
  async (text) => {
    const interaction = makeInteraction(text);
    await execute(interaction);
    expect(ytdlp).not.toHaveBeenCalled();
    expect(interaction.editReply).toHaveBeenCalledTimes(1);
    expect(interaction.editReply.mock.calls[0][0].content).toContain("doesn't look like a link");
  }
);

it('keeps yt-dlp error text out of the reply', async () => {
  ytdlp.mockRejectedValue(new Error('ERROR: internal detail 12345'));
  const interaction = makeInteraction('https://youtu.be/dQw4w9WgXcQ');
  await execute(interaction);
  expect(ytdlp).toHaveBeenCalled();
  const replies = JSON.stringify(interaction.editReply.mock.calls);
  expect(replies).toContain('Download failed');
  expect(replies).not.toContain('internal detail');
});
