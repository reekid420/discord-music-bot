import { afterEach, expect, it, vi } from 'vitest';
import { PASSWORD, useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';

// The limiter counts per address for the whole process, so this test has a file of its own.
useTempDatabase();
const dashboard = useDashboard();

afterEach(() => vi.useRealTimers());

it('refuses further logins after ten wrong passwords, and says how long', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const start = Date.now();
  for (let attempt = 1; attempt <= 10; attempt++) {
    expect((await dashboard.login('wrong')).status).toBe(401);
  }

  const eleventh = await dashboard.login('wrong');
  expect(eleventh.status).toBe(429);
  expect(eleventh.headers.get('retry-after')).toBe('900');

  vi.setSystemTime(start + 10 * 60_000 + 500);
  const later = await dashboard.login(PASSWORD);
  expect(later.status).toBe(429);
  expect(later.headers.get('retry-after')).toBe('300'); // 299.5 seconds, rounded up

  vi.setSystemTime(start + 15 * 60_000);
  expect((await dashboard.login(PASSWORD)).status).toBe(200);
});
