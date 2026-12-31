import { afterEach, describe, expect, it } from 'vitest';
import * as settingsCommand from '../src/bot/commands/settings.js';
import { getDb, getGuildSettings, updateGuildSettings } from '../src/db/database.js';
import { useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeClient, fakeGuild, fakeInteraction, fakeMember } from './helpers/fakes.js';

const guild = fakeGuild('1');
guild.roles.cache.set('dj', { id: 'dj', name: 'DJ', hexColor: '#ffffff' });

useTempDatabase();
const dashboard = useDashboard({ client: fakeClient({ guilds: [guild] }) });

const rows = () => getDb().prepare('SELECT * FROM guild_settings').all();
const save = (body) => dashboard.request('/api/settings', { method: 'POST', body });

afterEach(() => getDb().exec('DELETE FROM guild_settings'));

describe('reading server settings', () => {
  it('returns the defaults for a server the bot is in, and stores nothing', async () => {
    const res = await dashboard.request('/api/settings?guild=1');
    expect(res.status).toBe(200);
    const { settings, roles } = await res.json();
    expect(settings.default_volume).toBe(80);
    expect(roles).toEqual([{ id: 'dj', name: 'DJ', color: '#ffffff' }]);
    expect(rows()).toEqual([]);
  });

  it('stores nothing for a server the bot is not in', async () => {
    expect((await dashboard.request('/api/settings?guild=999')).status).toBe(404);
    expect(rows()).toEqual([]);
  });

  it('uses the same defaults as a newly stored row', () => {
    const defaults = getGuildSettings('1');
    updateGuildSettings('1', {});
    expect({ ...rows()[0], created_at: null }).toEqual(defaults);
  });
});

describe('saving server settings', () => {
  it('stores valid values, including 0 for auto-leave', async () => {
    const settings = {
      dj_role_id: 'dj',
      vote_threshold: 0.6,
      auto_leave_s: 0,
      default_volume: 100,
    };
    expect((await save({ guild: '1', ...settings })).status).toBe(200);
    expect(rows()[0]).toMatchObject(settings);

    expect((await save({ guild: '1', dj_role_id: null })).status).toBe(200);
    expect(rows()[0]).toMatchObject({ ...settings, dj_role_id: null });
  });

  it.each([
    ['dj_role_id', 'role-of-another-server'],
    ['dj_role_id', ''],
    ['vote_threshold', 0],
    ['vote_threshold', 1.01],
    ['vote_threshold', '0.5'],
    ['auto_leave_s', -1],
    ['auto_leave_s', 3601],
    ['auto_leave_s', 1.5],
    ['auto_leave_s', null],
    ['default_volume', 0],
    ['default_volume', 101],
    ['default_volume', '80'],
    ['guild_id', '2'],
    ['constructor', 1],
  ])('refuses %s = %j and says which setting is wrong', async (field, value) => {
    const res = await save({ guild: '1', default_volume: 50, [field]: value });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain(field);
    expect(rows()).toEqual([]);
  });

  it('refuses a server the bot is not in, and a request without settings or body', async () => {
    expect((await save({ guild: '999', default_volume: 50 })).status).toBe(404);
    expect((await save({ guild: '1' })).status).toBe(400);
    expect((await save(undefined)).status).toBe(400);
    expect(rows()).toEqual([]);
  });
});

describe('/settings', () => {
  async function run(key, value) {
    const member = fakeMember({ guild });
    const interaction = fakeInteraction({
      client: dashboard.client,
      member,
      options: { key, value },
    });
    await settingsCommand.execute(interaction);
    return interaction.text();
  }

  it('accepts the ends of each range and refuses what is beyond or not a number', async () => {
    for (const [key, good, bad] of [
      ['vote_threshold', ['1', '100'], ['0', '101', 'abc']],
      ['auto_leave', ['0', '3600'], ['-1', '3601', 'abc']],
      ['default_volume', ['1', '100'], ['0', '101', 'abc']],
    ]) {
      for (const value of good) expect(await run(key, value)).toContain('✅');
      for (const value of bad) expect(await run(key, value)).toContain('❌');
    }
    expect(rows()[0]).toMatchObject({ vote_threshold: 1, auto_leave_s: 3600, default_volume: 100 });
  });
});
