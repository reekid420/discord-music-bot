import { Player } from 'discord-player';
import {
  AttachmentExtractor,
  DefaultExtractors,
  SoundCloudExtractor,
  SpotifyExtractor,
  AppleMusicExtractor,
} from '@discord-player/extractor';
import { ENCRYPTED_SONG, SoundCloudOpenExtractor } from './SoundCloudOpenExtractor.js';
import { SpotifyLinkExtractor } from './SpotifyLinkExtractor.js';
import { TikTokExtractor } from './TikTokExtractor.js';
import { writeVerboseLog } from '../utils/logger.js';
import { YoutubeDlpExtractor } from './YoutubeDlpExtractor.js';
import { WebFileExtractor } from './WebFileExtractor.js';
import {
  captureQueueSnapshot,
  clearQueueSnapshot,
  keepForReplay,
  savePlayingQueues,
} from '../utils/queuePersist.js';
import { serializeTrack } from '../utils/trackDto.js';
import { clearVotes } from '../utils/voteSkip.js';
import { checkAutoLeave } from '../events/voiceStateUpdate.js';
import { AppleMusicLinkExtractor } from './AppleMusicLinkExtractor.js';
import { announceResume } from './autoResume.js';
import { createHlsTimeout } from './hlsTimeout.js';
import { needsOriginal, prepareOriginal, soundUrl } from './originalAudio.js';
import { createPrefetcher } from './prefetch.js';
import { createPlaybackGuard, sendNotice } from './playbackGuard.js';

/** Our versions of extractors from the library */
const REPLACEMENTS = new Map([
  [SoundCloudExtractor, SoundCloudOpenExtractor],
  [SpotifyExtractor, SpotifyLinkExtractor],
  [AppleMusicExtractor, AppleMusicLinkExtractor],
]);

const SAVE_INTERVAL_MS = 15_000;

/** Voice did not become ready within the library's connection timeout. */
function isVoiceTimeout(queue, error) {
  return error?.name === 'AbortError' && queue.connection?.state.status !== 'ready';
}

/**
 * Set up the discord-player instance with all extractors.
 * @param {import('discord.js').Client} client
 * @returns {Player}
 */
