/**
 * Shared client-side state and tiny DOM helpers.
 */

export const state = {
  socket: null,
  currentGuildId: null,
  playerState: { active: false },
  playerRevision: 0, // goes up with every change to playerState
  queueRevision: 0, // goes up with every queue the server sends
  progressInterval: null,
  scrubberDragging: false,
  currentPlaylistId: null,
};

export const $ = (sel) => document.querySelector(sel);
export const $$ = (sel) => document.querySelectorAll(sel);

export function escapeHtml(str) {
  if (!str) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

export function formatMs(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const pad = (n) => String(n).padStart(2, '0');
  if (m < 60) return `${m}:${pad(s % 60)}`;
  return `${Math.floor(m / 60)}:${pad(m % 60)}:${pad(s % 60)}`;
}

/** Playback position after `sinceMs` more of playing. `total` is 0 when it is not known. */
export function positionAfter({ current, total }, sinceMs) {
  const position = current + sinceMs;
  return total ? Math.min(position, total) : position;
}

/** Whether the current track can be seeked: not a livestream, and of known length. */
export function canSeek({ active, isLive, progress }) {
  return Boolean(active && !isLive && progress?.total);
}

/** How far along a bar a pointer is, from 0 to 1. */
export function fractionAlong(clientX, { left, width }) {
  if (!width) return 0;
  return Math.max(0, Math.min(1, (clientX - left) / width));
}

/** The server to open: the one chosen last time if the bot is still in it, else the first. */
export function pickGuild(guilds, rememberedId) {
  return guilds.find((g) => g.id === rememberedId)?.id ?? guilds[0]?.id ?? null;
}

const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'];
const SOUNDCLOUD_HOSTS = ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'];
const SPOTIFY_HOSTS = ['open.spotify.com', 'embed.spotify.com'];

/**
 * Whether a query is a link to a playlist, mix or album on YouTube, SoundCloud or Spotify.
 * The bot has a copy in src/bot/utils/urlHelpers.js. Change both.
 */
export function isPlaylistUrl(query) {
  let url;
  try {
    url = new URL(query);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(url.protocol)) return false;
  if (YOUTUBE_HOSTS.includes(url.hostname)) return url.searchParams.has('list');
  if (SOUNDCLOUD_HOSTS.includes(url.hostname)) return /^\/[\w-]+\/sets\/[\w-]/.test(url.pathname);
  if (SPOTIFY_HOSTS.includes(url.hostname)) {
    return /^\/(intl-[a-z]+\/)?(playlist|album)\/\w/i.test(url.pathname);
  }
  return false;
}

/** What the page says after importing a playlist or album. `total` counts the tracks found. */
export function importResultText({ added, skipped, total, cut, playlistTitle }) {
  // Spotify titles can contain line breaks
  const title = playlistTitle?.replace(/\s+/g, ' ').trim();
  const from = title ? `"${title}"` : 'that link';
  let text = `Added ${added} ${added === 1 ? 'track' : 'tracks'} from ${from}.`;
  if (skipped) text += ` Skipped ${skipped} already in this playlist.`;
  if (cut) text += ` Left out the last ${cut}: only the first ${total - cut} of ${total} are read.`;
  return text;
}
