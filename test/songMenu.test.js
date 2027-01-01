import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Track } from 'discord-player';
import { MessageFlags } from 'discord.js';
import {
  fakeClick,
  fakeClient,
  fakeGuild,
  fakeInteraction,
  fakeMember,
  fakeQueue,
  queues,
} from './helpers/fakes.js';

vi.mock('../src/db/database.js', () => ({ getGuildSettings: () => ({}) }));

const play = await import('../src/bot/commands/play.js');
const events = await import('../src/bot/events/interactionCreate.js');

const MINUTE = 60_000;
let guild, client, member, youtube, soundcloud;

const song = (title, extra = {}) =>
  new Track(
    {},
    {
      title,
      author: 'Artist',
      duration: '3:34',
      url: `https://www.youtube.com/watch?v=${encodeURIComponent(title)}`,
      source: 'youtube',
      raw: { title },
      ...extra,
    }
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  guild = fakeGuild('1');
  client = fakeClient({ guilds: [guild] });
  client.commands = new Map([['play', play]]);
  member = fakeMember({ guild, inVoice: true });
  youtube = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((title) => song(title));
  soundcloud = [];
  client.player.search = vi.fn(async (_query, { searchEngine }) => ({
    tracks: searchEngine === 'youtubeSearch' ? youtube : soundcloud,
  }));
  client.player.play = vi.fn(async (_vc, track) => ({ track, queue: {}, searchResult: {} }));
});

afterEach(() => {
  vi.runOnlyPendingTimers(); // closes menus that are still open
  vi.useRealTimers();
  vi.restoreAllMocks();
  queues.clear();
});

/** Run `/play` the way Discord does. */
async function run(options, id = 'command') {
  const command = fakeInteraction({ client, member, options, id });
  command.commandName = 'play';
  await events.execute(command);
  return command;
}

/** The menu as Discord would get it. */
function shown(command) {
  const { content, components } = command.replies.at(-1);
  const [select, cancel] = components.map((row) => row.toJSON().components[0]);
  return { content, select, cancel };
}

async function click(customId, values, who = member) {
  const interaction = fakeClick({ client, member: who, customId, values });
  await events.execute(interaction);
  return interaction;
}

const pick = (command, index, who) => click(shown(command).select.custom_id, [`${index}`], who);
const privately = (content) => ({ content, flags: MessageFlags.Ephemeral });
const ENDED = privately('This menu has ended. Use /play again.');

describe('the choose option', () => {
  it('is an optional yes or no after the query', () => {
    const [query, choose] = play.data.toJSON().options;
    expect(query.name).toBe('query');
    expect(choose).toMatchObject({ name: 'choose', type: 5, required: false });
  });

  it.each([null, false])('changes nothing when it is %s', async (choose) => {
    const command = await run({ query: 'some song', choose });
    expect(client.player.search).not.toHaveBeenCalled();
    expect(client.player.play).toHaveBeenCalledOnce();
    expect(client.player.play.mock.calls[0]).toMatchObject([
      member.voice.channel,
      'some song',
      { searchEngine: 'youtubeSearch', requestOptions: { singleResult: true } },
    ]);
    expect(command.followUp).toHaveBeenCalledOnce();
    expect(command.editReply).not.toHaveBeenCalled();
  });

  it.each(['https://youtu.be/a', 'youtube.com/watch?v=a'])('plays the link %s', async (query) => {
    await run({ query, choose: true });
    expect(client.player.search).not.toHaveBeenCalled();
    expect(client.player.play.mock.calls[0][1]).toBe(query);
  });

  it.each(['will.i.am', 'AC/DC', 'Re:Zero'])('takes %s as words', async (query) => {
    expect(shown(await run({ query, choose: true })).select.options).toHaveLength(5);
  });
});

