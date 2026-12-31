# Development

Do the [setup](setup.md) first if you want to run the whole bot. The checks need no Discord account and no `.env`. The commands work in bash and fish, unless noted.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm install --frozen-lockfile` | Installs the exact versions from the lockfile |
| `npm run lint` | ESLint. Must be clean before a commit |
| `npm run lint:fix` | Fixes what ESLint can fix |
| `npm run format` | Prettier over the whole repo. It also touches files you did not change |
| `npm test` | All tests. Must pass before a commit |
| `npm run test:unit` | Only the Vitest tests |
| `npm run test:boot` | Only the startup tests |
| `npm run dev` | Runs the bot and restarts it when a file changes |

## What the tests cover

| File in `test/` | Covers |
| --- | --- |
| `auth.test.js` | Login, sessions, logout |
| `boot.test.mjs` | Exit status when login or player setup fails |
| `db.test.js` | Settings, playlists, uploads, saved queues, sessions |
| `formatters.test.js` | Durations, progress bar, shortening text |
| `lyrics.test.js` | Choosing the best lyrics match |
| `searchFallback.test.js` | When to retry on SoundCloud |
| `urlHelpers.test.js` | Recognizing links, choosing a search engine |
| `voteSkip.test.js` | Vote counting |
| `ytdlp.test.js` | Which links and searches may go to yt-dlp |
| `extractors.test.js` | YouTube and TikTok links, and a failed stream, with a fake yt-dlp |
| `extract.test.js` | `/extract` with links and with other text |
| `events.test.js` | Replies that Discord refuses |
| `dashboardSocket.test.js` | Unusual cookies on the live connection |

Nothing covers most slash commands, the REST routes, the dashboard page or real playback.

## Smoke test

This loads every command, event, route and extractor without logging in. It catches broken imports. Run it in the repo folder:

```
node --input-type=module -e '
import { readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
const load = (file) => import(pathToFileURL(file).href);
for (const dir of ["commands", "events", "player"])
  for (const f of readdirSync(`src/bot/${dir}`)) await load(`src/bot/${dir}/${f}`);
await load("src/web/server.js");
console.log("ok");
process.exit(0);
'
```

It prints `ok`. It does not start the dashboard or play anything.

## Running the bot while you work

Use a second Discord application with its own token and a test server. If you run the live bot's token on your laptop, two bots answer the same commands.

Set `GUILD_ID` to the test server before registering commands. Otherwise they go to every server that bot is in.

## Worktrees

Each agent gets its own folder and branch, next to the main checkout:

```
git worktree add ../discord-music-bot-<topic> -b <branch>
cd ../discord-music-bot-<topic>
pnpm install --frozen-lockfile
```

When the branch is merged:

```
git worktree remove ../discord-music-bot-<topic>
git branch -d <branch>
```

`.env`, `data/` and `uploads/` are not in git, so a new worktree has none of them. The checks do not need them.

## Commits

- One topic per commit. Say what changed and why.
- Put code, tests and documents for a change in the same commit.
- Commits with an agent's work end with the trailer its instructions give.

## Getting a change live

1. Lint, tests and smoke test pass.
2. The documents and the [changelog](../CHANGELOG.md) are up to date.
3. The fix is merged into `main` and pushed. [Project rules](project-rules.md#get-approval-first) says who may do that.
4. The owner approves the restart.
5. Follow [update the live bot](deployment.md#update-the-live-bot). The same page has [how to go back](deployment.md#go-back-to-an-older-version).
