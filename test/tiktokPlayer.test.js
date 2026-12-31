import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ChannelType, Client, GatewayIntentBits } from 'discord.js';
import { Player, Track, createAudioPlayer } from 'discord-player';

const ytdlp = vi.hoisted(() => Object.assign(vi.fn(), { exec: vi.fn() }));
vi.mock('youtube-dl-exec', () => ({ default: ytdlp }));
vi.mock('../src/bot/utils/logger.js', () => ({ writeVerboseLog: vi.fn() }));
const { TikTokExtractor } = await import('../src/bot/player/TikTokExtractor.js');

// The real player, queue and ffmpeg. Only Discord and yt-dlp are missing.
const guild = { id: 'guild' };
const channel = { id: 'voice', guild, type: ChannelType.GuildVoice, isVoiceBased: () => true };
let player, queue, source;

beforeAll(async () => {
  const client = new Client({ intents: [GatewayIntentBits.GuildVoiceStates] });
  vi.spyOn(client.guilds, 'resolve').mockReturnValue(guild);
  vi.spyOn(client.channels, 'resolve').mockReturnValue(channel);
  player = new Player(client);
  await player.extractors.register(TikTokExtractor, {});
});

beforeEach(async () => {
  queue = player.nodes.create(guild, { leaveOnEnd: false, leaveOnEmpty: false });
  const connection = Object.assign(new EventEmitter(), {
    state: { status: 'ready' },
    joinConfig: { channelId: channel.id, guildId: guild.id },
    subscribe: vi.fn(),
    disconnect: vi.fn(),
    destroy: vi.fn(),
  });
  // Keep playing although nobody is connected
  const audioPlayer = createAudioPlayer({ behaviors: { noSubscriber: 'play' } });
  vi.spyOn(player.voiceUtils, 'join').mockResolvedValue(connection);
  await queue.connect(channel, { audioPlayer });
});

afterEach(() => {
  if (!queue.deleted) queue.delete();
  source?.kill('SIGKILL');
});

/** Play a TikTok whose yt-dlp is a program that sends `seconds` of sound, or endless sound. */
async function play(seconds) {
  const length = seconds ? `=duration=${seconds}` : '';
  source = spawn('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine${length}`, '-f', 'wav', '-']);
  const { stdout, stderr } = source;
  const kill = source.kill.bind(source);
  const ended = new Promise((resolve) => source.once('exit', resolve));
  ytdlp.exec.mockReturnValue(Object.assign(ended, { stdout, stderr, kill, on() {} }));
  const track = new Track(player, {
    title: 'A TikTok',
    url: 'https://www.tiktok.com/@a/video/123',
    duration: '0:10',
  });
  track.extractor = player.extractors.get(TikTokExtractor.identifier);
  const started = new Promise((resolve, reject) => {
    player.events.once('playerStart', resolve);
    player.events.once('playerError', (_queue, err) => reject(err));
  });
  await queue.node.play(track);
  await started;
  // Until sound has really been played
  await vi.waitFor(() => expect(queue.node.streamTime).toBeGreaterThan(200), 5000);
}

const hasEnded = () => source.exitCode !== null || source.signalCode !== null;

it.each([
  ['skipped', () => queue.node.skip()],
  ['stopped', () => queue.node.stop()],
  ['cut off because the queue is deleted', () => queue.delete()],
])('ends yt-dlp when an endless TikTok is %s', async (_name, end) => {
  await play();
  expect(hasEnded()).toBe(false);
  end();
  await vi.waitFor(() => expect(source.signalCode).toBe('SIGKILL'), 3000);
});

it('plays a TikTok to its end', async () => {
  const finished = new Promise((resolve) => player.events.once('playerFinish', resolve));
  const start = Date.now();
  await play(2);
  await finished;
  expect(Date.now() - start).toBeGreaterThan(1800);
  expect(source.exitCode).toBe(0);
});
