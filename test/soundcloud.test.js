import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelType, Client, GatewayIntentBits } from 'discord.js';
import { QueryType, Track } from 'discord-player';
import { SoundCloudExtractor } from '@discord-player/extractor';
import { setupPlayer } from '../src/bot/player/setup.js';
import { queueOptions } from '../src/bot/utils/queueOptions.js';

// The real player and SoundCloud source, without the others
vi.mock('@discord-player/extractor', async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, DefaultExtractors: [original.SoundCloudExtractor] };
});
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: () => {} }));
vi.mock('../src/db/database.js', () => ({ getGuildSettings: () => ({}) }));
const other = vi.hoisted(() => ({ handle: null }));
const extractor = vi.hoisted(() => async (name) => {
  const { BaseExtractor } = await import('discord-player');
  return {
    [name]: class extends BaseExtractor {
      static identifier = name;
      validate = async () => false;
      handle = (...args) => other.handle(...args);
      addressKind() {}
      forgetAddress() {}
    },
  };
});
vi.mock('../src/bot/player/TikTokExtractor.js', () => extractor('TikTokExtractor'));
vi.mock('../src/bot/player/YoutubeDlpExtractor.js', () => extractor('YoutubeDlpExtractor'));
vi.mock('../src/bot/player/WebFileExtractor.js', () => extractor('WebFileExtractor'));

const open = { format: { protocol: 'hls' }, snipped: false };
const preview = { format: { protocol: 'progressive' }, snipped: true };
const encrypted = ['cbc-encrypted-hls', 'ctr-encrypted-hls'].map((protocol) => ({
  format: { protocol },
  snipped: false,
}));

// What SoundCloud says about a song
const info = (title, transcodings) => ({
  title,
  permalink_url: `https://soundcloud.com/artist/${title}`,
  duration: 200_000,
  user: { username: 'Artist' },
  policy: 'MONETIZE',
  streamable: true,
  media: { transcodings },
});

let player, soundcloud, api;

beforeEach(async () => {
  for (const method of ['log', 'warn', 'error']) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  other.handle = vi.fn(async () => ({ playlist: null, tracks: [] }));
  player = await setupPlayer(new Client({ intents: [GatewayIntentBits.GuildVoiceStates] }));
  soundcloud = player.extractors.get(SoundCloudExtractor.identifier);
  api = {
    tracks: { getV2: vi.fn(), searchV2: vi.fn() },
    playlists: { getV2: vi.fn() },
    util: { streamLink: vi.fn(async () => 'https://cf.example/a.m3u8') },
  };
  soundcloud.internal = api;
});

afterEach(() => vi.restoreAllMocks());

const titles = ({ tracks }) => tracks.map((track) => track.title);

describe('a SoundCloud search', () => {
  const search = (collection) => {
    api.tracks.searchV2.mockResolvedValue({ collection });
    return player.search('song', { searchEngine: QueryType.SOUNDCLOUD_SEARCH });
  };

  it('leaves out encrypted songs and previews', async () => {
    const found = [info('locked', encrypted), info('short', [preview]), info('whole', [open])];
    expect(titles(await search(found))).toEqual(['whole']);
  });

  it('keeps a song that has an open format next to others', async () => {
    expect(titles(await search([info('mixed', [...encrypted, open])]))).toEqual(['mixed']);
  });

  it('keeps a song when SoundCloud does not list its formats', async () => {
    const unknown = { ...info('unknown'), media: undefined };
    expect(titles(await search([unknown]))).toEqual(['unknown']);
  });

  it('finds nothing when no song is left', async () => {
    expect(titles(await search([info('locked', encrypted)]))).toEqual([]);
  });

  it('gives Spotify links a match that plays', async () => {
    api.tracks.searchV2.mockResolvedValue({
      collection: [info('locked', encrypted), info('whole', [open])],
    });
    const track = new Track(player, { title: 'Song', author: 'Artist', source: 'spotify' });
    expect(await soundcloud.bridge(track, null)).toBe('https://cf.example/a.m3u8');
    expect(api.util.streamLink).toHaveBeenCalledExactlyOnceWith(
      'https://soundcloud.com/artist/whole'
    );
  });
});

