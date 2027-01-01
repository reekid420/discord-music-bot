/**
 * Format milliseconds into MM:SS or HH:MM:SS string.
 * @param {number} ms
 * @returns {string}
 */
export function formatDuration(ms) {
  if (!ms || ms <= 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Create a text-based progress bar.
 * @param {number} current - Current position in ms
 * @param {number} total - Total duration in ms
 * @param {number} length - Bar character length
 * @returns {string}
 */
export function progressBar(current, total, length = 20) {
  if (!total || total <= 0) return '▬'.repeat(length);
  const progress = Math.round((current / total) * length);
  const bar =
    '▬'.repeat(Math.max(0, progress)) + '🔘' + '▬'.repeat(Math.max(0, length - progress - 1));
  return bar;
}

/**
 * Truncate text to a max length with ellipsis.
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
export function truncate(text, max = 50) {
  if (!text) return '';
  if (text.length <= max) return text;
  // Discord refuses half an emoji
  return text.slice(0, max - 3).replace(/[\uD800-\uDBFF]$/, '') + '...';
}

/**
 * Normalize a media URL for Discord embeds. YouTube sometimes returns
 * protocol-relative URLs (e.g. "//yt3.ggpht.com/...") which discord.js
 * rejects; prefix them so setThumbnail doesn't throw. Anything that is not
 * an http(s) address becomes null.
 * @param {string|undefined|null} url
 * @returns {string|null}
 */
export function safeEmbedUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const full = url.startsWith('//') ? `https:${url}` : url;
  try {
    return ['http:', 'https:'].includes(new URL(full).protocol) ? full : null;
  } catch {
    return null;
  }
}
