import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// These run in plain Node on purpose. Vitest turns an import of a name that does not exist into
// `undefined`; Node refuses to load the file, which is what would happen in production.

const src = new URL('../src/', import.meta.url);

// The logger creates a logs folder in the working directory when it loads.
const originalDir = process.cwd();
const workDir = mkdtempSync(join(tmpdir(), 'miyabi-test-imports-'));
process.chdir(workDir);
after(() => {
  process.chdir(originalDir);
  rmSync(workDir, { recursive: true, force: true });
});

const filesIn = (dir) => {
  const files = readdirSync(new URL(dir, src)).filter((file) => file.endsWith('.js'));
  assert.ok(files.length > 0, `no files found in ${dir}`);
  return files.map((file) => dir + file);
};

const names = new Set();
for (const file of filesIn('bot/commands/')) {
  test(`${file} loads and is a complete command`, async () => {
    const command = await import(new URL(file, src));
    assert.equal(typeof command.execute, 'function');
    const { name, description } = command.data.toJSON();
    assert.ok(name && description);
    assert.ok(!names.has(name), `two commands are called ${name}`);
    names.add(name);
  });
}

for (const file of filesIn('bot/events/')) {
  test(`${file} loads and is a complete event`, async () => {
    const event = await import(new URL(file, src));
    assert.equal(typeof event.execute, 'function');
    assert.equal(typeof event.name, 'string');
  });
}

for (const file of [...filesIn('web/routes/'), 'web/server.js']) {
  test(`${file} loads`, async () => {
    await import(new URL(file, src));
  });
}
