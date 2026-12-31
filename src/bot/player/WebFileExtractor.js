import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pipeline } from 'node:stream/promises';
import { AttachmentExtractor } from '@discord-player/extractor';
import { QueryType, Track, Util } from 'discord-player';
import { writeVerboseLog } from '../utils/logger.js';
import { allOf, ffmpegPath, inputArgs } from '../utils/mediaCheck.js';
import { fetchLink, openWebFile } from '../utils/webFile.js';
import { parseHttpUrl } from '../utils/ytdlp.js';

const THUMBNAIL = 'https://upload.wikimedia.org/wikipedia/commons/2/2a/ITunes_12.2_logo.png';
const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 1000;
// A stream that nobody plays, for example because its track was skipped while it loaded.
const UNUSED_TIMEOUT_MS = 60_000;

function logFailure(what, link, err) {
  const reason = err.reason ?? err.message;
  console.error(`[WebFile] ${what}: ${reason}`);
  writeVerboseLog('WebFileExtractor', `${what}, ${link}: ${err.stack ?? err}\n${reason}`);
}

/** Ask for the rest of a file after the connection broke, for example during a long pause. */
async function openRest(link, { length, etag }, from) {
  const { response: stream } = await fetchLink(link, {
    range: `bytes=${from}-`,
    ...(etag && !etag.startsWith('W/') && { 'if-range': etag }),
  });
  const wanted = `bytes ${from}-${length - 1}/${length}`;
  if (stream.statusCode !== 206 || stream.headers['content-range'] !== wanted) {
    stream.destroy();
    throw new Error('the server cannot continue a file');
  }
  return { stream, held: [] };
}

/** Radio has no position to go on from, so it is verified again and goes on live. */
async function openLiveAgain(link, { kind }) {
  const again = await openWebFile(link);
  if (again.kind === kind && !again.length) return again.started;
  await again.close();
  throw new Error('the station changed its format');
}

/** All data of an opened link. A broken connection is opened again. */
async function* readOn(link, opened, signal) {
  let { started } = opened;
  let position = 0;
  let retries = 0;
  try {
    for (;;) {
      let broken = false;
      try {
        for await (const chunk of allOf(started)) {
          position += chunk.length;
          retries = 0;
          yield chunk;
        }
      } catch {
        broken = true;
      }
      if (opened.length ? position >= opened.length : !broken) return;

      for (started = null; !started;) {
        await sleep(RETRY_DELAY_MS, null, { signal });
        try {
          started = await (opened.length
            ? openRest(link, opened, position)
            : openLiveAgain(link, opened));
        } catch (err) {
          if (++retries >= MAX_RETRIES) throw err;
        }
      }
    }
  } finally {
    started?.stream.destroy();
  }
}

/**
 * Give a stream its own `pipe()`, for the player's ffmpeg. Since Node 26 the usual one can skip
 * the `write` method of that ffmpeg, which then fails with "The _write() method is not implemented".
 *
 * @param {import('node:stream').Readable} source
 * @param {() => void} onStop  Called when the player's ffmpeg has ended
 */
function feedPlayer(source, onStop) {
  source.pipe = (player) => {
    // The player's stream itself never sends 'close'.
    player.process.once('exit', onStop);
    source.on('data', (chunk) => {
      if (player.process && !player.write(chunk)) source.pause();
    });
    player.on('drain', () => source.resume());
    source.once('end', () => player.process && player.end());
    return player;
  };
  return source;
}

/**
 * Plays uploads as the library does, and links to files on any website once they are verified.
 * ffmpeg gets the data of such a link and never its address.
 */
export class WebFileExtractor extends AttachmentExtractor {
  async handle(query, context) {
    if (context.type !== QueryType.ARBITRARY) return super.handle(query, context);
    const link = parseHttpUrl(query);
    if (!link) return this.emptyResponse();

    try {
      const opened = await openWebFile(link);
      await opened.close();
      return { playlist: null, tracks: [this.#makeTrack(link, opened, context)] };
    } catch (err) {
      logFailure('Refused a link', link, err);
      return this.emptyResponse();
    }
  }

  #makeTrack(link, { name, url, info }, context) {
    const title = info.title || name || url.hostname;
    const author = info.artist || url.hostname;
    const details = {
      title,
      author,
      url: link,
      duration: info.durationS * 1000,
      thumbnail: THUMBNAIL,
      description: `${title} by ${author}`,
      engine: link,
    };
    const track = new Track(this.context.player, {
      ...details,
      duration: Util.buildTimeCode(Util.parseMS(details.duration)),
      views: 0,
      requestedBy: context.requestedBy,
      source: 'arbitrary',
      queryType: context.type,
      metadata: details,
      requestMetadata: async () => details,
    });
    track.extractor = this;
    track.raw.isFile = false;
    return track;
  }

  async stream(info) {
    const link = info.raw?.isFile ? null : parseHttpUrl(info.url);
    if (!link) {
      const upload = await super.stream(info);
      if (upload.stream) feedPlayer(upload.stream, () => upload.stream.destroy());
      return upload;
    }

    // The site can answer differently this time, so it is verified again.
    const opened = await openWebFile(link).catch((err) => {
      logFailure('Could not play a link', link, err);
      throw err;
    });
    const { kind, file } = opened;
    const ffmpeg = spawn(
      ffmpegPath(),
      [
        ...['-v', 'error', ...inputArgs(kind, Boolean(file)), '-map', '0:a:0'],
        ...['-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'],
      ],
      { stdio: [file ? file.fd : 'pipe', 'pipe', 'pipe'] }
    );
    const ended = new AbortController();
    const stop = () => ffmpeg.kill('SIGKILL');
    const unused = setTimeout(stop, UNUSED_TIMEOUT_MS);
    ffmpeg.stdout.once('resume', () => clearTimeout(unused));
    const finish = () => {
      clearTimeout(unused);
      ended.abort();
      opened.close().catch(() => {});
    };
    ffmpeg.once('error', (err) => {
      logFailure('Could not start ffmpeg', link, err);
      finish();
    });
    ffmpeg.once('close', finish);
    ffmpeg.stderr.on('data', (text) => writeVerboseLog('WebFileExtractor', `ffmpeg: ${text}`));
    if (!file) {
      pipeline(readOn(link, opened, ended.signal), ffmpeg.stdin).catch((err) => {
        if (!ended.signal.aborted) logFailure('A link stopped early', link, err);
        ffmpeg.stdin.destroy();
      });
    }

    return feedPlayer(ffmpeg.stdout, stop);
  }
}
