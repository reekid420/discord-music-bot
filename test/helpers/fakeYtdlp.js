import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A program that stands in for yt-dlp. It writes down its arguments and does what `plan` says.
 *
 * @param {string} dir  Where to keep it
 */
export function makeFakeYtdlp(dir) {
  const path = join(dir, 'yt-dlp');
  const files = { plan: join(dir, 'plan.json'), calls: join(dir, 'calls'), pid: join(dir, 'pid') };
  writeFileSync(
    path,
    `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const files = ${JSON.stringify(files)};
const plan = JSON.parse(fs.readFileSync(files.plan, 'utf8'));
fs.appendFileSync(files.calls, JSON.stringify(args) + '\\n');
if (args.includes('--print')) {
  if (plan.lookupError) { console.error(plan.lookupError); process.exit(1); }
  console.log(JSON.stringify(plan.details ?? {}));
} else {
  const output = args[args.indexOf('--output') + 1];
  if (plan.partial) fs.writeFileSync(output.replace('%(ext)s', 'mp4.part'), 'partial');
  if (plan.file) fs.copyFileSync(plan.file, output.replace('%(ext)s', plan.extension));
  if (plan.says) console.log(plan.says);
  if (plan.error) { console.error(plan.error); process.exit(1); }
  if (plan.hang) {
    const child = require('node:child_process').spawn('sleep', ['60'], { stdio: 'inherit' });
    fs.writeFileSync(files.pid, String(child.pid));
  }
}
`
  );
  chmodSync(path, 0o755);
  return {
    path,
    /** @param {object} plan */
    plan(plan) {
      for (const file of [files.calls, files.pid]) rmSync(file, { force: true });
      writeFileSync(files.plan, JSON.stringify(plan));
    },
    /** @returns {string[][]} The arguments of each run */
    calls: () =>
      existsSync(files.calls)
        ? readFileSync(files.calls, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line))
        : [],
    /** The process that a hanging run has started, or 0 */
    childPid: () => (existsSync(files.pid) ? Number(readFileSync(files.pid, 'utf8')) : 0),
  };
}
