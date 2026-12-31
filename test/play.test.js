import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../src/db/database.js', () => ({ getGuildSettings: () => ({}) }));

const { execute } = await import('../src/bot/commands/play.js');

let interaction, play;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  play = vi.fn();
  const queue = { channel: {}, tracks: { size: 0 } };
  const guild = { id: 'guild', members: { cache: new Map() } };
  interaction = {
    guild,
    guildId: 'guild',
    channel: {},
    user: { id: 'user', tag: 'user' },
    member: { voice: { channel: { id: 'voice' } }, guild },
    client: {
      user: { id: 'bot' },
      player: { queues: new Map(), nodes: { create: () => queue }, play },
    },
    options: { getString: () => 'https://youtu.be/a' },
    reply: vi.fn(),
    deferReply: vi.fn(),
    followUp: vi.fn().mockResolvedValue(),
  };
});
afterEach(() => vi.restoreAllMocks());

it('logs why a song failed without showing it to the user', async () => {
  const error = new Error('internal detail');
  play.mockRejectedValue(error);
  await execute(interaction);
  expect(console.error).toHaveBeenCalledWith('[Play]', error);
  expect(interaction.followUp).toHaveBeenCalledExactlyOnceWith({
    content: 'Something went wrong with that song. Please try again.',
  });
});
