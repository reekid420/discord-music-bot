import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  getGuildSettings: () => ({}),
  getQueueSnapshot: () => ({ current: { url: 'https://youtu.be/a' }, tracks: [] }),
  resolvePlaylistByName: () => ({ id: 1 }),
  getPlaylistTracks: () => [{ title: 'Song', url: 'https://youtu.be/a' }],
}));
vi.mock('../src/db/database.js', async (importOriginal) => ({
  ...(await importOriginal()),
  ...db,
}));

const { getVoiceConnection, joinVoiceChannel } = await import('discord-player');
const { claimVoiceChannel } = await import('../src/bot/utils/voiceClaim.js');

const person = { user: { bot: false } };
const bot = { user: { bot: true } };
const voiceChannel = (id, ...members) => ({
  id,
  joinable: true,
  members: { filter: (test) => ({ size: members.filter(test).length }) },
});

let sent, mine, queues;

/** A server whose bot is in `current`, with a queue on a real voice connection. */
function setup(current, { playing = false, queued = 0, withQueue = true } = {}) {
  const guild = {
    id: 'guild',
    members: { cache: new Map([['bot', { voice: { channel: current } }]]) },
  };
  if (current && withQueue) {
    const connection = joinVoiceChannel({
      guildId: 'guild',
      channelId: current.id,
      adapterCreator: () => ({ sendPayload: (p) => sent.push(p) > 0, destroy() {} }),
    });
    sent.length = 0;
    queues.set('guild', {
      connection,
      channel: current,
      currentTrack: playing ? {} : null,
      tracks: { size: queued },
      setMetadata: vi.fn(),
    });
  }
  return {
    guild,
    guildId: 'guild',
    channel: { id: 'text' },
    user: { id: 'user' },
    member: { voice: { channel: mine }, permissions: { has: () => true }, guild },
    client: { user: { id: 'bot' }, player: { queues, play: vi.fn() } },
    options: { getString: () => 'text', getSubcommand: () => 'play' },
    reply: vi.fn(),
    deferReply: vi.fn(),
  };
}

beforeEach(() => {
  sent = [];
  queues = new Map();
  mine = voiceChannel('mine', person);
});
afterEach(() => getVoiceConnection('guild')?.destroy());

const REFUSAL = "I'm playing in <#theirs>. Join that channel to add songs.";

describe('claimVoiceChannel', () => {
  it('allows the same channel, and a bot that is not connected', () => {
    mine = voiceChannel('mine', person, bot);
    expect(claimVoiceChannel(setup(mine, { playing: true }), mine)).toBeNull();
    queues.clear();
    expect(claimVoiceChannel(setup(null), mine)).toBeNull();
    expect(sent).toEqual([]);
  });

  it.each([
    ['people are listening', [bot, person], { playing: true }],
    ['people are there without music', [bot, person], {}],
    ['a song is loaded in an empty channel', [bot], { playing: true }],
    ['songs are queued in an empty channel', [bot], { queued: 2 }],
  ])('refuses another channel when %s', (_name, members, state) => {
    expect(claimVoiceChannel(setup(voiceChannel('theirs', ...members), state), mine)).toBe(REFUSAL);
    expect(sent).toEqual([]);
  });

  it('moves an idle bot that is alone, without leaving first', () => {
    const interaction = setup(voiceChannel('theirs', bot));
    const queue = queues.get('guild');
    expect(claimVoiceChannel(interaction, mine)).toBeNull();
    expect(sent.map((p) => p.d.channel_id)).toEqual(['mine']);
    expect(getVoiceConnection('guild')).toBe(queue.connection);
    expect(queue.channel).toBe(mine);
    expect(queue.setMetadata).toHaveBeenCalledWith({
      channel: interaction.channel,
      guild: interaction.guild,
    });
  });

  it('lets a new connection move a bot without a queue', () => {
    const interaction = setup(voiceChannel('theirs', bot), { withQueue: false });
    expect(claimVoiceChannel(interaction, mine)).toBeNull();
  });

  it('refuses when the bot may not join, or cannot move', () => {
    const interaction = setup(voiceChannel('theirs', bot));
    mine.joinable = false;
    expect(claimVoiceChannel(interaction, mine)).toBe(REFUSAL);
    mine.joinable = true;
    queues.get('guild').connection.rejoin = () => false;
    expect(claimVoiceChannel(interaction, mine)).toBe(REFUSAL);
  });
});

it.each(['play', 'replay', 'playlist'])('/%s refuses privately before looking up', async (name) => {
  const interaction = setup(voiceChannel('theirs', bot, person), { playing: true });
  await (await import(`../src/bot/commands/${name}.js`)).execute(interaction);
  expect(interaction.reply).toHaveBeenCalledExactlyOnceWith({ content: REFUSAL, flags: 64 });
  expect(interaction.deferReply).not.toHaveBeenCalled();
  expect(interaction.client.player.play).not.toHaveBeenCalled();
});
