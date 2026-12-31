import youtubeDl from 'youtube-dl-exec';

const SEARCH_RE = /^ytsearch\d{1,2}:/;

// A domain followed by a slash, e.g. "youtube.com/watch?v=..." pasted without a scheme.
const BARE_DOMAIN_RE = /^(?:[a-z\d][a-z\d-]*\.)+[a-z][a-z\d-]*\//i;

/**
 * Parse text as a web link. A missing scheme is treated as https.
 *
 * @param {unknown} input
 * @returns {string | null} The normalized link, or null if the text is not an http(s) link
 */
export function parseHttpUrl(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;

  try {
    const url = new URL(BARE_DOMAIN_RE.test(text) ? `https://${text}` : text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * @param {unknown} target
 * @returns {string} A `ytsearchN:` query as given, or a normalized link
 */
function checkTarget(target) {
  if (typeof target === 'string' && SEARCH_RE.test(target)) return target;
  const link = parseHttpUrl(target);
  if (!link) throw new Error('Not a link yt-dlp may open');
  return link;
}

// SIGKILL, so that a process stuck on the network cannot outlive its timeout.
const spawnOptions = (timeoutMs) => ({ timeout: timeoutMs, killSignal: 'SIGKILL' });

/**
 * Run yt-dlp to completion, for metadata and downloads.
 *
 * @param {string} target  An http(s) link or a `ytsearchN:` query
 * @param {Record<string, any>} [flags]
 * @param {{ timeoutMs?: number }} [options]  `timeoutMs` ends the process after that long
 * @returns {Promise<any>} Parsed JSON when yt-dlp prints JSON, otherwise its output
 */
export async function runYtdlp(target, flags, { timeoutMs } = {}) {
  const checked = checkTarget(target);
  if (!timeoutMs) return youtubeDl(checked, flags);

  try {
    return await youtubeDl(checked, flags, spawnOptions(timeoutMs));
  } catch (err) {
    if (err?.killed) throw new Error(`yt-dlp timed out after ${timeoutMs / 1000}s`, { cause: err });
    throw err;
  }
}

/**
 * Start yt-dlp and return the child process, for streaming. The return value is
 * also a promise that rejects when yt-dlp fails, so callers must handle that.
 *
 * @param {string} target  An http(s) link or a `ytsearchN:` query
 * @param {Record<string, any>} [flags]
 * @param {{ timeoutMs?: number }} [options]  `timeoutMs` ends the process after that long
 */
export function spawnYtdlp(target, flags, { timeoutMs } = {}) {
  const checked = checkTarget(target);
  if (!timeoutMs) return youtubeDl.exec(checked, flags);
  return youtubeDl.exec(checked, flags, spawnOptions(timeoutMs));
}
