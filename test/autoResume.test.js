import { Collection } from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as replay from '../src/bot/commands/replay.js';
import { announceResume, resumeQueues } from '../src/bot/player/autoResume.js';
import { captureQueueSnapshot, keepForReplay } from '../src/bot/utils/queuePersist.js';
import {
  getDb,
  getInterruptedSnapshots,
  getQueueSnapshot,
  saveQueueSnapshot,
} from '../src/db/database.js';
import { resolveVoiceChannel } from '../src/web/helpers.js';
import { useTempDatabase } from './helpers/database.js';
import {
  fakeClient,
  fakeGuild,
  fakeInteraction,
  fakeMember,
  fakeQueue,
  queues,
} from './helpers/fakes.js';

vi.mock('discord-player', async (importOriginal) => ({
  ...(await importOriginal()),
  useQueue: (await import('./helpers/fakes.js')).useFakeQueue,
}));

useTempDatabase();

const VIDEO = 'https://www.youtube.com/watch?v=';
const song = (id, durationMs = 180_000) => ({ url: VIDEO + id, title: id, durationMs });
const person = { user: { bot: false } };
const bot = { user: { bot: true } };

let client, text, youtube, guildId;
let server = 0;

/** A server with a queue that was playing when the bot went down. */
function addServer(snapshot = {}) {
  guildId = `server-${++server}`; // requests are remembered per server
  const guild = fakeGuild(guildId);
  const vc = {
    id: 'voice',
    guild,
    isVoiceBased: () => true,
    joinable: true,
    speakable: true,
    members: new Collection([['person', person]]),
  };
  guild.channels.cache.set('voice', vc);
  client.guilds.cache.set(guildId, guild);
  saveQueueSnapshot(guildId, {
    current: song('a'),
    position: 42_000.5,
    tracks: [song('b'), song('c')],
    volume: 35,
    repeatMode: 2,
    voiceChannelId: 'voice',
    textChannelId: 'text',
    interrupted: true,
    ...snapshot,
  });
  return vc;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  for (const method of ['log', 'warn', 'error']) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  client = fakeClient();
  text = { id: 'text', send: vi.fn(async () => {}) };
  client.channels = { cache: new Collection([['text', text]]) };
  youtube = { validate: async () => true, loadAddress: vi.fn(async () => {}) };
  client.player.extractors = { get: () => youtube };
  client.player.nodes.create.mockImplementation((guild, { metadata, volume, repeatMode }) => {
    if (!queues.has(guild.id)) {
      const queue = Object.assign(fakeQueue({ volume }), { guild, metadata, repeatMode });
      queue.channel = guild.channels.cache.get('voice');
      // Like the library: the track becomes the current one when its sound starts
      queue.node.play = vi.fn(async () => (queue.loading = queue.tracks.store.shift()));
      queue.delete = vi.fn(() => {
        queue.deleted = true;
        queues.delete(guild.id);
      });
      queues.set(guild.id, queue);
    }
    return queues.get(guild.id);
  });
});
afterEach(() => {
  queues.clear();
  getDb().exec('DELETE FROM queue_snapshots');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What player/setup.js does when the sound of the loading track starts. */
function startSound(queue) {
  queue.currentTrack = queue.loading;
  announceResume(queue, queue.currentTrack);
  captureQueueSnapshot(queue.guild.id);
}

describe('resuming after a restart', () => {
  it('continues the track near its position with the rest, volume and loop mode', async () => {
    addServer();
    await resumeQueues(client);
    const queue = queues.get(guildId);
    expect(queue.loading.url).toBe(`${VIDEO}a`);
    expect(queue.node.play).toHaveBeenCalledExactlyOnceWith(null, { seek: 42_000 });
    expect(queue.titles()).toEqual(['b', 'c']);
    expect(queue.node.volume).toBe(35);
    expect(queue.repeatMode).toBe(2);
  });

  it('says so once, when the sound starts', async () => {
    addServer();
    await resumeQueues(client);
    const queue = queues.get(guildId);
    expect(text.send).not.toHaveBeenCalled();
    startSound(queue);
    startSound(queue);
    await vi.waitFor(() => expect(text.send).toHaveBeenCalled());
    expect(text.send).toHaveBeenCalledExactlyOnceWith({
      content: '▶️ Back after a restart. Continuing with **a**.',
      allowedMentions: { parse: [] },
    });
  });

  it('works without a text channel', async () => {
    addServer({ textChannelId: null });
    await resumeQueues(client);
    startSound(queues.get(guildId));
    expect(getQueueSnapshot(guildId).textChannelId).toBeNull();
  });

  it('starts a livestream at live', async () => {
    addServer({ current: song('live', 0), tracks: [] });
    await resumeQueues(client);
    expect(queues.get(guildId).node.play).toHaveBeenCalledExactlyOnceWith(null, undefined);
  });

  it('prepares the recording that a Spotify song was played from', async () => {
    addServer({ current: { ...song('a'), soundUrl: 'https://youtu.be/original' } });
    await resumeQueues(client);
    expect(youtube.loadAddress).toHaveBeenCalledExactlyOnceWith('https://youtu.be/original');
  });

  it('goes on when the address cannot be prepared', async () => {
    youtube.loadAddress.mockRejectedValue(new Error('yt-dlp'));
    addServer();
    await resumeQueues(client);
    expect(queues.get(guildId).node.play).toHaveBeenCalledOnce();
  });

  it('joins a full channel that Discord still shows the bot in', async () => {
    const vc = addServer();
    vc.joinable = false;
    vc.members.set('bot', bot);
    await resumeQueues(client);
    expect(queues.has(guildId)).toBe(true);
  });

  it('is not stopped by a server that fails', async () => {
    addServer().isVoiceBased = () => {
      throw new Error('broken');
    };
    const broken = guildId;
    addServer();
    await resumeQueues(client);
    expect(queues.has(broken)).toBe(false);
    expect(queues.has(guildId)).toBe(true);
  });
});

describe('a queue that is left for /replay', () => {
  it.each([
    ['nobody is there', (vc) => vc.members.clear()],
    ['only bots are there', (vc) => (vc.members = new Collection([['bot', bot]]))],
    ['the channel is gone', (vc) => vc.guild.channels.cache.clear()],
    ['the server is gone', () => client.guilds.cache.clear()],
    ['the bot may not join', (vc) => (vc.joinable = false)],
    ['the bot may not speak', (vc) => (vc.speakable = false)],
  ])('because %s', async (_name, change) => {
    change(addServer());
    const before = getQueueSnapshot(guildId);
    await resumeQueues(client);
    expect(client.player.nodes.create).not.toHaveBeenCalled();
    expect(getQueueSnapshot(guildId)).toEqual(before);
  });

  it.each([
    [14, true],
    [16, false],
  ])('unless it is recent: %i minutes', async (minutes, resumed) => {
    addServer();
    vi.setSystemTime(Date.now() + minutes * 60_000);
    await resumeQueues(client);
    expect(queues.has(guildId)).toBe(resumed);
  });

  it('because an older version saved it, or the row is damaged', async () => {
    addServer();
    saveQueueSnapshot(guildId, { current: song('a'), position: 0, tracks: [], volume: 50 });
    getDb().prepare("INSERT INTO queue_snapshots (guild_id, payload) VALUES ('bad', '{')").run();
    await resumeQueues(client);
    keepForReplay('bad');
    expect(client.player.nodes.create).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('because everyone left while the address was prepared', async () => {
    const vc = addServer();
    youtube.loadAddress.mockImplementation(async () => vc.members.clear());
    await resumeQueues(client);
    expect(queues.has(guildId)).toBe(false);
    expect(getQueueSnapshot(guildId)).toMatchObject({ position: 42_000.5, interrupted: false });
  });
});

describe('the mark', () => {
  const playing = (extra) => {
    addServer();
    queues.set(guildId, Object.assign(fakeQueue({ current: 'Now' }), extra));
    captureQueueSnapshot(guildId);
    return getQueueSnapshot(guildId);
  };

  it('is set while a queue plays, with both channels', () => {
    const queue = { channel: { id: 'v' }, metadata: { channel: { id: 't' } }, repeatMode: 1 };
    expect(playing(queue)).toMatchObject({
      interrupted: true,
      voiceChannelId: 'v',
      textChannelId: 't',
      repeatMode: 1,
    });
  });

  it('is not set for a paused queue, but is while voice reconnects', () => {
    expect(playing({ dispatcher: { paused: true } }).interrupted).toBe(false);
    const reconnecting = { dispatcher: { paused: false } };
    const queue = Object.assign(fakeQueue({ current: 'Now' }), reconnecting);
    queue.node.isPaused = () => true;
    queues.set(guildId, queue);
    captureQueueSnapshot(guildId);
    expect(getQueueSnapshot(guildId).interrupted).toBe(true);
  });

  it('is removed when the queue ends on purpose, and nothing else is', () => {
    const before = playing();
    keepForReplay(guildId);
    expect(getQueueSnapshot(guildId)).toEqual({ ...before, interrupted: false });
    expect(getInterruptedSnapshots()).toEqual([]);
  });

  it('is gone before anything is tried, and the saved queue stays whole', async () => {
    addServer();
    const before = getQueueSnapshot(guildId);
    youtube.loadAddress.mockImplementation(async () => {
      expect(getInterruptedSnapshots()).toEqual([]);
    });
    await resumeQueues(client);
    captureQueueSnapshot(guildId); // as after every added track, before there is sound
    expect(getQueueSnapshot(guildId)).toEqual({ ...before, interrupted: false });
    expect(youtube.loadAddress).toHaveBeenCalledOnce();
  });

  it('comes back after a minute of sound, so a crash loop ends', async () => {
    addServer();
    await resumeQueues(client);
    const queue = queues.get(guildId);
    vi.setSystemTime(Date.now() + 120_000); // loading does not count
    startSound(queue);
    expect(getQueueSnapshot(guildId).interrupted).toBe(false);
    vi.setSystemTime(Date.now() + 59_000);
    captureQueueSnapshot(guildId);
    expect(getQueueSnapshot(guildId).interrupted).toBe(false);

    queues.clear(); // the bot goes down and starts again
    await resumeQueues(client);
    expect(queues.has(guildId)).toBe(false);

    queues.set(guildId, queue);
    vi.setSystemTime(Date.now() + 1_000);
    captureQueueSnapshot(guildId);
    expect(getQueueSnapshot(guildId).interrupted).toBe(true);
  });
});

describe('a person who is first', () => {
  const runReplay = (vc) => {
    const member = fakeMember({ guild: vc.guild });
    member.voice.channel = vc;
    return replay.execute(fakeInteraction({ client, member }));
  };

  it('keeps the queue they already started', async () => {
    addServer();
    const theirs = fakeQueue({ current: 'Theirs' });
    queues.set(guildId, theirs);
    await resumeQueues(client);
    expect(theirs.titles()).toEqual([]);
    expect(client.player.nodes.create).not.toHaveBeenCalled();
  });

  it('wins with a dashboard request that is still searching', async () => {
    const vc = addServer();
    youtube.loadAddress.mockImplementation(() => resolveVoiceChannel(client, vc.guild));
    await resumeQueues(client);
    expect(client.player.nodes.create).not.toHaveBeenCalled();
  });

  it.each([
    ['while the address is prepared', 'loadAddress'],
    ['while the bot joins', 'connect'],
  ])('gets each track once from /replay %s', async (_name, moment) => {
    const vc = addServer();
    let person;
    if (moment === 'loadAddress') {
      youtube.loadAddress.mockImplementationOnce(async () => void (person = runReplay(vc)));
    } else {
      const create = client.player.nodes.create.getMockImplementation();
      client.player.nodes.create.mockImplementationOnce((...args) => {
        const queue = create(...args);
        queue.channel = null;
        queue.connect = async () => {
          queue.channel = vc;
          person = runReplay(vc);
        };
        return queue;
      });
    }
    await resumeQueues(client);
    await person;
    const queue = queues.get(guildId);
    expect(queue.node.play).toHaveBeenCalledOnce();
    expect([queue.loading.title, ...queue.titles()]).toEqual(['a', 'b', 'c']);
    expect(queue.loading.requestedBy).toMatchObject({ id: 'user' });
  });
});
