# Handoff

Updated December 31, 2026, about 1:16 AM Eastern. If this page disagrees with `src/`, the code is right.

## Start here

1. Ask the owner whether the bot has had problems since the last update. Those come first.
2. Read the [project rules](project-rules.md) and the [code contract](CONTRACT.md).
3. Set up a worktree with [development](development.md).
4. Then take the first open item under [Next steps](#next-steps).

## Where things stand

### What is live

- The production host and GitHub `main` have commit `d5b175a`, from December 31, 2026. The [changelog](../CHANGELOG.md) says what is new in it.
- It runs under systemd with the unit file in this repo. The bot and the dashboard are one process, so a restart stops the music in every server and takes the dashboard down for a moment.
- Two Discord servers use it.

### What you can rely on

- Lint is clean at `d5b175a`, and all 589 tests pass on Node 26.15. That is 553 Vitest tests and 36 in plain Node. [Development](development.md#what-the-tests-cover) says what they cover.
- When Discord is unreachable at boot, the bot exits and systemd starts it again after 10 seconds. The logs since November 11 show this eight times, and it recovered every time.
- On the production host, sound is ready about 6 to 7 seconds after `/play`. It took 10 to 19 seconds before. This was measured at `d2f2196`, without a person listening in Discord.
- Tests on a local dashboard check that every route needs a session, and most of the errors in the [REST table](CONTRACT.md#rest-routes).

### What is not proven

- Sound in a real Discord voice channel. No person has confirmed it since the updates of December 31. Try a YouTube video, a TikTok, a Spotify playlist, a link to an audio file and `/replay`.
- The dashboard on a real phone. Nobody has checked it. Look at the bottom bar and drag the progress bar.
- Why `/play` answered Discord too late on December 19. That stopped the bot then. A late answer is now only logged.
- Going back to an older version. [Deployment](deployment.md#go-back-to-an-older-version) has the steps.

[Known issues](known-issues.md) has the full list.

## Waiting on the owner

| Task | Why | Then |
| --- | --- | --- |
| Say whether songs start and keep playing | Nobody has confirmed sound in Discord since the updates of December 31 | Fix what he reports first |
| Open the dashboard on a phone | Nobody has checked the new layout on a real one | Fix what he reports |

## Next steps

No work is in progress. All [plans](../plans/README.md) are done and live.

1. Get the two answers above and fix what the owner reports.
2. Fix the bugs in [known issues](known-issues.md). Failed tracks that are not reported in Discord for a queue started from the dashboard are a good first one.

## What the owner has decided

- December 31, 2026: agents may fix all bugs without asking again.
- December 31, 2026: new features and visible changes wait for his OK.
- December 31, 2026: fixes that pass the tests may be pushed to the public GitHub repo.
- December 31, 2026: he no longer wants to be asked before a restart. Agents may restart the live bot with tested changes when nothing is playing. This replaces his answer from earlier that night.
- December 31, 2026: playback reliability comes first, then a faster `/play`. He did not pick dashboard looks or new features.
- December 31, 2026: `/play` is refused when the bot is playing in another voice channel.
- December 31, 2026: a DJ reaches private playlists of their own server only.
- December 31, 2026: links from any website are allowed, with checks that the file is real audio or video. This replaced a shorter list of sites.
- December 31, 2026: no custom reader for Apple Music albums and playlists for now. They [do not work](known-issues.md#playback-and-commands).
- December 31, 2026: he approved the phone layout and the name DJ Miyabi on the dashboard.
- Subagents run on Opus 5.6. GPT-6.3 Astra is for work that really needs it.

Add new decisions here with their date.