export async function setupPlayer(client) {
  const player = new Player(client, {
    skipFFmpeg: false,
    // It hands out the same Track again, with the first requester's name.
    // The extractors keep their own lookups instead.
    queryCache: null,
  });

  // Register default extractors (SoundCloud, Spotify bridge, etc.)
  await player.extractors.loadMulti(
    DefaultExtractors.filter((ext) => ext !== AttachmentExtractor).map(
      (ext) => REPLACEMENTS.get(ext) ?? ext
    )
  );

  const soundcloud = player.extractors.get(SoundCloudExtractor.identifier);

  // Uploads, and links to files, which are verified before they play
  await player.extractors.register(WebFileExtractor, {});

  // Register custom TikTok extractor
  await player.extractors.register(TikTokExtractor, {});

  // YouTube via yt-dlp (youtube-dl-exec). Replaces discord-player-youtubei:
  // youtubei.js stream URLs fail to play (silent fall-through, no audio), while
  // yt-dlp's URLs verified working from this host (curl 200 on googlevideo).
  const youtube = await player.extractors.register(YoutubeDlpExtractor, {});

  console.log('[Player] All extractors registered');

  // ─── Player Events ───
  player.on('debug', (message) => {
    writeVerboseLog('Player:Debug', message);
  });

  const guard = createPlaybackGuard({
    // The address may be the cause, so the next attempt gets a fresh one
    onFailure: (track) => youtube?.forgetAddress(soundUrl(track)),
    addressKind: (track) => youtube?.addressKind(soundUrl(track)),
    reasonFor: (track) => (soundcloud?.isEncrypted(track) ? ENCRYPTED_SONG : null),
  });
  const prefetchNext = createPrefetcher(async (track) => {
    if (needsOriginal(track)) return prepareOriginal(player, track);
    const { url } = track;
    if (await youtube?.validate(url)) await youtube.loadAddress(url);
  });

  if (youtube) {
    const watchHls = createHlsTimeout(youtube);
    player.events.on('willPlayTrack', (queue, track, config, done) => {
      watchHls(queue, track, config.playerConfig);
      done(); // discord-player waits for this
    });
  }
  player.events.on('playerTrigger', (queue) => guard.onTrigger(queue));
  player.events.on('playerFinish', (queue, track) => guard.onFinish(queue, track));

  player.events.on('playerStart', (queue, track) => {
    clearVotes(queue.guild.id);
    if (guard.onStart(queue, track)) return;
    announceResume(queue, track); // before saving, which depends on it
    checkAutoLeave(client, queue.guild);
    console.log(`[Player] Now playing: ${track.title} in ${queue.guild.name}`);
    captureQueueSnapshot(queue.guild.id);
    prefetchNext(queue);
    client.emit('playerTrackStart', queue.guild.id, serializeTrack(track), queue);
  });

  // A paused queue is not resumed after a restart, so save the change at once.
  // Not on playerResume: stopping a paused queue emits it with the tracks gone.
  player.events.on('playerPause', (queue) => captureQueueSnapshot(queue.guild.id));

  player.events.on('audioTrackAdd', (queue, track) => {
    console.log(`[Player] Track added: ${track.title}`);
    captureQueueSnapshot(queue.guild.id);
    prefetchNext(queue);
    client.emit('playerQueueUpdate', queue.guild.id, queue);
  });

  player.events.on('audioTracksAdd', (queue, tracks) => {
    console.log(`[Player] ${tracks.length} tracks added to queue`);
    captureQueueSnapshot(queue.guild.id);
    prefetchNext(queue);
    client.emit('playerQueueUpdate', queue.guild.id, queue);
  });

  // Someone removed, moved or shuffled tracks. Who emits this also tells the pages.
  client.on('playerQueueEdited', (queue) => {
    captureQueueSnapshot(queue.guild.id);
    prefetchNext(queue);
  });

  player.events.on('playerSkip', (queue, track, reason) => {
    guard.onSkip(queue, track, reason);
    if (reason === 'ERR_NO_STREAM') {
      console.error(`[Player] Track skipped (error: ${reason}): ${track.title}`);
    } else {
      console.log(`[Player] Track skipped (${reason}): ${track.title}`);
      captureQueueSnapshot(queue.guild.id);
    }
    client.emit('playerQueueUpdate', queue.guild.id, queue);
  });

  // Every way of leaving (stop, kick, auto-leave, voice timeout) deletes the queue.
  player.events.on('queueDelete', (queue) => {
    console.log(`[Player] Left ${queue.guild.name}`);
    keepForReplay(queue.guild.id);
    clearVotes(queue.guild.id);
    client.emit('playerDisconnect', queue.guild.id);
  });

  player.events.on('emptyQueue', (queue) => {
    console.log(`[Player] Queue empty in ${queue.guild.name}`);
    // Queue finished naturally — drop the snapshot so /replay doesn't
    // resurrect a finished queue. (Manual /stop and a failed track keep it.)
    if (guard.lastTrackFailed(queue)) keepForReplay(queue.guild.id);
    else clearQueueSnapshot(queue.guild.id);
    client.emit('playerQueueUpdate', queue.guild.id, queue);
  });

  // Stream-level errors — these are the key errors that cause "instant queue empty"
  player.events.on('playerError', (queue, error) => {
    writeVerboseLog('PlayerEvent:playerError', `Stream error: ${error.stack || error}`);
    console.error(`[Player] Stream error in ${queue.guild.name}: ${error.message}`);
  });

  player.events.on('error', (queue, error) => {
    if (isVoiceTimeout(queue, error)) {
      console.error(`[Player] Could not connect to voice in ${queue.guild.name}`);
      sendNotice(queue, "⚠️ Couldn't connect to the voice channel. Try /play again.");
      queue.delete(); // otherwise later tracks only queue up behind this one
      return;
    }
    writeVerboseLog('PlayerEvent:error', `General error: ${error.stack || error}`);
    console.error(`[Player] General error in ${queue.guild?.name ?? 'unknown'}:`, error.message);
  });

  setInterval(() => savePlayingQueues(player), SAVE_INTERVAL_MS).unref();

  return player;
}
