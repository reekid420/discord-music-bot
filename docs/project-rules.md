# Project rules

These rules apply to everyone working on DJ Miyabi, people and AI agents alike.

## Ask first

Ask the owner before you add a feature or change something users can see. Bug fixes do not need a question. He decided this on December 31, 2026.

If a fix could reasonably work in two ways that users would notice, ask which one he wants.

## Get approval first

| Action | Approval |
| --- | --- |
| Fix a bug | Not needed |
| Push a fix that passes the checks to GitHub | Not needed |
| Add a feature or make a visible change | Ask first |
| Update and restart the live bot with tested changes | Not needed when nothing is playing. Otherwise wait |
| Register slash commands | Ask every time, because it changes what real servers see |

The owner dropped the question before a restart on December 31, 2026. Look at Now Playing on the dashboard for each server to see whether something is playing. The update script also says so before it asks about the restart.

Update the live bot with `dj-miyabi-update` on the server, which runs `scripts/update.sh`. [Deployment](deployment.md#update-the-live-bot) has the steps. `--accept-all` says yes to everything. That includes registering slash commands when a file in `src/bot/commands/` changed, and a restart while music is playing. Use it only when both are allowed.

On the server, code and packages belong to root, and `data/`, `uploads/` and `logs/` belong to the bot's user. The bot cannot write anywhere else. Run git, pnpm and the update script as root, and every other script of the bot as its own user.

When a lead agent is running the work, only the lead pushes and deploys.

## Keep the documents current

Update the documents in the same change as the code:

- [CONTRACT.md](CONTRACT.md) for a route, event, table, environment variable or command permission
- the document in `docs/` for the topic
- [known-issues.md](known-issues.md) when you fix or find a bug
- [CHANGELOG.md](../CHANGELOG.md), under Unreleased
- [HANDOFF.md](HANDOFF.md) when the state or the next steps change
- [README.md](../README.md) if the overview, layout or links changed

Write only what you can support. Read numbers from the code, and mark anything untested as untested.

## Keep private things out

The GitHub repo is public. These never go into a commit:

- `.env`, cookie files, the database, uploads and logs
- IP addresses, server names or how to reach the production host
- security holes that are not fixed yet; tell the owner or the lead agent directly

## One worktree per agent

Each agent works in its own worktree on its own branch. Leave the owner's checkout alone. [Development](development.md#worktrees) has the commands.

## Checks that must pass

Before every commit:

1. `npm run lint`
2. `npm test`. It also loads every command, event and route in plain Node, which catches a broken import
3. The [smoke test](development.md#smoke-test), if you touched `src/bot/player/`

After a deploy that changes commands, look for `[Commands] Loaded: /<name>` in the log.

## Code conventions

- The project is ES modules with no build step. That includes the dashboard in `src/web/public/js/`.
- A route file exports a function that takes the client and returns a router. Shared web code goes in `src/web/helpers.js`. Never import from `server.js`, which would make a cycle.
- Turn tracks into plain objects with `serializeTrack` in `src/bot/utils/trackDto.js`. Do not build them by hand.
- Start every queue with `queueOptions` in `src/bot/utils/queueOptions.js`. It sets the volume, turns off the player's own leave timer and passes `openStream` from `src/bot/player/openStream.js`. Without `openStream`, Spotify and Apple Music songs do not play from YouTube, and encrypted SoundCloud songs are not handled.
- Use `buildPlayerState` in `src/web/helpers.js` for the player state. The route and the live updates both send it.
- Reach the database through the helpers in `src/db/database.js`. Add one if it is missing.
- Put schema changes in `src/db/schema.sql`. It runs at every start, but it only creates what is missing. A new column on an existing table needs its own migration step.
- Never show a raw `err.message` to a user. Log it instead.
- The dashboard password comes only from `DASHBOARD_PASSWORD`, and the bot refuses to start without it. New endpoints go behind `authMiddleware`. The Socket.io handshake checks the session too. Keep both.
- For a private reply, use `flags: MessageFlags.Ephemeral`. `ephemeral: true` is deprecated.
- In the dashboard, send every request through `request()` in `src/web/public/js/api.js`, so a failure is shown. The upload is the exception, because it reports progress.
- To remove or move one track, change `queue.tracks.store`. The player's own functions act on the first copy when a track is queued twice.
- After you remove, move or shuffle tracks, emit `playerQueueEdited` on the client with the queue. It saves the new order and prepares the new next track. The pages need `playerQueueUpdate` or `queueUpdate` as well.
- Before adding music from a slash command, call `claimVoiceChannel` in `src/bot/utils/voiceClaim.js`. It refuses a request from another voice channel. It also calls `noteRequest`, so a queue from before a restart does not start over the person's music. The dashboard does that in `resolveVoiceChannel` in `src/web/helpers.js`. Any new way to start music must do one of the two.
- Queue saved tracks with `queueSavedTracks` in `src/bot/player/savedTracks.js`. It avoids a lookup per track.
- Give ffmpeg the checked data of a file from another website, never its address. `src/bot/utils/webFile.js` opens and checks a link.
- Write a stream to the player's ffmpeg with `feedPlayer` in `src/bot/player/feedPlayer.js`, not with `pipe()`.
- `isPlaylistUrl` exists twice, in `src/bot/utils/urlHelpers.js` and `src/web/public/js/state.js`. Change both.
- If a new folder must be writable on the server, add it to `ReadWritePaths` in `dj-miyabi.service`.
- Mark a new script as executable with `git update-index --chmod=+x <file>`. The owner's checkout has `core.fileMode` off, so git does not notice `chmod`.
- Build paths with `path.join()` or `path.resolve()`.

## Traps

Each of these broke the live bot once. [Debugging history](debugging-2026-08.md) has the details.

- **yt-dlp option names.** `youtube-dl-exec` turns camelCase into dashed flags. `cookies` becomes `--cookies` and works. `cookieFile` becomes `--cookie-file`, which does not exist, and then every call fails. Check new options against `yt-dlp --help`.
- **YouTube limits.** Without `YOUTUBE_COOKIES_FILE`, YouTube can block the bot for up to an hour. Everything then fails with "This content isn't available, try again later".
- **ffmpeg.** Use the one from the Linux distribution. The `ffmpeg-static` build crashed on YouTube streams, and the bot looked like it was playing in silence. The packages no longer install it. Do not add it back.
- **Thumbnails.** YouTube sends some addresses without `https:`, and Discord rejects those. Pass them through `safeEmbedUrl()`.
- **Slash commands.** A new or changed command does not reach Discord until `node src/bot/deploy-commands.js` runs.

## AI models

Subagents run on Opus 5.6. Use GPT-6.3 Astra only when the work really needs it.