describe('the menu', () => {
  it('shows five results with title, artist and length', async () => {
    const { content, select, cancel } = shown(await run({ query: 'some song', choose: true }));
    expect(content).toBe('🔎 Results for "some song". Pick one within 60 seconds.');
    expect(select.options.map((o) => o.label)).toEqual(['One', 'Two', 'Three', 'Four', 'Five']);
    expect(select.options[0]).toMatchObject({ description: 'Artist · 3:34', value: '0' });
    expect(cancel.label).toBe('Cancel');
  });

  it('keeps the bot out of the voice channel', async () => {
    await run({ query: 'some song', choose: true });
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(client.player.nodes.create).not.toHaveBeenCalled();
    expect(client.player.play).not.toHaveBeenCalled();
  });

  it('shows titles as they are, and escapes what the person typed', async () => {
    youtube = [song('*Stars* & _lines_')];
    const { content, select } = shown(await run({ query: '**loud**', choose: true }));
    expect(select.options[0].label).toBe('*Stars* & _lines_');
    expect(content).toContain('\\*\\*loud\\*\\*');
  });

  it('fits strange results into what Discord accepts', async () => {
    youtube = [
      song('x'.repeat(96) + '🎵'.repeat(20), { author: 'y'.repeat(300), duration: '10:00:00' }),
      song('  ', { author: '', duration: '0:00' }),
      song('Radio', { live: true, duration: '0:00' }),
    ];
    const query = '*'.repeat(6000);
    const { content, select } = shown(await run({ query, choose: true }));
    expect(content.length).toBeLessThan(2000);
    for (const { label, description } of select.options) {
      expect(label.length).toBeLessThanOrEqual(100);
      expect(description.length).toBeLessThanOrEqual(100);
      expect(label.isWellFormed()).toBe(true);
    }
    expect(select.options[0].description).toMatch(/ · 10:00:00$/);
    expect(select.options[1]).toMatchObject({
      label: 'Untitled',
      description: 'Unknown · Unknown length',
    });
    expect(select.options[2].description).toBe('Artist · Live');
  });

  it('closes after 60 seconds without adding anything', async () => {
    const command = await run({ query: 'some song', choose: true });
    const id = shown(command).select.custom_id;
    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    expect(command.editReply).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(command.replies.at(-1)).toEqual({
      content: '⌛ No song was picked in time. Nothing was added.',
      components: [],
    });
    expect((await click(id, ['0'])).replies).toEqual([ENDED]);
    expect(client.player.play).not.toHaveBeenCalled();
  });

  it('survives that its message was deleted', async () => {
    const command = await run({ query: 'some song', choose: true });
    command.editReply.mockRejectedValue(Object.assign(new Error('x'), { code: 10008 }));
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(console.warn).toHaveBeenCalledWith('[Play] Could not close a menu: 10008');
  });

  it('closes on Cancel', async () => {
    const command = await run({ query: 'some song', choose: true });
    const { replies } = await click(shown(command).cancel.custom_id);
    expect(replies).toEqual([{ content: 'Cancelled. Nothing was added.', components: [] }]);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(command.editReply).toHaveBeenCalledOnce();
    expect(client.player.play).not.toHaveBeenCalled();
  });
});

