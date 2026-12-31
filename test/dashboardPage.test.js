import { afterEach, describe, expect, it, vi } from 'vitest';
import { failedResponse, loginErrorText, onSignedOut, request } from '../src/web/public/js/api.js';
import {
  canSeek,
  formatMs,
  fractionAlong,
  isYouTubePlaylistUrl,
  pickGuild,
  positionAfter,
} from '../src/web/public/js/state.js';

describe('request', () => {
  const signedOut = vi.fn();
  onSignedOut(signedOut);
  const answer = (body, init) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, init))
    );
  afterEach(() => {
    vi.unstubAllGlobals();
    signedOut.mockClear();
  });

  it('sends JSON and returns the parsed answer', async () => {
    answer('{"success":true}');
    expect(await request('/api/x', { method: 'POST', body: { guild: '1' } })).toEqual({
      success: true,
    });
    expect(fetch).toHaveBeenCalledWith('/api/x', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"guild":"1"}',
    });
  });

  it("throws the server's own text", async () => {
    answer('{"error":"No voice channel to join"}', { status: 400 });
    await expect(request('/api/x')).rejects.toMatchObject({
      message: 'No voice channel to join',
      status: 400,
    });
    expect(signedOut).not.toHaveBeenCalled();
  });

  it('opens the login form when the session has ended', async () => {
    answer('{"error":"Not authenticated"}', { status: 401 });
    await expect(request('/api/x')).rejects.toMatchObject({ status: 401 });
    expect(signedOut).toHaveBeenCalledOnce();
  });

  it('explains an answer that is not JSON, and no answer at all', async () => {
    answer('<html>Bad gateway</html>', { status: 502 });
    await expect(request('/api/x')).rejects.toThrow('The bot could not do that (error 502).');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(request('/api/x')).rejects.toMatchObject({
      message: 'Could not reach the bot. Try again in a moment.',
      status: 0,
    });
  });

  it('passes on how long a blocked login has to wait', async () => {
    answer('{"error":"Too many attempts."}', { status: 429, headers: { 'Retry-After': '900' } });
    const err = await request('/api/login', { method: 'POST' }).catch((e) => e);
    expect(loginErrorText(err)).toBe('Too many attempts. Wait up to 15 minutes, then try again.');
    expect(loginErrorText(failedResponse(400, { error: 'Invalid password' }))).toBe(
      'Invalid password'
    );
  });
});

describe('playback position', () => {
  it('moves with the clock and stops at the end', () => {
    expect(positionAfter({ current: 1000, total: 5000 }, 2500)).toBe(3500);
    expect(positionAfter({ current: 1000, total: 5000 }, 60_000)).toBe(5000);
  });

  it('keeps counting when the length is unknown', () => {
    expect(positionAfter({ current: 1000, total: 0 }, 60_000)).toBe(61_000);
  });

  it('is shown with hours for long tracks', () => {
    expect(formatMs(94_000)).toBe('1:34');
    expect(formatMs(3_701_000)).toBe('1:01:41');
  });
});

it('only allows seeking in a track with a known length', () => {
  const progress = { current: 0, total: 5000 };
  expect(canSeek({ active: true, isLive: false, progress })).toBe(true);
  expect(canSeek({ active: true, isLive: true, progress })).toBe(false);
  expect(canSeek({ active: true, progress: { current: 0, total: 0 } })).toBe(false);
  expect(canSeek({ active: true })).toBe(false);
  expect(canSeek({ active: false })).toBe(false);
});

it('turns a pointer position into a place on the bar', () => {
  const bar = { left: 100, width: 200 };
  expect(fractionAlong(150, bar)).toBe(0.25);
  expect(fractionAlong(20, bar)).toBe(0);
  expect(fractionAlong(900, bar)).toBe(1);
  expect(fractionAlong(150, { left: 0, width: 0 })).toBe(0);
});

it('opens the remembered server only while the bot is in it', () => {
  const guilds = [{ id: '1' }, { id: '2' }];
  expect(pickGuild(guilds, '2')).toBe('2');
  expect(pickGuild(guilds, '3')).toBe('1');
  expect(pickGuild(guilds, null)).toBe('1');
  expect(pickGuild([], '1')).toBeNull();
});

it.each([
  ['https://www.youtube.com/playlist?list=PL1', true],
  ['https://music.youtube.com/playlist?list=PL1', true],
  ['https://m.youtube.com/watch?v=a&list=PL1', true],
  ['https://www.youtube.com/watch?v=a', false],
  ['https://music.youtube.com.example.com/playlist?list=PL1', false],
  ['some song', false],
])('isYouTubePlaylistUrl(%s) is %s', (url, expected) => {
  expect(isYouTubePlaylistUrl(url)).toBe(expected);
});
