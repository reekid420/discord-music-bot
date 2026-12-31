import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { open } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const HEAD_BYTES = 16 * 1024;
const READ_TIMEOUT_MS = 15_000;
const PROBE_TIMEOUT_MS = 15_000;
// Large cover art comes before the sound, but a false label could ask for much more.
const MAX_SCAN_BYTES = 24 * 1024 * 1024;

/** The file is not what it says it is. The message may be shown to users, `reason` is for the log. */
export class NotMediaError extends Error {
  /** @param {string} reason */
  constructor(reason) {
    super("That link isn't a real audio or video file.");
    this.name = 'NotMediaError';
    this.reason = reason;
  }
}

/**
 * @typedef {object} MediaKind
 * @property {string} demuxer  ffmpeg's name for the format, so that it never has to guess
 * @property {string[]} extensions
 * @property {string[]} types  Content types, without parameters
 */

/** @type {Record<string, MediaKind>} */
const KINDS = {
  mp3: {
    demuxer: 'mp3',
    extensions: ['mp3'],
    types: ['audio/mpeg', 'audio/mp3', 'audio/mpeg3', 'audio/x-mp3', 'audio/x-mpeg'],
  },
  aac: {
    demuxer: 'aac',
    extensions: ['aac'],
    types: ['audio/aac', 'audio/aacp', 'audio/x-aac', 'audio/x-hx-aac-adts'],
  },
  mp4: {
    demuxer: 'mov',
    extensions: ['m4a', 'm4b', 'mp4', 'm4v', 'mov'],
    types: ['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'video/mp4', 'video/x-m4v', 'video/quicktime'],
  },
  ogg: {
    demuxer: 'ogg',
    extensions: ['ogg', 'oga', 'opus', 'ogv'],
    types: ['audio/ogg', 'audio/opus', 'audio/vorbis', 'video/ogg', 'application/ogg'],
  },
  flac: { demuxer: 'flac', extensions: ['flac'], types: ['audio/flac', 'audio/x-flac'] },
  wav: {
    demuxer: 'wav',
    extensions: ['wav'],
    types: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'],
  },
  matroska: {
    demuxer: 'matroska',
    extensions: ['webm', 'mkv', 'mka'],
    types: ['audio/webm', 'video/webm', 'audio/x-matroska', 'video/x-matroska', 'video/matroska'],
  },
};

const MP3_BITRATES = {
  1: [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

/** @returns {number} Length of the MP3 frame that starts at `at`, or 0 */
function mp3Frame(data, at) {
  if (at + 4 > data.length || data[at] !== 0xff || (data[at + 1] & 0xe6) !== 0xe2) return 0;
  const version = (data[at + 1] >> 3) & 3; // 3 is MPEG 1, 2 is MPEG 2, 0 is MPEG 2.5
  const bitrate = MP3_BITRATES[version === 3 ? 1 : 2][(data[at + 2] >> 4) - 1];
  const rate = [44100, 48000, 32000][(data[at + 2] >> 2) & 3];
  if (version === 1 || !bitrate || !rate) return 0;
  const sampleRate = rate / { 3: 1, 2: 2, 0: 4 }[version];
  const padding = (data[at + 2] >> 1) & 1;
  return Math.floor(((version === 3 ? 144 : 72) * bitrate * 1000) / sampleRate) + padding;
}

/** @returns {number} Length of the AAC frame that starts at `at`, or 0 */
function aacFrame(data, at) {
  if (at + 7 > data.length || data[at] !== 0xff || (data[at + 1] & 0xf6) !== 0xf0) return 0;
  const length = ((data[at + 3] & 3) << 11) | (data[at + 4] << 3) | (data[at + 5] >> 5);
  return length > 7 ? length : 0;
}

/** MP3 and AAC have no signature, so look for a frame that is followed by another one. */
function startsWithFrames(data, frame, anywhere) {
  for (let at = 0; at < data.length; at++) {
    const length = frame(data, at);
    if (length && frame(data, at + length)) return true;
    // Some files start with empty bytes, and radio can start in the middle of a frame.
    if (!anywhere && data[at] !== 0) return false;
  }
  return false;
}

/**
 * @param {Buffer} head  The first bytes
 * @param {boolean} live  True for radio, which has no fixed start
 * @returns {string[]} The kinds these bytes can be
 */
function kindsFromBytes(head, live) {
  const text = (start, end) => head.toString('latin1', start, end);
  if (text(0, 3) === 'ID3') return ['mp3', 'aac'];
  if (text(0, 4) === 'fLaC') return ['flac'];
  if (text(0, 4) === 'OggS') return ['ogg'];
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return ['wav'];
  if (text(4, 8) === 'ftyp') return ['mp4'];
  if (head.readUInt32BE(0) === 0x1a45dfa3) return ['matroska'];
  if (startsWithFrames(head, mp3Frame, live)) return ['mp3'];
  if (startsWithFrames(head, aacFrame, live)) return ['aac'];
  return [];
}

/** @returns {string} The lower-case extension of a file name, or '' */
function extensionOf(name) {
  return /\.([a-z][a-z\d]{0,9})$/i.exec(name)?.[1].toLowerCase() ?? '';
}

/**
 * Compare a file's name, content type and first bytes.
 *
 * @param {{ name: string, type?: string, head: Buffer, live?: boolean }} file
 *   Leave `type` out for a file on disk
 * @returns {MediaKind}
 */
export function detectKind({ name, type, head, live = false }) {
  const extension = extensionOf(name);
  const byName = Object.values(KINDS).filter((kind) => kind.extensions.includes(extension));
  if (extension && !byName.length) throw new NotMediaError(`extension .${extension}`);

  const byBytes = (head.length >= 12 ? kindsFromBytes(head, live) : []).map((id) => KINDS[id]);
  const kind = byBytes.find(
    (candidate) =>
      (!extension || byName.includes(candidate)) &&
      (type === undefined ||
        candidate.types.includes(type) ||
        (type === 'application/octet-stream' && extension))
  );
  if (!kind) {
    const found = byBytes.map(({ demuxer }) => demuxer).join(' or ') || 'nothing known';
    throw new NotMediaError(`name "${name}", type ${type}, bytes look like ${found}`);
  }
  return kind;
}

/** Ogg tells its length only at the very end. */
export const hidesLength = (kind) => kind === KINDS.ogg;

/** MP4 keeps its index at the start or at the end. At the end, ffmpeg has to be able to seek. */
export function needsSeeking(kind, head) {
  if (kind !== KINDS.mp4) return false;
  for (let at = 0; at + 8 <= head.length;) {
    const box = head.toString('latin1', at + 4, at + 8);
    if (box === 'moov') return false;
    const size = head.readUInt32BE(at);
    if (box === 'mdat' || size < 8) return true;
    at += size;
  }
  return true;
}

/**
 * @param {import('node:stream').Readable} stream
 * @param {AbortSignal} [signal]  Stops waiting, and leaves the stream alone from then on
 * @returns {Promise<Buffer | null>} The next piece of a paused stream, or null at its end
 */
function nextChunk(stream, signal) {
  return new Promise((resolve, reject) => {
    const events = ['readable', 'end', 'close'];
    const finish = (settle, value) => {
      for (const event of events) stream.off(event, check);
      stream.off('error', fail);
      signal?.removeEventListener('abort', stop);
      settle(value);
    };
    const fail = (err) => finish(reject, err);
    const stop = () => finish(resolve, null);
    const check = () => {
      const chunk = stream.read();
      if (chunk) finish(resolve, chunk);
      else if (stream.readableEnded || stream.destroyed) stop();
    };
    for (const event of events) stream.on(event, check);
    stream.on('error', fail);
    signal?.addEventListener('abort', stop);
    if (signal?.aborted) stop();
    else check();
  });
}

/**
 * A stream whose start has already been read. A stream that has ended takes nothing back, so
 * the pieces that were read are kept here.
 *
 * @typedef {{ stream: import('node:stream').Readable, held: Buffer[] }} StartedStream
 */

/** Everything from a started stream, from its first byte. */
export async function* allOf({ stream, held }) {
  yield* held.splice(0);
  if (!stream.readableEnded && !stream.destroyed) yield* stream;
}

/**
 * @param {import('node:stream').Readable} stream
 * @returns {Promise<StartedStream & { head: Buffer }>}
 */
export async function readHead(stream) {
  const held = [];
  let size = 0;
  const timer = setTimeout(
    () => stream.destroy(new Error('the first bytes took too long')),
    READ_TIMEOUT_MS
  );
  try {
    while (size < HEAD_BYTES) {
      const chunk = await nextChunk(stream);
      if (!chunk) break;
      held.push(chunk);
      size += chunk.length;
    }
  } finally {
    clearTimeout(timer);
  }
  return { stream, held, head: Buffer.concat(held) };
}

export const ffmpegPath = () => process.env.FFMPEG_BIN || 'ffmpeg';

function ffprobePath() {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg.includes('/')) return 'ffprobe';
  return join(dirname(ffmpeg), basename(ffmpeg).replace('ffmpeg', 'ffprobe'));
}

/**
 * ffmpeg options that read standard input as one given format and nothing else. A pipe cannot
 * seek, an open file can.
 *
 * @param {MediaKind} kind
 * @param {boolean} isFile
 */
export function inputArgs(kind, isFile) {
  const source = isFile ? ['-fd', '0', '-i', 'fd:'] : ['-i', 'pipe:0'];
  return ['-protocol_whitelist', isFile ? 'fd' : 'pipe', '-f', kind.demuxer, ...source];
}

/**
 * Let ffprobe read the start of the data.
 *
 * @param {MediaKind} kind
 * @param {StartedStream | import('node:fs/promises').FileHandle} source
 * @param {{ silentVideo?: boolean }} [options]  `silentVideo` accepts video without sound
 */
export async function scan(kind, source, { silentVideo = false } = {}) {
  const isFile = !('stream' in source);
  const child = spawn(
    ffprobePath(),
    [
      ...['-v', 'error', '-analyzeduration', '3000000', '-of', 'json', '-show_entries'],
      'format=duration,bit_rate:format_tags=title,artist' +
        ':stream=codec_type,sample_rate,channels,width,height:stream_disposition=attached_pic',
      ...inputArgs(kind, isFile),
    ],
    {
      stdio: [isFile ? source.fd : 'pipe', 'pipe', 'pipe'],
      timeout: PROBE_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    }
  );
  let output = '';
  let errors = '';
  child.stdout.setEncoding('utf8').on('data', (text) => (output += text));
  child.stderr.setEncoding('utf8').on('data', (text) => (errors = (errors + text).slice(-500)));

  const over = new AbortController();
  const ended = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  }).finally(() => over.abort());
  await Promise.all([ended, isFile ? null : feed(child.stdin, source, over.signal)]);

  if ((await ended) !== 0) throw new NotMediaError(`ffprobe: ${errors.trim() || 'gave up'}`);
  return readScan(JSON.parse(output), silentVideo);
}