it('keeps encrypted songs that are linked or in a playlist', async () => {
  const song = info('locked', encrypted);
  api.tracks.getV2.mockResolvedValue(song);
  expect(titles(await player.search(song.permalink_url))).toEqual(['locked']);

  const url = 'https://soundcloud.com/artist/sets/album';
  api.playlists.getV2.mockResolvedValue({
    title: 'Album',
    permalink_url: url,
    user: song.user,
    tracks: [song],
  });
  expect(titles(await player.search(url))).toEqual(['locked']);
});

describe('playing a SoundCloud link', () => {
  const guild = { id: 'guild', name: 'Guild' };
  const channel = { id: 'voice', guild, type: ChannelType.GuildVoice, isVoiceBased: () => true };
  let queue, send;

  beforeEach(async () => {
    vi.spyOn(player.client.guilds, 'resolve').mockReturnValue(guild);
    vi.spyOn(player.client.channels, 'resolve').mockReturnValue(channel);
    vi.spyOn(player.voiceUtils, 'join').mockResolvedValue(
      Object.assign(new EventEmitter(), {
        state: { status: 'ready' },
        joinConfig: { channelId: channel.id, guildId: guild.id },
        subscribe: vi.fn(),
        disconnect: vi.fn(),
        destroy: vi.fn(),
      })
    );
    send = vi.fn(async () => {});
    queue = player.nodes.create(guild, queueOptions(guild.id, { channel: { send } }));
    await queue.connect(channel);
  });
  afterEach(() => queue.delete());

  // Like a saved track, which does not know its extractor
  const track = () =>
    new Track(player, {
      title: 'Song',
      url: 'https://soundcloud.com/artist/song',
      duration: '3:20',
      source: 'soundcloud',
      queryType: QueryType.SOUNDCLOUD_TRACK,
    });

  it('says why an encrypted song is skipped, and plays nothing else instead', async () => {
    api.tracks.getV2.mockResolvedValue(info('song', encrypted));
    await queue.node.play(track());
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(send).toHaveBeenCalledExactlyOnceWith({
      content:
        "⚠️ Couldn't play **Song**, skipping it. SoundCloud only lets this song play on its own website and app.",
      allowedMentions: { parse: [] },
    });
    expect(api.util.streamLink).not.toHaveBeenCalled();
    expect(other.handle).not.toHaveBeenCalled();
  });

  it('opens other songs with one lookup', async () => {
    const song = info('song', [open]);
    api.tracks.getV2.mockResolvedValue(song);
    const { onBeforeCreateStream } = queue.options;
    expect(await onBeforeCreateStream(track(), 'arbitrary', queue)).toMatch('a.m3u8');
    expect(api.tracks.getV2).toHaveBeenCalledOnce();
    expect(api.util.streamLink).toHaveBeenCalledExactlyOnceWith(song);
  });

  it.each([
    ['SoundCloud does not answer', () => api.tracks.getV2.mockRejectedValue(new Error('503'))],
    ['there is no format', () => api.tracks.getV2.mockResolvedValue(info('song', []))],
  ])('leaves it to the library when %s', async (_name, arrange) => {
    arrange();
    const { onBeforeCreateStream } = queue.options;
    expect(await onBeforeCreateStream(track(), 'arbitrary', queue)).toBeNull();
  });

  it('leaves tracks from other sources alone', async () => {
    const { onBeforeCreateStream } = queue.options;
    const youtube = new Track(player, { title: 'Song', source: 'youtube' });
    expect(await onBeforeCreateStream(youtube, 'arbitrary', queue)).toBeNull();
    expect(api.tracks.getV2).not.toHaveBeenCalled();
  });
});
