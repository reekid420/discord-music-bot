# Handoff

Updated December 31, 2026, about 9:37 PM Eastern. If this page disagrees with `src/`, the code is right.

## Start here

1. Ask the owner whether the bot has had problems since the last update. Those come first.
2. Read the [project rules](project-rules.md) and the [code contract](CONTRACT.md).
3. Set up a worktree with [development](development.md).
4. Then take the first open item under [Next steps](#next-steps).

## Where things stand

### What is live

- The production host and GitHub `main` have commit `d58b382`, from the evening of December 31, 2026. The [changelog](../CHANGELOG.md) says what is new in it.
- The bot runs in `/opt/dj-miyabi` as its own user, `miyabi`, with the systemd units in this repo. It can write only to `data/`, `uploads/` and `logs/`.
- A backup runs every night at 04:30, and then a second copy goes to an NFS share on a NAS. [Deployment](deployment.md#backups) says what is in it. `dj-miyabi-restore` puts one back. It was tried on the live bot on December 31, 2026, with a file from the share.
- Updates go through `dj-miyabi-update` on the server. [Deployment](deployment.md#update-the-live-bot) has the steps.
- The bot and the dashboard are one process. A restart stops the music in every server and takes the dashboard down for a moment. Music that was playing should then [continue by itself](architecture.md#continuing-after-a-restart).
- Two Discord servers use it.

### What you can rely on

- Lint is clean at `d58b382`, and all tests pass on Node 26.15: 707 in Vitest, and 60 in plain Node with the ones for the backups. [Development](development.md#what-the-tests-cover) says what they cover.
- When Discord is unreachable at boot, the bot exits and systemd starts it again after 10 seconds. The logs since November 11 show this eight times, and it recovered every time.
- On the production host, sound was ready about 6 to 7 seconds after `/play`, down from 10 to 19. This was measured at `d2f2196`, without a person listening in Discord. Spotify and Apple Music links took about 8 seconds there at `d58b382`, because the bot searches YouTube first.

### What is not proven

- Sound in a real Discord voice channel. Nobody has played a song there since the updates of December 31.
- The song menu of `/play choose`, continuing after a restart, and dragging on a real phone. The tests cover the code, but no person has tried them.
- The rest of the dashboard on a real phone, above all the bottom bar and the progress bar.
- Going back to an older version by hand. [Deployment](deployment.md#go-back-to-an-older-version) has the steps.
- Why `/play` answered Discord too late on December 19. That stopped the bot then. A late answer is now only logged.

[Known issues](known-issues.md) has the full list.

## Waiting on the owner

| Task | Why | Then |
| --- | --- | --- |
| Play a YouTube video, a Spotify link, a TikTok and a link to an audio file in Discord | Nobody has confirmed sound since the updates of December 31 | Fix what he reports first |
| Use `/play` with `choose` and pick a song | No person has tried the menu | Fix what he reports |
| Stay in the voice channel while the bot restarts | No person has heard the music continue | Fix what he reports |
| Open the dashboard on a phone and drag a track in the queue | Nobody has checked it on a real one | Fix what he reports |

## Next steps

No work is in progress. All [plans](../plans/README.md) are done and live.

1. Get the answers above and fix what the owner reports.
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
- December 31, 2026, evening: he approved six features: an own user for the bot, regular backups, continuing after a restart, drag to reorder, a choice of search results in `/play`, and an update script.
- December 31, 2026, evening: the second copy of the backups goes to an NFS share he chose. Each backup is one compressed file that he can put back.
- December 31, 2026, evening: the choice of search results is an option that is off by default.
- December 31, 2026, evening: updates go through the update script.
- December 31, 2026, evening: registering the slash commands was approved for that round only. The rule is still to ask first.
- Subagents run on Opus 5.6. GPT-6.3 Astra is for work that really needs it.

Add new decisions here with their date.
