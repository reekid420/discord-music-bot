import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import youtubeDl from 'youtube-dl-exec';
import { NotMediaError, checkFile } from './mediaCheck.js';
import { fetchLink } from './webFile.js';

const MAX_MINUTES = 15;
const MAX_VIDEO_SIZE = 720;
const TIME_LIMIT_MS = 5 * 60_000;
const SIZE_CHECK_MS = 1000;
const MAX_DOWNLOADS = 2;
const AUDIO_FORMATS = new Set(['mp3', 'wav', 'flac', 'aac', 'ogg']);

/** Sites with their own yt-dlp code. `envName` names the setting with the site's cookie file. */
const KNOWN_SITES = [
  {
    hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
    envName: 'YOUTUBE_COOKIES_FILE',
    flags: { jsRuntimes: 'node' },
  },
  { hosts: ['tiktok.com'], envName: 'TIKTOK_COOKIES_FILE' },
  { hosts: ['soundcloud.com'] },
];

/** A refusal that can be shown to users as it is. */
export class ExtractError extends Error {}

/** @type {Set<string>} */
const downloading = new Set();

/**
 * Take one of the two places for downloads. Each person can have one.
 *
 * @param {string} userId
 * @returns {() => void} Gives the place back
 */
export function takePlace(userId) {
  if (downloading.has(userId)) {
    throw new ExtractError('You already have a download running. Try again when it is done.');
  }
  if (downloading.size >= MAX_DOWNLOADS) {
    throw new ExtractError('Two downloads are already running. Try again in a few minutes.');
  }
  downloading.add(userId);
  return () => downloading.delete(userId);
}

export const isAudioFormat = (format) => AUDIO_FORMATS.has(format);

/** yt-dlp flags for one site. Its cookies are never given to another site. */
function siteFlags(link) {
  const { hostname } = new URL(link);
  const site = KNOWN_SITES.find(({ hosts }) =>
    hosts.some((host) => hostname === host || hostname.endsWith(`.${host}`))
  );
  if (!site) return {};
  const cookies = site.envName && process.env[site.envName];
  return { useExtractors: 'default,-generic', ...site.flags, ...(cookies && { cookies }) };
}

function tooLarge(maxBytes, format) {
  const hint = ['mp3', 'aac', 'ogg'].includes(format)
    ? ''
    : '\nTry again with an audio format such as `mp3` or `aac` to get a much smaller file.';
  const limit = Math.floor(maxBytes / 1024 / 1024);
  return new ExtractError(`The file is too large. I can send at most ${limit} MB here.${hint}`);
}

const tooLong = () =>
  new ExtractError(`That is longer than ${MAX_MINUTES} minutes, which is the most I can download.`);

/** @param {number} size  The shorter side, so that upright videos count the same */
function checkVideoSize(size) {
  if (size > MAX_VIDEO_SIZE) {
    throw new ExtractError(
      `I can only send video up to ${MAX_VIDEO_SIZE}p, and this has no such version.`
    );
  }
}

async function folderBytes(dir) {
  const names = await readdir(dir);
  const sizes = await Promise.all(
    names.map((name) =>
      stat(join(dir, name)).then(
        ({ size }) => size,
        () => 0 // yt-dlp has just renamed or removed it
      )
    )
  );
  return sizes.reduce((sum, size) => sum + size, 0);
}

/**
 * Run yt-dlp. When `signal` aborts, it ends together with everything it started.
 *
 * @returns {Promise<string>} The end of its output
 */
function runYtdlp(link, flags, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    // A process group of its own, so that its ffmpeg can be ended with it.
    const child = spawn(
      youtubeDl.constants.YOUTUBE_DL_PATH,
      [...youtubeDl.args(flags), '--', link],
      { detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let output = '';
    let errors = '';
    child.stdout.setEncoding('utf8').on('data', (text) => {
      output = (output + text).slice(-100_000);
    });
    child.stderr.setEncoding('utf8').on('data', (text) => (errors = (errors + text).slice(-2000)));

    const endAll = () => {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // everything has ended already
      }
    };
    signal.addEventListener('abort', endAll);
    child.once('error', (err) => {
      signal.removeEventListener('abort', endAll);
      reject(err);
    });
    child.once('close', (code) => {
      signal.removeEventListener('abort', endAll);
      if (signal.aborted) reject(signal.reason);
      else if (code === 0) resolve(output);
      else reject(new Error(`yt-dlp: ${errors.trim() || `exit code ${code}`}`));
    });
  });
}

