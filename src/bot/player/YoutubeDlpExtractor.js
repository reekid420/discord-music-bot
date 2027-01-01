// src/bot/player/YoutubeDlpExtractor.js
// YouTube search/streaming via yt-dlp (see utils/ytdlp.js) instead of youtubei.js.
// Replaces discord-player-youtubei, whose stream URLs currently fail to play.

import { BaseExtractor, Playlist, QueryType, Track } from 'discord-player';
import { parseHttpUrl, runYtdlp } from '../utils/ytdlp.js';
import { ExpiringCache } from './ExpiringCache.js';

const YOUTUBE_URL_RE =
  /^(https?:\/\/)?(www\.|music\.|m\.)?(youtube\.com\/(watch|shorts|playlist)|youtu\.be\/)/i;

const MAX_PLAYLIST_TRACKS = 100;

// jsRuntimes: 'node' silences the "No supported JavaScript runtime" EJS warning
// and gives yt-dlp full format access (Node 24 is installed on the host).
// cookies: optional Netscape-format cookie file — without it YouTube
// rate-limits the anonymous session ("This content isn't available, try
// again later" for up to an hour).
const COOKIES_FILE = process.env.YOUTUBE_COOKIES_FILE || '';

const COMMON_FLAGS = {
  noWarnings: true,
  jsRuntimes: 'node',
  useExtractors: 'default,-generic', // never open a page as an unknown website
};
if (COOKIES_FILE) COMMON_FLAGS.cookies = COOKIES_FILE;

// Playlist dumps hit YouTube many times in a row — pace the requests
// so the session doesn't trip the rate limiter.
const BULK_FLAGS = { ...COMMON_FLAGS, sleepRequests: 1 };

// A rate-limited session can wedge yt-dlp for many minutes. Fail fast so
// discord-player's fallback extractors can take over.
const LOOKUP_TIMEOUT = { timeoutMs: 30_000 };
const PLAYLIST_TIMEOUT = { timeoutMs: 90_000 };

// A video with an ad gets a stream address that answers 403 until `available_at`.
const AVAILABLE_MARGIN_MS = 500;
const MAX_AVAILABLE_WAIT_MS = 15_000;
// Waiting longer than this is worse than using the HLS address, which has no such delay
const MAX_WAIT_WITH_HLS_MS = 1_000;

// One video with everything needed to play it
const VIDEO_FLAGS = {
  ...COMMON_FLAGS,
  dumpJson: true,
  format: 'bestaudio/best',
  noPlaylist: true,
};

const MAX_CACHED = 200;
const LOOKUP_TTL_MS = 60 * 60_000;
const ADDRESS_EXPIRY_MARGIN_MS = 10 * 60_000;

/** When a stream address stops working, in milliseconds, or 0 if it does not say. */
function addressExpiry(url) {
  return Number(url.match(/[?&/]expire[=/](\d+)/)?.[1] ?? 0) * 1000;
}

/** HLS audio in the language of the chosen format, best first (234 is high, 233 low). */
function findHlsAudio({ formats, language }) {
  const audio = (Array.isArray(formats) ? formats : []).filter(
    (f) => /^23[34](-|$)/.test(f.format_id) && f.vcodec === 'none' && !f.has_drm && f.url
  );
  // A dubbed video lists one per language; never pick one that might be a dub
  const isDubbed = new Set(audio.map((f) => f.language)).size > 1;
  return audio
    .filter((f) => (f.language && language ? f.language === language : !isDubbed))
    .sort((a, b) => parseInt(b.format_id) - parseInt(a.format_id))[0];
}

/** Keep only what a track needs; full yt-dlp output can be over half a megabyte. */
function slimEntry(entry) {
  return {
    id: entry.id,
    url: videoUrl(entry),
    title: entry.title,
    description: entry.description,
    author: entry.uploader ?? entry.channel,
    thumbnail: pickThumb(entry),
    duration: entry.duration,
    views: entry.view_count,
    is_live: entry.is_live,
    live_status: entry.live_status,
  };
}

function videoUrl(entry) {
  const url = entry.webpage_url ?? entry.url;
  // flat-playlist entries sometimes carry a bare video id in `url`
  if (/^https?:\/\//.test(url ?? '')) return url;
  return entry.id ? `https://www.youtube.com/watch?v=${entry.id}` : null;
}

const listEntries = (data) =>
  (Array.isArray(data?.entries) ? data.entries : [])
    .filter(Boolean)
    .map(slimEntry)
    .filter((entry) => entry.url);

/**
 * How long until YouTube accepts requests for a stream address, in milliseconds.
 * @param {number | null | undefined} availableAt Unix time in seconds
 */
function availableIn(availableAt) {
  return Number.isFinite(availableAt) ? availableAt * 1000 - Date.now() : 0;
}

/** Wait until YouTube accepts requests for a stream address. */
async function waitUntilAvailable(availableAt) {
  const waitMs = availableIn(availableAt) + AVAILABLE_MARGIN_MS;
  if (!availableAt || waitMs <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, MAX_AVAILABLE_WAIT_MS)));
}

