import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client, GatewayIntentBits } from 'discord.js';
import * as replay from '../src/bot/commands/replay.js';
import { setupPlayer } from '../src/bot/player/setup.js';
import { captureQueueSnapshot } from '../src/bot/utils/queuePersist.js';
import { getQueueSnapshot, saveQueueSnapshot } from '../src/db/database.js';
import { useTempDatabase } from './helpers/database.js';
import {
  fakeClient,
  fakeGuild,
  fakeInteraction,
  fakeMember,
  fakeQueue,
  fakeTrack,
  queues,
} from './helpers/fakes.js';

vi.mock('discord-player', async (importOriginal) => ({
  ...(await importOriginal()),
  useQueue: (await import('./helpers/fakes.js')).useFakeQueue,
}));

// Only the player's events matter here, so no real music source is loaded.
vi.mock('@discord-player/extractor', async (importOriginal) => ({
  ...(await importOriginal()),
  DefaultExtractors: [],
}));
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: () => {} }));
const extractor = vi.hoisted(() => async (name, id) => {
  const { BaseExtractor } = await import('discord-player');
  return {
    [name]: class extends BaseExtractor {
      static identifier = id;
    },
  };
});
vi.mock('../src/bot/player/TikTokExtractor.js', () => extractor('TikTokExtractor', 'fake-tiktok'));
vi.mock('../src/bot/player/YoutubeDlpExtractor.js', () =>
  extractor('YoutubeDlpExtractor', 'fake-youtube')
);

useTempDatabase();
afterEach(() => queues.clear());

describe('saving the queue', () => {
  const savedAs = (title) => ({
    title,
    url: `https://example.com/${title}`,
    author: 'Artist',
    thumbnail: null,
    durationMs: 180_000,
  });

  it('keeps the current track, position, upcoming tracks and volume', () => {
    queues.set(
      'full',
      fakeQueue({ current: 'Now', tracks: ['Next', 'Later'], volume: 35, position: 42_000 })
    );
    captureQueueSnapshot('full');

    expect(getQueueSnapshot('full')).toEqual({
      current: savedAs('Now'),
      position: 42_000,
      tracks: [savedAs('Next'), savedAs('Later')],
      volume: 35,
      repeatMode: 0,
      voiceChannelId: null,
      textChannelId: null,
      interrupted: true,
    });
  });

  it('drops the saved queue once nothing is left to play', () => {
    queues.set('emptied', fakeQueue({ current: 'Now' }));
    captureQueueSnapshot('emptied');
    expect(getQueueSnapshot('emptied')).not.toBeNull();

    queues.set('emptied', fakeQueue());
    captureQueueSnapshot('emptied');
    expect(getQueueSnapshot('emptied')).toBeNull();
  });
});

describe('player events', () => {
  let client, player;

  beforeAll(async () => {
    client = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    });
    player = await setupPlayer(client);
  });

  afterAll(async () => {
    await player.destroy();
    await client.destroy();
  });

  it.each([
    ['playerStart', fakeTrack('Now')],
    ['audioTrackAdd', fakeTrack('Next')],
    ['audioTracksAdd', [fakeTrack('Next')]],
    ['playerSkip', fakeTrack('Before')],
  ])('%s saves the queue', (event, payload) => {
    const queue = fakeQueue({ current: 'Now', tracks: ['Next'] });
    queue.guild = fakeGuild(event);
    queues.set(event, queue);

    player.events.emit(event, queue, payload);
    expect(getQueueSnapshot(event)).toMatchObject({
      current: { title: 'Now' },
      tracks: [{ title: 'Next' }],
    });
  });
});

describe('/replay', () => {
  const saved = {
    current: { title: 'Saved 1', url: 'https://example.com/saved-1' },
    position: 0,
    tracks: [{ title: 'Saved 2', url: 'https://example.com/saved-2' }],
    volume: 50,
  };

  async function run(guildId) {
    saveQueueSnapshot(guildId, saved);
    const member = fakeMember({ guild: fakeGuild(guildId), inVoice: true });
    member.guild.members.cache.set(member.id, member);
    await replay.execute(fakeInteraction({ client: fakeClient(), member }));
  }

  it('restores the saved queue in order when nothing is playing', async () => {
    await run('idle');
    const queue = queues.get('idle');
    expect(queue.currentTrack.url).toBe('https://example.com/saved-1');
    expect(queue.titles()).toEqual(['https://example.com/saved-2']);
  });

  it('does not add the saved tracks to a queue that is already playing', async () => {
    const live = fakeQueue({ current: 'Live now', tracks: ['Live next'] });
    live.channel = { id: 'voice-busy' }; // where the member is too
    queues.set('busy', live);
    await run('busy');
    expect(live.titles()).toEqual(['Live next']);
  });
});
