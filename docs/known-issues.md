# Known issues

Updated December 31, 2026, for commit `d2f2196`. Remove an entry in the same change that fixes it.

"Seen" means it happened on the live bot or in a local test. "From the code" means someone read it there and nobody has reproduced it.

## Playback and commands

- **`/play` sometimes answers Discord too late.** Seen on December 19, 2026. Discord gives a command 3 seconds. The person then sees "The application did not respond". Why it was late is not known. It no longer stops the bot.
- **A refused link gets an unclear answer.** From the code. `/play` says "Something went wrong with that song", also when the link is not a real audio or video file. A clearer answer is being built.
- **yt-dlp can keep running after a TikTok is skipped.** From the code. A fix is being built, together with one for TikTok playback on Node 26.
- **Opening YouTube's HLS audio has no time limit.** From the code. A track can hang there. A limit is being built.
- **Apple Music playlists and albums are not found.** Seen in a local test on December 31, 2026. Apple changed its pages and discord-player cannot read them. Links to one song with `?i=` work.
- **Some forms of SoundCloud and Spotify playlist links are not found.** Seen in a local test on December 31, 2026. discord-player does not open `www.soundcloud.com`, `m.soundcloud.com` and `embed.spotify.com`, or Spotify links that end in other options than `?si=`. The plain link works.
- **A failed track is not reported in Discord when the queue was started from the dashboard.** From the code. That queue has no text channel, and it stays that way when someone uses `/play` later. The log has the failure.

## Tools

- `npm run format` rewrites files that are not formatted yet, so a small change can turn into a big one. Check `git diff` after it.
- `schema.sql` creates missing tables at start. It does not add a column to a table that exists.
- The lockfile does not fix the yt-dlp version. [Deployment](deployment.md#update-the-live-bot) says how to keep the old file.

## Not tested

- No automated test plays music in a real voice channel, connects to Discord or opens the page in a browser. [Development](development.md#what-the-tests-cover) lists the commands that no test runs.
- The PM2 setup has not been checked. The production host uses systemd.
- [Going back to an older version](deployment.md#go-back-to-an-older-version) has not been tried.
- The bot has no load test. Two servers use it.

## Limits

- One password for the whole dashboard, with the same rights for everyone.
- The dashboard's playlists and uploads are shared by all servers.
- Files from other websites can be at most 1 GB. Some must be saved before they play, and those can be at most 200 MB. [Architecture](architecture.md#files-from-other-websites) lists the formats.
- `/extract` stops at 15 minutes of music or video, 720p, and the size Discord allows.
- YouTube returns nothing for some explicit searches, even with cookies. `/play` tries SoundCloud then.
- Spotify and Apple Music links play a matching SoundCloud track, which can be a different version.
- A YouTube playlist stops at 100 tracks, and so does a Spotify playlist without an API key. The bot does not say so.
- `/playlist add` and the dashboard's import take at most 200 tracks at a time, always the first ones.
- A livestream cannot be moved forward or back in the dashboard.
