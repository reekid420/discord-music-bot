import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/database.js', () => ({ getGuildSettings: () => ({ vote_threshold: 0.5 }) }));

const interactionCreate = await import('../src/bot/events/interactionCreate.js');
const voiceStateUpdate = await import('../src/bot/events/voiceStateUpdate.js');
const { castVote, clearVotes } = await import('../src/bot/utils/voteSkip.js');

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('interactionCreate', () => {
  const expired = () =>
    Object.assign(new Error('Unknown interaction'), {
      code: 10062,
      url: 'https://discord.example/private-path',
    });

  function makeInteraction(state, command) {
    return {
      commandName: 'play',
      client: { commands: new Map(command ? [['play', command]] : []) },
      isChatInputCommand: () => true,
      reply: vi.fn().mockRejectedValue(expired()),
      followUp: vi.fn().mockRejectedValue(expired()),
      ...state,
    };
  }

  const failing = { execute: vi.fn(() => Promise.reject(expired())) };

  it.each([
    ['reply', {}, failing],
    ['followUp', { deferred: true }, failing],
    ['followUp', { replied: true }, failing],
    ['reply', {}, null],
  ])('survives a failed %s (%o)', async (method, state, command) => {
    const interaction = makeInteraction(state, command);
    await expect(interactionCreate.execute(interaction)).resolves.toBeUndefined();
    expect(interaction[method]).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledWith('[Interaction] Could not reply to /play: 10062');
    for (const value of console.error.mock.calls.flat()) {
      expect(typeof value).toBe('string');
      expect(value).not.toContain('private-path');
    }
  });
});

describe('voiceStateUpdate', () => {
  it('logs a skip notice that could not be sent', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const channel = { id: 'voice', members: { filter: () => ({ size: 3 }) } };
      castVote('guild', 'a', 'song', channel, 0.5, () => {});
      channel.members = { filter: () => ({ size: 2 }) };

      const skip = vi.fn();
      const send = vi.fn().mockRejectedValue(new Error('Missing Permissions'));
      const queue = { currentTrack: {}, node: { skip }, metadata: { channel: { send } } };
      const client = { user: { id: 'bot' }, player: { queues: new Map([['guild', queue]]) } };
      const guild = {
        id: 'guild',
        members: { cache: new Map([['bot', { voice: { channel } }]]) },
      };
      const oldState = {
        client,
        guild,
        channel,
        channelId: 'voice',
        member: { id: 'b', user: {} },
      };
      await voiceStateUpdate.execute(oldState, { client, guild, channelId: null });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(skip).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      process.off('unhandledRejection', unhandled);
      clearVotes('guild');
    }
    expect(unhandled).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      '[Voice] Could not send skip notice: Missing Permissions'
    );
  });
});