/** Give ffprobe as much of a stream as it wants, and keep what it was given. */
async function feed(stdin, { stream, held }, over) {
  stdin.on('error', () => {}); // ffprobe stops reading once it knows enough
  let size = 0;
  for (let i = 0; !over.aborted && size < MAX_SCAN_BYTES; i++) {
    if (i === held.length) {
      const chunk = await nextChunk(stream, over);
      if (!chunk) break;
      held.push(chunk);
    }
    size += held[i].length;
    if (!stdin.write(held[i])) await once(stdin, 'drain', { signal: over }).catch(() => {});
  }
  stdin.end();
}

function readScan({ streams = [], format = {} }, silentVideo) {
  if (streams.some((stream) => stream.codec_type === 'attachment')) {
    throw new NotMediaError('has other files inside');
  }
  const audio = streams.some(
    (stream) =>
      stream.codec_type === 'audio' && Number(stream.sample_rate) > 0 && stream.channels > 0
  );
  const video = streams.find(
    (stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic
  );
  if (!audio && !(silentVideo && video)) throw new NotMediaError('has no sound');

  // Tag names are in capitals in some formats.
  const tags = Object.fromEntries(
    Object.entries(format.tags ?? {}).map(([name, value]) => [name.toLowerCase(), value])
  );
  return {
    durationS: Number(format.duration) || 0,
    bitRate: Number(format.bit_rate) || 0,
    title: tags.title?.trim().slice(0, 200) || '',
    artist: tags.artist?.trim().slice(0, 200) || '',
    /** The shorter side of the picture, 0 without a picture */
    videoSize: video ? Math.min(video.width || 0, video.height || 0) : 0,
  };
}

/**
 * Verify a file on disk.
 *
 * @param {string} path
 * @param {{ silentVideo?: boolean }} [options]
 */
export async function checkFile(path, options) {
  const file = await open(path, 'r');
  try {
    const head = Buffer.alloc(HEAD_BYTES);
    // Reading from a fixed position leaves the file at its start, where ffprobe begins.
    const { bytesRead } = await file.read(head, 0, HEAD_BYTES, 0);
    const kind = detectKind({ name: basename(path), head: head.subarray(0, bytesRead) });
    return await scan(kind, file, options);
  } finally {
    await file.close();
  }
}
