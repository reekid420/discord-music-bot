import { removeVoter, getVoteState } from '../utils/voteSkip.js';
import { getGuildSettings } from '../../db/database.js';

export const name = 'voiceStateUpdate';
export const once = false;

/** @type {Map<string, NodeJS.Timeout>} guildId → pending auto-leave timer */
const autoLeaveTimers = new Map();

const DEFAULT_AUTO_LEAVE_S = 300;

/**
 * Handles voice state changes for:
 * 1. Vote-skip: remove votes when users leave VC
 * 2. Auto-leave: leave after the guild's auto_leave_s when the bot is alone.
 *    Checked on every change, so it also covers the bot being moved.
 */
export async function execute(oldState, newState) {
  const client = oldState.client || newState.client;
  const guild = oldState.guild || newState.guild;
  const guildId = guild.id;
  const botVC = guild.members.cache.get(client.user.id)?.voice?.channel || null;

  checkAutoLeave(client, guild);

  // Everything below only concerns users leaving a channel
  const leftChannel =
    oldState.channel && (!newState.channel || oldState.channelId !== newState.channelId);
  if (!leftChannel) return;

  const userId = oldState.member?.id;
  if (!userId || oldState.member?.user?.bot) return;

  // ─── Vote-skip: drop the leaver's vote ───
  if (getVoteState(guildId) && botVC) {
    const threshold = getGuildSettings(guildId)?.vote_threshold || 0.51;
    const queue = client.player?.queues?.get(guildId);

    removeVoter(guildId, userId, botVC, threshold, () => {
      if (!queue?.currentTrack) return;
      queue.node.skip();
      const textChannel = queue.metadata?.channel;
      if (textChannel) {
        textChannel
          .send('⏭️ Vote-skip threshold met (voter left). Skipping...')
          .catch((err) => console.error(`[Voice] Could not send skip notice: ${err.message}`));
      }
    });
  }
}

/**
 * Start the auto-leave countdown if the bot is alone in its channel, or cancel
 * it if someone is there. A countdown that is already running keeps going.
 * @param {import('discord.js').Client} client
 * @param {import('discord.js').Guild} guild
 */
export function checkAutoLeave(client, guild) {
  if (!isAlone(client, guild)) return cancelAutoLeave(guild.id);
  if (autoLeaveTimers.has(guild.id)) return;

  const delayS = autoLeaveSeconds(guild.id);
  if (delayS <= 0) return; // auto-leave disabled

  console.log(`[Voice] VC empty in ${guild.name} — leaving in ${delayS}s`);
  const timer = setTimeout(() => {
    autoLeaveTimers.delete(guild.id);
    // Re-check: the channel or the setting may have changed during the wait
    if (!isAlone(client, guild) || autoLeaveSeconds(guild.id) <= 0) return;

    const queue = client.player?.queues?.get(guild.id);
    if (queue) {
      queue.delete();
      console.log(`[Voice] Auto-left empty VC in ${guild.name} after ${delayS}s`);
    }
  }, delayS * 1000);
  timer.unref();
  autoLeaveTimers.set(guild.id, timer);
}

function isAlone(client, guild) {
  const channel = guild.members.cache.get(client.user?.id)?.voice?.channel;
  return !!channel && channel.members.filter((m) => !m.user.bot).size === 0;
}

function autoLeaveSeconds(guildId) {
  return getGuildSettings(guildId)?.auto_leave_s ?? DEFAULT_AUTO_LEAVE_S;
}

function cancelAutoLeave(guildId) {
  const timer = autoLeaveTimers.get(guildId);
  if (timer) {
    clearTimeout(timer);
    autoLeaveTimers.delete(guildId);
  }
}
