import { describe, expect, it } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import { updateGuildSettings } from '../src/db/database.js';
import { isDJ } from '../src/bot/utils/permissions.js';
import { useTempDatabase } from './helpers/database.js';
import { fakeGuild, fakeMember } from './helpers/fakes.js';

useTempDatabase();

describe('isDJ', () => {
  const guild = fakeGuild('1');

  it('accepts administrators and members who can manage channels', () => {
    const { Administrator, ManageChannels } = PermissionFlagsBits;
    expect(isDJ(fakeMember({ guild, permissions: [Administrator] }))).toBe(true);
    expect(isDJ(fakeMember({ guild, permissions: [ManageChannels] }))).toBe(true);
  });

  it('refuses an ordinary member', () => {
    const { SendMessages, Connect } = PermissionFlagsBits;
    const member = { guild, permissions: [SendMessages, Connect], roles: ['some-role'] };
    expect(isDJ(fakeMember(member))).toBe(false);
  });

  it('accepts the DJ role only in the server that chose it', () => {
    updateGuildSettings('2', { dj_role_id: 'dj' });
    const chosen = fakeGuild('2');
    expect(isDJ(fakeMember({ guild: chosen, roles: ['dj'] }))).toBe(true);
    expect(isDJ(fakeMember({ guild: chosen, roles: ['other'] }))).toBe(false);
    expect(isDJ(fakeMember({ guild, roles: ['dj'] }))).toBe(false);
  });
});
