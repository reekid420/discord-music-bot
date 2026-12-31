import { afterAll, beforeAll } from 'vitest';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { getDb, initDatabase } from '../../src/db/database.js';

/**
 * Give the calling test file its own database. It is closed and deleted afterwards.
 */
export function useTempDatabase() {
  let dir;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'miyabi-test-db-'));
    initDatabase(join(dir, 'test.db'));
  });

  afterAll(() => {
    getDb().close();
    rmSync(dir, { recursive: true, force: true });
  });
}
