import { beforeEach, expect, it, vi } from 'vitest';

const getGuildSettings = vi.hoisted(() => vi.fn());
vi.mock('../src/db/database.js', () => ({ getGuildSettings }));

const { openSoundCloud } = await import('../src/bot/player/SoundCloudOpenExtractor.js');
const { queueOptions } = await import('../src/bot/utils/queueOptions.js');

beforeEach(() => {
  getGuildSettings.mockReset();
});

it("uses the server's default volume and leaves empty channels to our own timer", () => {
  getGuildSettings.mockReturnValue({ default_volume: 35 });
  const channel = {};
  expect(queueOptions('guild', { channel })).toEqual({
    metadata: { channel },
    volume: 35,
    leaveOnEmpty: false,
    leaveOnEnd: false,
    onBeforeCreateStream: openSoundCloud,
  });
});

it('prefers an explicit volume and keeps it between 1 and 100', () => {
  expect(queueOptions('guild', {}, 50).volume).toBe(50);
  expect(queueOptions('guild', {}, 500).volume).toBe(100);
  expect(queueOptions('guild', {}, 0).volume).toBe(1);
});

it('falls back to 80 without settings or without a database', () => {
  expect(queueOptions('guild').volume).toBe(80);
  getGuildSettings.mockImplementation(() => {
    throw new Error('no database');
  });
  expect(queueOptions('guild').volume).toBe(80);
});
