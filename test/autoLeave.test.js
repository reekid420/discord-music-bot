import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ auto_leave_s: 600, vote_threshold: 0.5 }));
vi.mock('../src/db/database.js', () => ({ getGuildSettings: () => settings }));

const { checkAutoLeave, execute } = await import('../src/bot/events/voiceStateUpdate.js');

const person = { user: { bot: false } };
const bot = { user: { bot: true } };
let queue, client, guild, voice;

// Like discord.js, filter() returns a collection with a size
const channelWith = (id, ...members) => ({
  id,
  members: { filter: (test) => ({ size: members.filter(test).length }) },
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  settings.auto_leave_s = 600;
  queue = { delete: vi.fn() };
  voice = { channel: channelWith('a', bot) };
  client = { user: { id: 'bot' }, player: { queues: new Map([['guild', queue]]) } };
  guild = { id: 'guild', name: 'Guild', members: { cache: new Map([['bot', { voice }]]) } };
});

afterEach(() => {
  voice.channel = null;
  checkAutoLeave(client, guild); // cancels a pending timer
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('checkAutoLeave', () => {
  it("leaves an empty channel after the server's own delay", () => {
    checkAutoLeave(client, guild);
    vi.advanceTimersByTime(599_000);
    expect(queue.delete).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_000);
    expect(queue.delete).toHaveBeenCalledTimes(1);
  });

  it('never leaves when the delay is 0', () => {
    settings.auto_leave_s = 0;
    checkAutoLeave(client, guild);
    vi.advanceTimersByTime(24 * 3600_000);
    expect(queue.delete).not.toHaveBeenCalled();
  });

  it('stays when somebody joins in time', () => {
    checkAutoLeave(client, guild);
    vi.advanceTimersByTime(300_000);
    voice.channel = channelWith('a', bot, person);
    checkAutoLeave(client, guild);
    vi.advanceTimersByTime(600_000);
    expect(queue.delete).not.toHaveBeenCalled();
  });

  it('counts from the first check, not the latest one', () => {
    checkAutoLeave(client, guild);
    vi.advanceTimersByTime(500_000);
    checkAutoLeave(client, guild);
    vi.advanceTimersByTime(100_000);
    expect(queue.delete).toHaveBeenCalledTimes(1);
  });
});

it('notices the bot being moved into an empty channel', async () => {
  const from = channelWith('a', person);
  voice.channel = channelWith('b', bot);
  const member = { id: 'bot', user: { bot: true } };
  await execute(
    { client, guild, channel: from, channelId: 'a', member },
    { client, guild, channel: voice.channel, channelId: 'b', member }
  );
  vi.advanceTimersByTime(600_000);
  expect(queue.delete).toHaveBeenCalledTimes(1);
});
