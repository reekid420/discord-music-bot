# Known issues

Updated December 31, 2026, for commit `cb95f84`. Remove an entry in the same change that fixes it.

"Seen" means it happened on the live bot or in a local test. "From the code" means someone read it there and nobody has reproduced it.

## Playback and commands

- **A late reply can crash the whole bot.** Seen on December 19, 2026. Discord gives a command 3 seconds to answer. `/play` answered later, which failed. The error handler in `src/bot/events/interactionCreate.js` then tried to reply too, and that error stopped the process. Why the first answer was late is not known. systemd restarts the bot, and `/replay` brings the queue back.
- **Skips and stream failures look the same in the log.** Seen eleven times since November 11. The bot writes "Track skipped (stream error?)" for both.
- **Auto-leave above 300 seconds, or 0 for never, probably has no effect.** From the code. The player has its own fixed limit of 300 seconds. [Architecture](architecture.md#leaving-an-empty-channel) explains it.
- **`/replay` often starts the track too early.** From the code. The position is only saved when a track starts, is added or is skipped. `/remove` and `/shuffle` do not save the queue at all.
- **`/replay` adds to a queue that is playing.** From the code. Restored tracks have no requester, so only a DJ can remove them.
- **`/play` does not check which channel you are in.** From the code. If the bot plays in another channel, your track joins that queue.
- **`/extract` allows 25 MB, but Discord's default limit is [20 MiB](https://docs.discord.com/developers/reference#uploading-files).** From the code. Files in between probably fail when sent.
- **`/extract` does not use the cookie files.** From the code. YouTube limits and age-restricted TikToks can fail there while `/play` works. A failed download can also leave files in the temporary folder.
- **`/playlist list` and `/playlist view` may fail for long lists.** From the code. They put everything in one message, and Discord caps its length.
- **Importing a playlist twice adds every track twice.** From the code. A comment there says duplicates are skipped, but they are not.
- **Some errors show raw text to users.** From the code: `play.js:84`, `playlist.js:184`, and `extract.js:145` and `extract.js:202`, all in `src/bot/commands/`.

## Dashboard

- **It can show an old state after a slash command.** From the code. `/remove`, `/shuffle`, `/pause`, `/resume`, `/loop` and `/volume` send no update. While music plays, everything except the queue list catches up within 10 seconds.
- **Seeking can stop working for up to 10 seconds** after pause, loop or volume. From the code. The update replaces the state with one that has no progress.
- **Live updates stop after a lost connection.** From the code. The page reconnects but does not choose the server again. Reload it.
- **Auto-leave 0 is shown as 300,** and saving then stores 300. From the code.
- **Some failures look like success.** From the code. Saving settings, playing a playlist and creating a playlist do not check the answer.
- **After too many wrong passwords it still says "Invalid password".** From the code.
- **Moving a track swaps it with the other one.** From the code. Only the route exists, and the page does not use it.
- **Some bad requests answer 500 where 400 or 409 would be right.** Seen in a local test: a missing body, a file type that is not allowed, and renaming a playlist to a name that is taken.
- **The settings route accepts values out of range.** Seen in a local test. The page itself only offers valid ones.

## Tools

- `src/bot/deploy-commands.js` exits normally when registering fails. Read its output.
- `npm run format` rewrites files that are not formatted yet, so a small change can turn into a big one. Check `git diff` after it.
- `schema.sql` creates missing tables at start. It does not add a column to a table that exists.
- `pnpm audit` lists many advisories. Nobody has checked which ones this bot can reach.

## Not tested

- No automated test covers slash commands, routes, the dashboard page or real playback.
- The PM2 setup has not been checked. The production host uses systemd.
- [Going back to an older version](deployment.md#go-back-to-an-older-version) has not been tried.
- The bot has no load test. Two servers use it.

## Limits

- One password for the whole dashboard, with the same rights for everyone.
- Playlists and uploads are shared by all servers.
- YouTube returns nothing for some explicit searches, even with cookies. `/play` tries SoundCloud then.
- Spotify and Apple Music links play a matching SoundCloud track, which can be a different version.
- A YouTube playlist stops at 100 tracks.