async function readDetails(link, flags, signal) {
  const fields = 'title,duration,is_live,live_status,width,height';
  const output = await runYtdlp(link, { ...flags, print: `%(.{${fields}})j` }, signal);
  const details = JSON.parse(output.trim().split('\n')[0]);
  if (details.is_live || ['is_live', 'is_upcoming'].includes(details.live_status)) {
    throw new ExtractError("I can't download livestreams.");
  }
  if (details.duration > MAX_MINUTES * 60) throw tooLong();
  return details;
}

/**
 * Download a link to a file, verify the file and hand it to `use`. No file is left afterwards,
 * whatever happens.
 *
 * @template T
 * @param {string} link  From `parseHttpUrl`
 * @param {{ format: string, maxBytes: number, timeLimitMs?: number }} options
 * @param {(file: { path: string, title: string, extension: string }) => Promise<T>} use
 * @returns {Promise<T>}
 */
export async function withDownload(link, { format, maxBytes, timeLimitMs = TIME_LIMIT_MS }, use) {
  const dir = await mkdtemp(join(tmpdir(), 'miyabi-extract-'));
  const stop = new AbortController();
  const timer = setTimeout(
    () => stop.abort(new ExtractError('The download took too long, so I stopped it.')),
    timeLimitMs
  );
  // A server does not have to say how much it sends. Video, sound and both joined need this much.
  const sizeTimer = setInterval(async () => {
    const size = await folderBytes(dir).catch(() => 0);
    if (size > maxBytes * 4) stop.abort(tooLarge(maxBytes, format));
  }, SIZE_CHECK_MS);

  try {
    let page = link;
    if (new URL(link).hostname === 'on.soundcloud.com') {
      // yt-dlp opens these short links only with its code for unknown sites.
      const { url, response } = await fetchLink(link);
      response.destroy();
      page = url.href;
    }

    const isAudio = isAudioFormat(format);
    const flags = {
      ...siteFlags(page),
      ignoreConfig: true,
      noWarnings: true,
      noPlaylist: true,
      playlistItems: '1',
      format: isAudio ? 'bestaudio/best' : 'bestvideo+bestaudio/best',
      ...(!isAudio && { formatSort: `res:${MAX_VIDEO_SIZE}` }),
    };
    const details = await readDetails(page, flags, stop.signal);
    if (!isAudio) checkVideoSize(Math.min(details.width || 0, details.height || 0));

    const output = await runYtdlp(
      page,
      {
        ...flags,
        output: join(dir, 'file.%(ext)s'),
        maxFilesize: maxBytes,
        ...(process.env.FFMPEG_BIN && { ffmpegLocation: process.env.FFMPEG_BIN }),
        ...(isAudio
          ? {
              extractAudio: true,
              audioFormat: format === 'ogg' ? 'vorbis' : format,
              audioQuality: 0, // best
            }
          : { mergeOutputFormat: format }),
      },
      stop.signal
    );

    const name = (await readdir(dir)).find((file) => /^file\.[^.]+$/.test(file));
    if (!name) {
      if (output.includes('larger than max-filesize')) throw tooLarge(maxBytes, format);
      throw new Error('yt-dlp left no file');
    }
    const path = join(dir, name);
    if ((await stat(path)).size > maxBytes) throw tooLarge(maxBytes, format);

    const info = await checkFile(path, { silentVideo: !isAudio });
    if (!details.duration && info.durationS > MAX_MINUTES * 60) throw tooLong();
    if (!isAudio) checkVideoSize(info.videoSize);
    clearTimeout(timer);

    const title = String(details.title || info.title || new URL(page).hostname).slice(0, 200);
    return await use({ path, title, extension: extname(name).slice(1) });
  } catch (err) {
    // The reason is for the log only.
    if (err instanceof NotMediaError) throw new ExtractError(err.message, { cause: err });
    throw err;
  } finally {
    clearTimeout(timer);
    clearInterval(sizeTimer);
    await rm(dir, { recursive: true, force: true });
  }
}