describe('a pick', () => {
  it('answers the click first, then plays the found track and shows the usual message', async () => {
    const command = await run({ query: 'some song', choose: true });
    const interaction = fakeClick({
      client,
      member,
      customId: shown(command).select.custom_id,
      values: ['2'],
    });
    client.player.play.mockImplementation(async (_vc, track) => {
      expect(interaction.update).toHaveBeenCalledOnce();
      return { track, queue: {}, searchResult: {} };
    });
    await events.execute(interaction);

    expect(client.player.search).toHaveBeenCalledOnce();
    const [vc, track, options] = client.player.play.mock.calls[0];
    expect(vc).toBe(member.voice.channel);
    expect(track).toBe(youtube[2]);
    expect(options.requestedBy).toBe(member.user);
    expect(options.nodeOptions.metadata).toEqual({ channel: interaction.channel, guild });

    expect(interaction.replies[0]).toEqual({ content: 'Adding your song…', components: [] });
    const { content, embeds } = interaction.replies[1];
    expect(content).toBe('');
    client.player.play.mockResolvedValue({ track: youtube[2], queue: {}, searchResult: {} });
    queues.get('1').channel = member.voice.channel; // joined for the pick
    const plain = await run({ query: 'https://youtu.be/a' });
    const fields = (reply) => reply.embeds[0].toJSON().fields.map((f) => f.name);
    expect(fields(interaction.replies[1])).toEqual(fields(plain.replies[0]));
    expect(embeds[0].toJSON()).toMatchObject({
      title: '🎵 Added to Queue',
      description: `[Three](${youtube[2].url})`,
    });

    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(command.editReply).toHaveBeenCalledOnce(); // no timeout note
  });

  it('is only for the person who asked', async () => {
    const command = await run({ query: 'some song', choose: true });
    const other = fakeMember({ id: 'other', guild, inVoice: true });
    const { select, cancel } = shown(command);
    for (const id of [select.custom_id, cancel.custom_id]) {
      expect((await click(id, ['0'], other)).replies).toEqual([
        privately('Only the person who used /play can pick a song here.'),
      ]);
    }
    expect(client.player.play).not.toHaveBeenCalled();
    await pick(command, 0);
    expect(client.player.play).toHaveBeenCalledOnce();
  });

  it('does not mix two menus of one person', async () => {
    const first = await run({ query: 'first', choose: true }, 'a');
    youtube = [song('Other')];
    const second = await run({ query: 'second', choose: true }, 'b');
    await pick(first, 1);
    queues.get('1').channel = member.voice.channel; // joined for the first pick
    await pick(second, 0);
    expect(client.player.play.mock.calls.map((call) => call[1].title)).toEqual(['Two', 'Other']);
  });

  it('adds the song once when it is clicked twice', async () => {
    const command = await run({ query: 'some song', choose: true });
    const clicks = await Promise.all([pick(command, 0), pick(command, 0)]);
    expect(client.player.play).toHaveBeenCalledOnce();
    expect(clicks[1].replies).toEqual([ENDED]);
  });

  it('waits for a voice channel', async () => {
    const command = await run({ query: 'some song', choose: true });
    const { voice } = member;
    member.voice = { channel: null };
    expect((await pick(command, 0)).replies).toEqual([
      privately('❌ You need to be in a voice channel.'),
    ]);
    expect(client.player.play).not.toHaveBeenCalled();
    member.voice = voice;
    await pick(command, 0);
    expect(client.player.play).toHaveBeenCalledOnce();
  });

  it('is refused while the bot plays in another channel', async () => {
    const command = await run({ query: 'some song', choose: true });
    const channel = { id: 'theirs', members: { filter: () => ({ size: 1 }) } };
    guild.members.cache.set('bot', { voice: { channel } });
    queues.set('1', fakeQueue({ current: 'Song' }));
    expect((await pick(command, 0)).replies).toEqual([
      privately("I'm playing in <#theirs>. Join that channel to add songs."),
    ]);
    expect(client.player.play).not.toHaveBeenCalled();
  });

  it('says so when the song cannot be added', async () => {
    client.player.play.mockRejectedValue(new Error('internal detail'));
    const { replies } = await pick(await run({ query: 'some song', choose: true }), 0);
    expect(replies.at(-1)).toEqual({
      content: 'Something went wrong with that song. Please try again.',
    });
  });

  it.each([
    ['during the lookup', async () => Promise.reject(new Error('Cancelled'))],
    ['before it started', async (_vc, track) => ({ track, queue: { deleted: true } })],
  ])('can be stopped %s', async (_name, result) => {
    client.player.play.mockImplementation(result);
    const { replies } = await pick(await run({ query: 'some song', choose: true }), 0);
    expect(replies.at(-1)).toEqual({ content: '⏹️ Playback request cancelled.' });
  });
});

describe('without YouTube results', () => {
  beforeEach(() => (youtube = []));

  it('offers SoundCloud and says so', async () => {
    soundcloud = [song('Cloud', { source: 'soundcloud' })];
    const command = await run({ query: 'some song', choose: true });
    expect(shown(command).content).toBe(
      '🔎 Results for "some song". YouTube found nothing, so these are from SoundCloud. Pick one within 60 seconds.'
    );
    const { replies } = await pick(command, 0);
    expect(replies.at(-1).embeds[0].toJSON().footer.text).toMatch('via SoundCloud');
  });

  it('says that nothing was found', async () => {
    const { replies } = await run({ query: 'some song', choose: true });
    expect(replies).toEqual([
      { content: '❌ Nothing found for "some song" on YouTube or SoundCloud.' },
    ]);
  });
});

it('answers a click on a menu from before a restart', async () => {
  for (const id of ['song-pick:old', 'song-cancel:old']) {
    expect((await click(id, ['0'])).replies).toEqual([ENDED]);
  }
});

it('ignores clicks on anything else', async () => {
  expect((await click('something-else')).replies).toEqual([]);
});

it('reports a menu that could not be answered', async () => {
  const command = await run({ query: 'some song', choose: true });
  const interaction = fakeClick({
    client,
    member,
    customId: shown(command).select.custom_id,
    values: ['0'],
  });
  const expired = Object.assign(new Error('Unknown interaction'), { code: 10062 });
  interaction.update.mockRejectedValue(expired);
  interaction.reply.mockRejectedValue(expired);
  await events.execute(interaction);
  expect(client.player.play).not.toHaveBeenCalled();
  expect(console.error).toHaveBeenCalledWith(
    '[Interaction] Could not reply to a song menu: 10062'
  );
});
