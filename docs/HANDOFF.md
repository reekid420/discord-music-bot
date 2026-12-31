# Handoff

Updated December 31, 2026, about 12:40 AM Eastern. If this page disagrees with `src/`, the code is right.

## Start here

1. Ask the owner whether the bot has had problems since the last update. Those come first.
2. Read the [project rules](project-rules.md) and the [code contract](CONTRACT.md).
3. Set up a worktree with [development](development.md).
4. Then take the first open item under [Next steps](#next-steps).

## Where things stand

### What is live

- The production host runs commit `f3d2cf8` since December 31, 2026, about 12:36 AM Eastern. GitHub `main` has the same commit. `6d0b34e` was live for 12 minutes before it.
- It runs under systemd with the unit file in this repo. The bot and the dashboard are one process, so a restart stops the music in every server and takes the dashboard down for a moment.
- Two Discord servers use it.

### What you can rely on

- Lint is clean at `f3d2cf8`, and 325 tests pass on Node 26.15 and pnpm 12.8.1. That is 294 Vitest tests and 31 in plain Node. One more is expected to fail, for [`/replay`](known-issues.md#playback-and-commands). [Development](development.md#what-the-tests-cover) says what they cover.
- When Discord is unreachable at boot, the bot exits and systemd starts it again after 10 seconds. The logs since November 11 show this eight times, and it recovered every time.
- Tests on a local dashboard check that every route needs a session, and most of the errors in the [REST table](CONTRACT.md#rest-routes).

### What is not proven

- Real playback of this version. The new handling of failed tracks, the wait for YouTube and the voice timeout are only tested with fakes. Play a YouTube video with an ad first.
- The dashboard in a browser, above all dragging the progress bar by touch.
- Why `/play` answered Discord too late on December 19. That stopped the bot then. A late answer is now only logged.
- Going back to an older version. [Deployment](deployment.md#go-back-to-an-older-version) has the steps.

[Known issues](known-issues.md) has the full list.

## Waiting on the owner

| Task | Why | Then |
| --- | --- | --- |
| Say whether songs start and keep playing | Nobody has confirmed real playback of this version here | Fix what he reports first |
| Look at the phone layout preview when it is ready | It is a visible change | Merge it or drop it |

## Next steps

These are being built in other branches and are not live:

- a faster `/play`. It took about 6 seconds before this version, nearly all of it in two yt-dlp runs
- refusing `/play` when the bot is playing in another voice channel
- checks for files from other websites
- a phone layout, as a preview

After that:

1. Make `/replay` leave a playing queue alone. Decide with the owner whether it should refuse or replace.
2. Fix the other bugs in [known issues](known-issues.md).

## What the owner has decided

- December 31, 2026: agents may fix all bugs without asking again.
- December 31, 2026: new features and visible changes wait for his OK.
- December 31, 2026: fixes that pass the tests may be pushed to the public GitHub repo.
- December 31, 2026: he no longer wants to be asked before a restart. Agents may restart the live bot with tested changes when nothing is playing. This replaces his answer from earlier that night.
- December 31, 2026: playback reliability comes first, then a faster `/play`. He did not pick dashboard looks or new features.
- December 31, 2026: `/play` is refused when the bot is playing in another voice channel. It is not live yet.
- December 31, 2026: a DJ reaches private playlists of their own server only.
- Subagents run on Opus 5.6. GPT-6.3 Astra is for work that really needs it.

Add new decisions here with their date.

## Loose ends

- The dashboard still says "Groove", the bot's old name, in `src/web/public/index.html`. Changing it is visible, so it needs his OK.
- `src/bot/player/setup.js` builds the track for `trackStart` by hand, without `durationMs`. `serializeTrack` would do.
