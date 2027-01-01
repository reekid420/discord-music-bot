import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { refusedLink } from './helpers/refusedLink.js';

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
    options: { getString: () => 'https://youtu.be/a', getBoolean: () => null },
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

it('says so when the link was refused as a file', async () => {
  const link = await refusedLink();
  interaction.options.getString = () => link;
  play.mockRejectedValue(new Error('internal detail'));
  await execute(interaction);
  expect(interaction.followUp).toHaveBeenCalledExactlyOnceWith({
    content: "That link isn't a real audio or video file.",
  });
});

it.each([
  ['refuses a link to an encrypted SoundCloud song', 'ctr-encrypted-hls', true],
  ['plays a link to another SoundCloud song', 'hls', false],
])('%s', async (_name, protocol, refused) => {
  const media = { transcodings: [{ format: { protocol } }] };
  const track = { title: 'Song', url: 'https://soundcloud.com/a/b', source: 'soundcloud' };
  const found = { playlist: null, tracks: [{ ...track, metadata: { media } }] };
  play.mockImplementation(async (_vc, _query, { afterSearch }) => {
    const searchResult = await afterSearch(found);
    return { track: searchResult.tracks[0], searchResult, queue: {} };
  });
  await execute(interaction);
  const [[reply]] = interaction.followUp.mock.calls;
  expect(reply.content).toBe(
    refused ? 'SoundCloud only lets this song play on its own website and app.' : undefined
  );
  expect(Boolean(reply.embeds)).toBe(!refused);
});
