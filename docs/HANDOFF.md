# Handoff

Updated December 31, 2026, about 12:30 AM Eastern. If this page disagrees with `src/`, the code is right.

## Start here

1. Ask the owner whether the bot has had problems since the last update. Those come first.
2. Read the [project rules](project-rules.md) and the [code contract](CONTRACT.md).
3. Set up a worktree with [development](development.md).
4. Then take the first open item under [Next steps](#next-steps).

## Where things stand

### What is live

- The production host runs commit `6d0b34e` since December 31, 2026, 12:24 AM Eastern. It logged in to Discord and serves both servers. Nobody has played a song on it yet.
- It runs under systemd with the unit file in this repo. The bot and the dashboard are one process, so a restart stops the music in every server and takes the dashboard down for a moment.
- Two Discord servers use it.

### What you can rely on

- Lint is clean and all 125 tests pass at `6d0b34e`, on Node 26.15 and pnpm 12.8.1. There are 121 Vitest tests and 4 startup tests. [Development](development.md#what-the-tests-cover) says what they cover.
- When Discord is unreachable at boot, the bot exits and systemd starts it again after 10 seconds. The logs since November 11 show this eight times, and it recovered every time.
- The status codes and errors in the [REST table](CONTRACT.md#rest-routes) were checked on December 31 against a local dashboard with no Discord connection. Successful playback was not part of that check.

### What is not proven

- No test plays audio, searches YouTube, SoundCloud or TikTok for real, or opens the dashboard in a browser.
- On December 19 `/play` answered Discord too late, and that stopped the bot. A late answer is now only logged. Why it was late is still not known.
- The logs since November 11 have eleven "Track skipped (stream error?)" lines. All eleven were people skipping or seeking past the end. The log should say so.
- Going back to an older version has not been tried. [Deployment](deployment.md#go-back-to-an-older-version) has the steps.

[Known issues](known-issues.md) has the full list.

## Waiting on the owner

| Task | Why | Then |
| --- | --- | --- |
| Approve each restart of the live bot | A restart stops the music for everyone | Follow [deployment](deployment.md#update-the-live-bot) |

## Next steps

1. Make playback more reliable. Start by telling a user's skip and a failed stream apart in the log.
2. Make `/play` faster. It typically takes about 6 seconds, nearly all of it in two yt-dlp runs.
3. Fix the other bugs in [known issues](known-issues.md).
4. Update the packages, then test real playback.

## What the owner has decided

- December 31, 2026: agents may fix all bugs without asking again.
- December 31, 2026: new features and visible changes wait for his OK.
- December 31, 2026: fixes that pass the tests may be pushed to the public GitHub repo.
- December 31, 2026: restarting or changing the live bot needs his OK each time.
- December 31, 2026: playback reliability comes first, then a faster `/play`. He did not pick dashboard looks or new features.
- December 31, 2026: `/play` is refused when the bot is playing in another voice channel. Not built yet.
- Subagents run on Opus 5.6. GPT-6.3 Astra is for work that really needs it.

Add new decisions here with their date.

## Loose ends

- The dashboard still says "Groove", the bot's old name, in `src/web/public/index.html`. Changing it is visible, so it needs his OK.
- `discord-player` 7.2 has a real move function. The queue route still swaps two tracks, because its comment says there is none.
