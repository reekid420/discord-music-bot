import { clearInterruptedMark, getInterruptedSnapshots } from '../../db/database.js';
import { restoreSnapshot } from '../utils/queuePersist.js';
import { wasRequested } from '../utils/voiceClaim.js';
import { sendNotice } from './playbackGuard.js';
import { YoutubeDlpExtractor } from './YoutubeDlpExtractor.js';

/**
 * Continues the queues that were playing when the bot went down. A person who
 * asks for music first wins, and a queue that is left alone stays for /replay.
 */

// Long enough for an update, a reboot or a short Discord outage. After that,
// people have moved on, and music that starts by itself would surprise them.
const MAX_AGE_S = 15 * 60;

/** @returns {string | null} why a queue is not resumed, or null to go ahead */
function findObstacle(client, { guildId, savedAt, snapshot }) {
  if (wasRequested(guildId) || client.player.queues.get(guildId)) return 'someone was first';
  if (Date.now() / 1000 - savedAt > MAX_AGE_S) return 'it is too old';

  const vc = client.guilds.cache.get(guildId)?.channels.cache.get(snapshot.voiceChannelId);
  if (!vc?.isVoiceBased()) return 'the voice channel is gone';
  // Discord may still show the bot in there, which can make the channel full
  const canJoin = vc.joinable || vc.members.has(client.user.id);
  if (!canJoin || vc.speakable === false) return 'the bot may not join or speak';
  if (!vc.members.some((member) => !member.user.bot)) return 'nobody is in the voice channel';
  return null;
}

/** Get the address first, so the queue is taken only shortly before the sound starts. */
async function prepare(player, url) {
  const youtube = player.extractors.get(YoutubeDlpExtractor.identifier);
  if (!url || !(await youtube?.validate(url))) return;
  // Playing the track reports the problem if it stays
  await youtube.loadAddress(url).catch(() => {});
}

async function resumeQueue(client, saved) {
  const { guildId, snapshot } = saved;
  const { player } = client;
  let obstacle = findObstacle(client, saved);
  if (!obstacle) {
    clearInterruptedMark(guildId); // not again if this brings the bot down
    await prepare(player, snapshot.current?.soundUrl ?? snapshot.current?.url);
    obstacle = findObstacle(client, saved); // may have changed meanwhile
  }
  if (obstacle) {
    console.log(`[Resume] Did not resume ${guildId}: ${obstacle}`);
    return;
  }

  const guild = client.guilds.cache.get(guildId);
  const { added } = await restoreSnapshot(
    player,
    guild.channels.cache.get(snapshot.voiceChannelId),
    snapshot,
    {
      metadata: {
        channel: client.channels.cache.get(snapshot.textChannelId),
        guild,
        resumed: { soundSince: Infinity },
      },
      repeatMode: snapshot.repeatMode,
      isWanted: () => !wasRequested(guildId),
    }
  );
  console.log(`[Resume] Queued ${added} tracks in ${guild.name}`);
}

/**
 * Call once after login.
 * @param {import('discord.js').Client} client
 */
export async function resumeQueues(client) {
  await Promise.all(
    getInterruptedSnapshots().map((saved) =>
      resumeQueue(client, saved).catch((err) =>
        console.error(`[Resume] Could not resume ${saved.guildId}: ${err.message}`)
      )
    )
  );
}

/** Say so once a resumed queue has sound. Call when a track starts. */
export function announceResume(queue, track) {
  const { resumed } = queue.metadata ?? {};
  if (resumed?.soundSince !== Infinity) return;
  resumed.soundSince = Date.now();
  sendNotice(queue, `▶️ Back after a restart. Continuing with **${track.title}**.`);
}
