import { expect, it, vi } from 'vitest';
import { QueryType } from 'discord-player';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient, fakeGuild } from './helpers/fakes.js';
import { refusedLink } from './helpers/refusedLink.js';

useTempDatabase();

const guild = fakeGuild('1');
const client = fakeClient({ guilds: [guild] });
guild.members.cache.set(client.user.id, { voice: { channel: { id: 'voice-1', guild } } });
const dashboard = useDashboard({ client });

it.each([
  ['artist song', QueryType.YOUTUBE_SEARCH, { singleResult: true }],
  ['https://www.youtube.com/watch?v=abc', QueryType.AUTO, undefined],
  ['https://soundcloud.com/artist/song', QueryType.AUTO, undefined],
])('asks for one result only when %s is text', async (query, searchEngine, requestOptions) => {
  client.player.play.mockClear();
  client.player.play.mockResolvedValueOnce({ track: { title: 'Found' } });
  const body = { guild: '1', query };
  const res = await dashboard.request('/api/player/play', { method: 'POST', body });

  expect(await res.json()).toEqual({ success: true, track: 'Found', isPlaylist: false });
  expect(client.player.play).toHaveBeenCalledOnce();
  const options = client.player.play.mock.calls[0][2];
  expect(options.searchEngine).toBe(searchEngine);
  expect(options.requestOptions).toEqual(requestOptions);
});

it.each([
  ['a refused link', refusedLink, 400, "That link isn't a real audio or video file."],
  ['another failure', () => 'https://youtu.be/a', 500, 'Playback failed'],
])('answers %s without the internal error', async (_name, getLink, status, error) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const body = { guild: '1', query: await getLink() };
  client.player.play.mockRejectedValueOnce(new Error('internal detail'));
  const res = await dashboard.request('/api/player/play', { method: 'POST', body });
  vi.restoreAllMocks();

  expect(res.status).toBe(status);
  expect(await res.json()).toEqual({ error });
});

it('says why a link to an encrypted SoundCloud song is refused', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const media = { transcodings: [{ format: { protocol: 'ctr-encrypted-hls' } }] };
  client.player.play.mockImplementationOnce(async (_vc, _query, { afterSearch }) =>
    afterSearch({ playlist: null, tracks: [{ source: 'soundcloud', metadata: { media } }] })
  );
  const body = { guild: '1', query: 'https://soundcloud.com/artist/song' };
  const res = await dashboard.request('/api/player/play', { method: 'POST', body });
  vi.restoreAllMocks();

  expect(res.status).toBe(400);
  expect(await res.json()).toEqual({
    error: 'SoundCloud only lets this song play on its own website and app.',
  });
});
