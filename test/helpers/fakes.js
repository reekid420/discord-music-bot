import { EventEmitter } from 'events';
import { Collection, PermissionsBitField } from 'discord.js';
import { vi } from 'vitest';

let lastTrackId = 0;

/** Like the real ones, every track has its own id, also when the title is the same. */
export function fakeTrack(title, extra = {}) {
  return {
    id: String(++lastTrackId),
    title,
    author: 'Artist',
    duration: '3:00',
    durationMS: 180_000,
    thumbnail: null,
    url: `https://example.com/${encodeURIComponent(title)}`,
    ...extra,
  };
}

/**
 * A queue that keeps real track order. remove, move and swap follow discord-player's
 * GuildQueuePlayerNode: an index that matches no track removes nothing, and move and swap throw.
 * Like the library, they act on the first copy when the same track is queued twice.
 */
export function fakeQueue({ current = null, tracks = [], volume = 80, position = 0 } = {}) {
  const store = tracks.map((t) => (typeof t === 'string' ? fakeTrack(t) : t));
  const indexOf = (index) => store.indexOf(store[index]);
  const requireIndex = (index) => {
    const found = indexOf(index);
    if (found < 0) throw new Error('invalid track');
    return found;
  };

  const queue = {
    deleted: false,
    channel: {},
    currentTrack: typeof current === 'string' ? fakeTrack(current) : current,
    repeatMode: 0,
    tracks: {
      store,
      toArray: () => [...store],
      get size() {
        return store.length;
      },
      shuffle: vi.fn(() => store.reverse()),
    },
    node: {
      volume,
      getTimestamp: () => ({
        current: { value: position, label: '' },
        total: { value: 180_000, label: '3:00' },
      }),
      isPaused: () => false,
      isPlaying: () => Boolean(queue.currentTrack),
      setPaused: vi.fn(),
      setVolume: vi.fn((v) => (queue.node.volume = v)),
      play: vi.fn(async () => (queue.currentTrack = store.shift())),
      skip: vi.fn(),
      seek: vi.fn(async () => true),
    },
    isPlaying: () => queue.node.isPlaying(),
    isEmpty: () => store.length === 0,
    setRepeatMode: vi.fn((mode) => (queue.repeatMode = mode)),
    addTrack: (tracks) => store.push(...[tracks].flat()),
    tasksQueue: { acquire: () => ({ getTask: async () => {} }), release: vi.fn() },
    removeTrack: (index) => {
      const found = indexOf(index);
      return found < 0 ? null : store.splice(found, 1)[0];
    },
    moveTrack: (from, to = 0) => {
      const [track] = store.splice(requireIndex(from), 1);
      store.splice(to, 0, track);
    },
    swapTracks: (a, b) => {
      const [i, j] = [requireIndex(a), requireIndex(b)];
      [store[i], store[j]] = [store[j], store[i]];
    },
    delete: vi.fn(),
    titles: () => store.map((t) => t.title),
  };
  return queue;
}

/** Live queues by guild id, shared by fake clients and the `useQueue` stand-in. */
export const queues = new Map();

/** Replacement for discord-player's `useQueue`, which needs a running Player. */
export const useFakeQueue = (guildId) => queues.get(guildId) ?? null;

export function fakeGuild(id, name = `Server ${id}`) {
  return {
    id,
    name,
    memberCount: 1,
    iconURL: () => null,
    members: { cache: new Collection(), fetch: async () => null },
    channels: { cache: new Collection() },
    roles: { cache: new Collection() },
  };
}

/** A client with real events. `player.play` adds to the server's queue, like the real one. */
export function fakeClient({ guilds = [] } = {}) {
  const client = new EventEmitter();
  const room = { emit: vi.fn() };

  client.user = { id: 'bot', tag: 'bot#0000' };
  client.guilds = { cache: new Collection(guilds.map((g) => [g.id, g])) };
  client.io = { to: vi.fn(() => room), emitState: vi.fn() };
  client.player = {
    queues: { get: (id) => queues.get(id) ?? null },
    nodes: {
      create: vi.fn((guild) => {
        if (!queues.has(guild.id)) queues.set(guild.id, fakeQueue());
        return queues.get(guild.id);
      }),
    },
    // A link is found, words are not
    search: vi.fn(async (query) => ({
      tracks: /^https?:/.test(query) ? [fakeTrack(query, { url: query })] : [],
    })),
    play: vi.fn(async (channel, url) => {
      const track = fakeTrack(url, { url });
      const guildId = channel.guild.id;
      const queue = queues.get(guildId);
      if (queue) queue.addTrack(track);
      else queues.set(guildId, fakeQueue({ current: track }));
      return { track };
    }),
  };
  return client;
}

export function fakeMember({ id = 'user', guild, permissions = [], roles = [], inVoice = false }) {
  return {
    id,
    guild,
    user: { id, tag: `${id}#0000`, bot: false },
    permissions: new PermissionsBitField(permissions),
    roles: { cache: new Collection(roles.map((r) => [r, { id: r }])) },
    voice: { channel: inVoice ? { id: `voice-${guild.id}`, guild } : null },
  };
}

/** A slash command call. Everything sent back to the user is collected in `replies`. */
export function fakeInteraction({ client, member, subcommand = null, options = {}, id = 'command' }) {
  const replies = [];
  const respond = async (payload) => {
    replies.push(typeof payload === 'string' ? { content: payload } : payload);
  };
  const interaction = {
    id,
    client,
    member,
    user: member.user,
    guild: member.guild,
    guildId: member.guild.id,
    channel: { id: 'text', send: vi.fn() },
    replied: false,
    deferred: false,
    replies,
    /** All text shown to the user, embeds included. */
    text: () => JSON.stringify(replies),
    options: {
      getSubcommand: () => subcommand,
      getString: (name) => options[name] ?? null,
      getInteger: (name) => options[name] ?? null,
      getBoolean: (name) => options[name] ?? null,
    },
    isChatInputCommand: () => true,
    deferReply: vi.fn(async () => {
      interaction.deferred = true;
    }),
    reply: vi.fn(async (payload) => {
      interaction.replied = true;
      return respond(payload);
    }),
    followUp: vi.fn(respond),
    editReply: vi.fn(respond),
  };
  return interaction;
}

/** A click on a button or menu of a message. `values` are the chosen options. */
export function fakeClick({ client, member, customId, values }) {
  const click = fakeInteraction({ client, member, id: 'click' });
  return Object.assign(click, {
    customId,
    values,
    isChatInputCommand: () => false,
    isMessageComponent: () => true,
    update: vi.fn(async (payload) => {
      click.replied = true;
      click.replies.push(payload);
    }),
  });
}
