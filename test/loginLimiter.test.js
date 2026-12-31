import { expect, it } from 'vitest';
import { PASSWORD, useDashboard } from './helpers/dashboard.js';
import { useTempDatabase } from './helpers/database.js';

// The limiter counts per address for the whole process, so this test has a file of its own.
useTempDatabase();
const dashboard = useDashboard();

it('refuses further logins after ten wrong passwords', async () => {
  for (let attempt = 1; attempt <= 10; attempt++) {
    expect((await dashboard.login('wrong')).status).toBe(401);
  }

  const eleventh = await dashboard.login('wrong');
  expect(eleventh.status).toBe(429);
  expect(Number(eleventh.headers.get('retry-after'))).toBeGreaterThan(0);

  expect((await dashboard.login(PASSWORD)).status).toBe(429);
});
