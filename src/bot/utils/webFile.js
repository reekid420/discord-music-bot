import { createWriteStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  NotMediaError,
  allOf,
  detectKind,
  hidesLength,
  needsSeeking,
  readHead,
  scan,
} from './mediaCheck.js';

const MAX_REDIRECTS = 5;
const ANSWER_TIMEOUT_MS = 15_000;
const MAX_BYTES = 1024 * 1024 * 1024;
// For the files that must be complete before they can play.
const MAX_SAVED_BYTES = 200 * 1024 * 1024;
// For the files that are complete only to learn how long they are.
const MAX_SAVED_FOR_LENGTH_BYTES = 30 * 1024 * 1024;
const SAVE_TIMEOUT_MS = 60_000;

/** One GET request, without following redirects. */
function get(url, headers) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`redirected to ${url.protocol}`);
  }
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      agent: false,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; DJ Miyabi)',
        accept: '*/*',
        'accept-encoding': 'identity',
        ...headers,
      },
    });
    const timer = setTimeout(
      () => request.destroy(new Error('no answer in time')),
      ANSWER_TIMEOUT_MS
    );
    request.on('error', reject);
    request.once('close', () => clearTimeout(timer));
    request.once('response', (response) => {
      clearTimeout(timer);
      response.on('error', () => {}); // whoever reads the body sees it end
      resolve(response);
    });
  });
}

/**
 * GET an http(s) link, following at most five redirects.
 *
 * @param {string} link
 * @param {Record<string, string>} [headers]
 */
export async function fetchLink(link, headers = {}) {
  let url = new URL(link);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await get(url, headers);
    const { location } = response.headers;
    if (![301, 302, 303, 307, 308].includes(response.statusCode) || !location) {
      return { url, response };
    }
    response.destroy();
    url = new URL(location, url);
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects`);
}

function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The name a server gives a file, otherwise the last part of its address. */
function fileName(url, disposition = '') {
  const given =
    /filename\*=[^']*'[^']*'([^;]+)/i.exec(disposition) ??
    /filename="([^"]+)"/i.exec(disposition) ??
    /filename=([^;]+)/i.exec(disposition);
  return decode(given?.[1].trim() ?? url.pathname.split('/').filter(Boolean).pop() ?? '');
}

/** Save a body to a file that has no name any more, so nothing is left to clean up. */
async function saveBody(started) {
  const dir = await mkdtemp(join(tmpdir(), 'miyabi-play-'));
  const handles = [];
  try {
    const path = join(dir, 'file');
    let size = 0;
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length;
        done(size > MAX_SAVED_BYTES ? new Error('too big to save') : null, chunk);
      },
    });
    await pipeline(allOf(started), limit, createWriteStream(path, { mode: 0o600 }), {
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
    });
    // Each reader needs its own position in the file.
    handles.push(await open(path, 'r'), await open(path, 'r'));
    return handles;
  } catch (err) {
    await Promise.all(handles.map((handle) => handle.close()));
    throw err;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Open a link and verify that it is audio or video, before anything else sees its contents.
 *
 * @param {string} link
 * @returns {Promise<{
 *   url: URL,
 *   name: string,
 *   kind: import('./mediaCheck.js').MediaKind,
 *   info: Awaited<ReturnType<typeof scan>>,
 *   length: number | null,
 *   etag: string | undefined,
 *   started: import('./mediaCheck.js').StartedStream,
 *   file: import('node:fs/promises').FileHandle | null,
 *   close: () => Promise<void>,
 * }>} The data is in `started`, or in `file` when ffmpeg has to seek. `length` is null for radio.
 *   Call `close` in the end.
 */
export async function openWebFile(link) {
  const { url, response: body } = await fetchLink(link);
  let file = null;
  const close = async () => {
    body.destroy();
    await file?.close();
  };
  try {
    if (body.statusCode !== 200) throw new NotMediaError(`HTTP ${body.statusCode}`);
    const length = Number(body.headers['content-length']) || null;
    if (length > MAX_BYTES) throw new NotMediaError(`${length} bytes is too big`);

    const name = fileName(url, body.headers['content-disposition']);
    // A missing content type counts as an unknown one.
    const [type] = (body.headers['content-type'] || 'application/octet-stream').split(';');
    const started = await readHead(body);
    const { head } = started;
    const kind = detectKind({ name, type: type.trim().toLowerCase(), head, live: !length });

    let info;
    const saveForLength = hidesLength(kind) && length && length <= MAX_SAVED_FOR_LENGTH_BYTES;
    if (saveForLength || needsSeeking(kind, head)) {
      if (length > MAX_SAVED_BYTES) throw new NotMediaError(`${length} bytes is too big to save`);
      const [first, second] = await saveBody(started);
      file = second;
      info = await scan(kind, first).finally(() => first.close());
    } else {
      info = await scan(kind, started);
      if (!info.durationS && length && info.bitRate) info.durationS = (length * 8) / info.bitRate;
    }
    return { url, name, kind, info, length, etag: body.headers.etag, started, file, close };
  } catch (err) {
    await close();
    throw err;
  }
}
