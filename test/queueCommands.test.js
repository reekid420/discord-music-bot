import { beforeEach, describe, expect, it, vi } from 'vitest';

const useQueue = vi.hoisted(() => vi.fn());
vi.mock('discord-player', async (importOriginal) => ({ ...(await importOriginal()), useQueue }));
vi.mock('../src/db/database.js', () => ({ getGuildSettings: () => ({}) }));

const emit = vi.fn();
const emitState = vi.fn();
const options = { getInteger: vi.fn(), getString: vi.fn() };
let queue, interaction;

beforeEach(() => {
  emit.mockReset();
  emitState.mockReset();
  const channel = { id: 'voice' };
  interaction = {
    guildId: 'guild',
    client: { user: { id: 'bot' }, emit, io: { emitState } },
    user: { id: 'user' },
    member: {
      voice: { channel },
      guild: { id: 'guild', members: { cache: new Map([['bot', { voice: { channel } }]]) } },
      permissions: { has: () => true },
    },
    options,
    reply: vi.fn().mockResolvedValue(),
  };
  const store = [];
  queue = {
    currentTrack: { title: 'Now' },
    tracks: { store, toArray: () => [...store], shuffle: vi.fn(), size: 3 },
    node: { setPaused: vi.fn(), setVolume: vi.fn(), isPaused: () => true },
    setRepeatMode: vi.fn(),
    isPlaying: () => true,
  };
  useQueue.mockReturnValue(queue);
});

const run = async (name) => (await import(`../src/bot/commands/${name}.js`)).execute(interaction);

it('/remove removes the chosen copy of a track that is queued twice', async () => {
  const song = { id: '1', title: 'Song' };
  const other = { id: '2', title: 'Other' };
  queue.tracks.store.push(song, other, song);
  options.getInteger.mockReturnValue(3);
  await run('remove');
  expect(queue.tracks.store).toEqual([song, other]);
  expect(emit).toHaveBeenCalledWith('playerQueueUpdate', 'guild', queue);
  expect(emit).toHaveBeenCalledWith('playerQueueEdited', queue);
});

it('/shuffle updates the dashboard', async () => {
  await run('shuffle');
  expect(queue.tracks.shuffle).toHaveBeenCalled();
  expect(emit).toHaveBeenCalledWith('playerQueueUpdate', 'guild', queue);
  expect(emit).toHaveBeenCalledWith('playerQueueEdited', queue);
});

describe('player settings update the dashboard', () => {
  it.each(['pause', 'resume', 'loop', 'volume'])('/%s', async (name) => {
    options.getInteger.mockReturnValue(50);
    options.getString.mockReturnValue('queue');
    queue.node.isPaused = () => name === 'resume';
    await run(name);
    expect(emitState).toHaveBeenCalledWith('guild');
  });
});
