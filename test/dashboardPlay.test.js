import { expect, it } from 'vitest';
import { QueryType } from 'discord-player';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient, fakeGuild } from './helpers/fakes.js';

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
