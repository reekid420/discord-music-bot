# Known issues

Updated December 31, 2026, for commit `f3d2cf8`. Remove an entry in the same change that fixes it.

"Seen" means it happened on the live bot or in a local test. "From the code" means someone read it there and nobody has reproduced it.

## Playback and commands

- **`/play` sometimes answers Discord too late.** Seen on December 19, 2026. Discord gives a command 3 seconds. The person then sees "The application did not respond". Why it was late is not known. It no longer stops the bot.
- **`/replay` adds to a queue that is playing.** Seen in a test, which is marked as expected to fail. Restored tracks also have no requester, so only a DJ can remove them.
- **`/replay` often starts the track too early.** From the code. The position is only saved when a track starts, is added or is skipped. Removing, shuffling and moving do not save the queue at all.
- **`/play` does not check which channel you are in.** From the code. If the bot plays in another channel, your track joins that queue.
- **`/play` can show raw error text.** From the code, in `src/bot/commands/play.js`.
- **A failed track is not reported in Discord when the queue was started from the dashboard.** From the code. That queue has no text channel, and it stays that way when someone uses `/play` later. The log has the failure.
- **`/playlist add` searches YouTube for other links.** From the code. A SoundCloud or Spotify link is treated as search words. The dashboard opens those links properly.
- **`/extract` allows 25 MB, but Discord's default limit is [20 MiB](https://docs.discord.com/developers/reference#uploading-files).** From the code. Files in between probably fail when sent.
- **`/extract` does not use the cookie files and has no time limit.** From the code. YouTube limits and age-restricted TikToks can fail there while `/play` works. A failed download can also leave files in the temporary folder.

## Dashboard

- **Requests to `/api/player` without a body answer 500.** Seen in a local test. JSON that cannot be read does the same on every route. The page itself always sends a body.
- **An unknown address under `/api` answers with the dashboard page and status 200.** Seen in a local test.

## Tools

- `src/bot/deploy-commands.js` exits normally when registering fails. Read its output.
- `npm run format` rewrites files that are not formatted yet, so a small change can turn into a big one. Check `git diff` after it.
- `schema.sql` creates missing tables at start. It does not add a column to a table that exists.
- The lockfile does not fix the yt-dlp version. [Deployment](deployment.md#update-the-live-bot) says how to keep the old file.

## Not tested

- No automated test plays audio, connects to Discord or opens the page in a browser. [Development](development.md#what-the-tests-cover) lists the commands that no test runs.
- The PM2 setup has not been checked. The production host uses systemd.
- [Going back to an older version](deployment.md#go-back-to-an-older-version) has not been tried.
- The bot has no load test. Two servers use it.

## Limits

- One password for the whole dashboard, with the same rights for everyone.
- The dashboard's playlists and uploads are shared by all servers.
- YouTube returns nothing for some explicit searches, even with cookies. `/play` tries SoundCloud then.
- Spotify and Apple Music links play a matching SoundCloud track, which can be a different version.
- A YouTube playlist stops at 100 tracks.
- A livestream cannot be moved forward or back in the dashboard.