function toTimecode(seconds) {
  if (!seconds || !Number.isFinite(seconds)) return '0:00';
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function pickThumb(entry) {
  if (typeof entry?.thumbnail === 'string') return entry.thumbnail;
  const list = entry?.thumbnails;
  if (Array.isArray(list) && list.length) {
    const last = list[list.length - 1];
    if (last?.url) return last.url;
  }
  return entry?.id ? `https://i.ytimg.com/vi/${entry.id}/hqdefault.jpg` : null;
}

export class YoutubeDlpExtractor extends BaseExtractor {
  static identifier = 'com.djmiyabi.ytdlp';

  #lookups = new ExpiringCache(MAX_CACHED);
  #addresses = new ExpiringCache(MAX_CACHED);
  /** @type {Map<string, Promise<object>>} address lookups in progress */
  #pending = new Map();

  async validate(query, type) {
    if (typeof query !== 'string' || !query.length) return false;
    if (YOUTUBE_URL_RE.test(query)) return true;
    return (
      type === QueryType.YOUTUBE ||
      type === QueryType.YOUTUBE_SEARCH ||
      type === QueryType.YOUTUBE_PLAYLIST
    );
  }

  async handle(query, context) {
    try {
      const link = YOUTUBE_URL_RE.test(query.trim()) ? parseHttpUrl(query) : null;
      if (!link) return await this.handleSearch(query, context);
      if (/[?&]list=/.test(link)) return await this.handlePlaylist(link, context);
      return await this.handleVideo(link, context);
    } catch (err) {
      console.error(
        '[YoutubeDlpExtractor] handle failed:',
        err?.shortMessage ?? err?.message ?? err
      );
      return { playlist: null, tracks: [] };
    }
  }

  async handleSearch(query, context) {
    if (context?.requestOptions?.singleResult) {
      try {
        return await this.handleSingleSearch(query, context);
      } catch (err) {
        if (err?.cause?.killed) throw err; // a timeout: do not wait a second time
        // The best match cannot be opened. List the results as usual instead.
        console.warn(`[YoutubeDlpExtractor] ${err?.message?.split('\n')[0]}`);
      }
    }

    const entries = await this.#lookup(`search:${query.trim().toLowerCase()}`, () =>
      this.searchVideos(query, 5)
    );
    return this.#toResult(entries, context);
  }

  /** List search results without their stream addresses. YouTube sends up to 20 at once. */
  async searchVideos(query, count = 10) {
    const data = await runYtdlp(
      `ytsearch${count}:${query}`,
      { ...COMMON_FLAGS, dumpSingleJson: true, flatPlaylist: true },
      LOOKUP_TIMEOUT
    );
    return listEntries(data);
  }

  // Search and stream address in one yt-dlp run, which is faster than two
  async handleSingleSearch(query, context) {
    const entries = await this.#lookup(`first:${query.trim().toLowerCase()}`, () =>
      this.#loadVideo(`ytsearch1:${query}`)
    );
    return this.#toResult(entries, context);
  }

  async handleVideo(url, context) {
    const entries = await this.#lookup(`video:${url}`, () => this.#loadVideo(url));
    return this.#toResult(entries, context);
  }

  async handlePlaylist(url, context) {
    const { info, entries } = await this.#lookup(`playlist:${url}`, async () => {
      const data = await runYtdlp(
        url,
        { ...BULK_FLAGS, dumpSingleJson: true, flatPlaylist: true, yesPlaylist: true },
        PLAYLIST_TIMEOUT
      );
      return {
        info: {
          id: data?.id,
          title: data?.title,
          description: data?.description,
          thumbnail: pickThumb(data),
          author: data?.uploader ?? data?.channel,
          authorUrl: data?.uploader_url ?? data?.channel_url,
          url: data?.webpage_url,
        },
        entries: listEntries(data).slice(0, MAX_PLAYLIST_TRACKS),
      };
    });
    const { tracks } = this.#toResult(entries, context);
    if (!tracks.length) return { playlist: null, tracks: [] };

    const playlist = new Playlist(this.context.player, {
      id: info.id ?? 'youtube-playlist',
      title: info.title ?? 'YouTube Playlist',
      description: info.description ?? '',
      thumbnail: info.thumbnail ?? tracks[0]?.thumbnail ?? null,
      type: 'playlist',
      source: 'youtube',
      author: { name: info.author ?? 'YouTube', url: info.authorUrl ?? null },
      tracks,
      url: info.url ?? url,
    });

    return { playlist, tracks };
  }

  // A new track each time, so that requests never share one
  #toResult(entries, context) {
    const tracks = entries.map(
      (entry) =>
        new Track(this.context.player, {
          title: entry.title ?? 'Unknown title',
          description: entry.description ?? '',
          author: entry.author ?? 'Unknown',
          url: entry.url,
          thumbnail: entry.thumbnail,
          duration: toTimecode(entry.duration),
          views: entry.views ?? 0,
          live: entry.is_live === true || entry.live_status === 'is_live',
          source: 'youtube',
          requestedBy: context?.requestedBy ?? null,
          queryType: context?.type ?? null,
          raw: { ...entry },
        })
    );
    return { playlist: null, tracks };
  }

  /** Reuse a recent lookup. Failed and empty ones are not kept. */
  async #lookup(key, load) {
    const cached = this.#lookups.get(key);
    if (cached) return cached;
    const value = await load();
    if ((Array.isArray(value) ? value : value.entries).length) {
      this.#lookups.set(key, value, Date.now() + LOOKUP_TTL_MS);
    }
    return value;
  }

  /** Look up one video, keeping its stream address for stream(). */
  async #loadVideo(target) {
    const data = await runYtdlp(target, VIDEO_FLAGS, LOOKUP_TIMEOUT);
    const url = data && videoUrl({ webpage_url: data.webpage_url, id: data.id });
    if (!url) return [];
    this.#keepAddress(url, data);
    return [{ ...slimEntry(data), url }];
  }

  #keepAddress(pageUrl, data) {
    if (!data?.url) return null;
    const hls = findHlsAudio(data);
    const address = {
      url: data.url,
      availableAt: data.available_at,
      hls: hls ? { url: hls.url, availableAt: hls.available_at } : null,
      usedHls: false,
      author: data.uploader ?? data.channel ?? '',
    };
    const expiry = Math.min(addressExpiry(data.url), (hls && addressExpiry(hls.url)) || Infinity);
    this.#addresses.set(pageUrl, address, expiry - ADDRESS_EXPIRY_MARGIN_MS);
    return address;
  }

  /**
   * The stream address of a video, from the cache or a lookup in progress if possible.
   * @param {string} pageUrl
   * @returns {Promise<{ url: string, availableAt?: number, author: string, usedHls: boolean,
   *   hls: { url: string, availableAt?: number } | null }>}
   */
  async loadAddress(pageUrl) {
    const cached = this.#addresses.get(pageUrl);
    if (cached) return cached;

    let pending = this.#pending.get(pageUrl);
    if (!pending) {
      pending = runYtdlp(pageUrl, VIDEO_FLAGS, LOOKUP_TIMEOUT)
        .then((data) => {
          const address = this.#keepAddress(pageUrl, data);
          if (!address) throw new Error('yt-dlp returned no stream URL');
          return address;
        })
        .finally(() => this.#pending.delete(pageUrl));
      this.#pending.set(pageUrl, pending);
    }
    return pending;
  }

  /** Which address a video was last played from, if it is still known. */
  addressKind(pageUrl) {
    const address = this.#addresses.get(pageUrl);
    return address ? (address.usedHls ? 'HLS' : 'normal') : null;
  }

  /** Wait until the normal address of a video can be used. */
  async waitForNormalAddress(pageUrl) {
    await waitUntilAvailable(this.#addresses.get(pageUrl)?.availableAt);
  }

  /** Drop the address that did not work. If it was the HLS one, the normal one remains. */
  forgetAddress(pageUrl) {
    const address = this.#addresses.get(pageUrl);
    if (address?.usedHls) Object.assign(address, { hls: null, usedHls: false });
    else this.#addresses.delete(pageUrl);
  }

  // Returning a URL string (not a pipe) lets discord-player drive ffmpeg itself,
  // which keeps the dashboard seek endpoint working.
  async stream(track) {
    const address = await this.loadAddress(track.url);
    track.author ||= address.author; // stored playlists do not have it

    const { hls } = address;
    address.usedHls = Boolean(
      hls &&
      availableIn(address.availableAt) > MAX_WAIT_WITH_HLS_MS &&
      availableIn(hls.availableAt) <= 0
    );
    if (address.usedHls) return hls.url;
    await waitUntilAvailable(address.availableAt);
    return address.url;
  }

  async getRelatedTracks() {
    return { tracks: [] };
  }
}
