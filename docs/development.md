# Development

Do the [setup](setup.md) first if you want to run the whole bot. The checks need no Discord account and no `.env`. They do need the Node, pnpm, Python and ffmpeg listed there. The commands work in bash and fish.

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

`npm test` runs 767 tests: 707 in Vitest and 60 in plain Node.

| Files in `test/` | Cover |
| --- | --- |
| `boot.test.mjs`, `imports.test.mjs` | Exit status when login or player setup fails; every command, event and route file loads in plain Node |
| `deployCommands.test.mjs` | Registering commands, and its exit status |
| `backup.test.mjs` | Backups of a database that is in use, and which old ones are removed |
| `restoreScript.test.mjs` | Putting a backup back with the real script, and what it refuses |
| `copyBackups.test.mjs` | The second copy on a share, with stand-ins for the NFS programs |
| `updateScript.test.mjs` | The update script with a real git repo and fake server programs: refusing steps, and going back when the new version fails |
| `auth`, `loginLimiter`, `dashboardAccess`, `dashboardSocket` | Login, sessions, the login limit, and that every route and the live connection need a session |
| `apiErrors` | Answers to a missing or unreadable body and to unknown addresses |
| `dashboardState`, `dashboardPage`, `dashboardPlay` | The player state, live updates, the page's own logic without a browser, and searches from the dashboard |
| `reorder` | Dragging on the dashboard without a browser: where a track lands, and what happens when the list changes meanwhile |
| `queueRoutes`, `playlists`, `uploads`, `settings` | These routes, plus `/playlist` and `/settings` |
| `queueCommands` | `/remove` and `/shuffle`, and that `/pause`, `/resume`, `/loop` and `/volume` update the dashboard |
| `playbackGuard`, `hlsTimeout`, `playerEvents`, `queueOptions` | Failed tracks, the time limit on HLS, skips, voice timeouts, options for a new queue |
| `autoLeave`, `events` | Leaving an empty channel, replies that Discord refuses |
| `queueSnapshot`, `savedTracks` | Saved queues, `/replay` and `/playlist play` |
| `autoResume` | Which queues continue after a restart, and who goes first |
| `voiceClaim`, `play` | Requests from another voice channel, and what `/play` says after an error |
| `songMenu` | The menu of `/play` with `choose` |
| `playlistLinks` | Which links are playlists, for the page and the server alike, and what the page says after an import |
| `spotifyLinks` | Addresses of the tracks of a Spotify playlist or album, in the saved queue, `/queue` and imports |
| `songMatch`, `originalAudio` | Choosing the original recording among YouTube results, and playing Spotify and Apple Music songs from it |
| `appleMusicLinks` | Artist, length and cover of a linked Apple Music song |
| `soundcloud` | Encrypted songs and previews on SoundCloud |
| `speed` | Kept lookups, preparing the next track, joining early |
| `webFile`, `webFilePlayer` | Files from other websites, with real files on a local server |
| `tiktokPlayer` | Playing and skipping a TikTok with the real player and ffmpeg, and a fake yt-dlp |
| `extractors`, `streaming`, `ytdlp`, `ytdlpTimeout`, `extract` | YouTube, TikTok and `/extract`, with a fake yt-dlp |
| `voteSkip`, `voteExpiry`, `permissions` | Votes and the DJ check |
| `db`, `formatters`, `safeEmbedUrl`, `urlHelpers`, `searchFallback`, `lyrics` | The database and small helpers |

Not covered: real playback, a real Discord connection, and the page in a browser. `/skip`, `/voteskip`, `/stop`, `/nowplaying` and `/lyrics` are only loaded, not run. `/play` and `src/web/routes/player.js` are only partly covered.

### Helpers for new tests

| File in `test/helpers/` | Gives you |
| --- | --- |
| `database.js` | `useTempDatabase()`: an own database for the test file |
| `dashboard.js` | `useDashboard()`: the real dashboard on a free port, already signed in |
| `fakes.js` | A fake client, server, member, queue, track and slash command |
| `fakeYtdlp.js` | A program that stands in for yt-dlp |
| `mediaServer.js` | Short audio files made with ffmpeg, and a local server for them |
| `refusedLink.js` | The link of a web page that the bot has just refused as a song |

Call `useTempDatabase()` before `useDashboard()`. The fake queue behaves like the real one when a track is queued twice.

## Smoke test

`npm test` does not load `src/bot/player/setup.js` in plain Node, and Vitest can miss a wrong import name. Run this in the repo folder after changing `src/bot/player/`:

```
node --input-type=module -e 'await import("./src/bot/player/setup.js"); console.log("ok"); process.exit(0)'
```

It prints `ok`. It does not play anything.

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
4. Nothing is playing. New slash commands also need the owner's approval.
5. Follow [update the live bot](deployment.md#update-the-live-bot). The same page has [how to go back](deployment.md#go-back-to-an-older-version).
