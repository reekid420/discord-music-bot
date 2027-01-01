# Known issues

Updated December 31, 2026, for commit `d58b382`. Remove an entry in the same change that fixes it.

"Seen" means it happened on the live bot or in a local test. "From the code" means someone read it there and nobody has reproduced it.

## Playback and commands

- **`/play` sometimes answers Discord too late.** Seen on December 19, 2026. Discord gives a command 3 seconds. The person then sees "The application did not respond". Why it was late is not known. It no longer stops the bot.
- **Apple Music playlists and albums are not found.** Seen in a local test on December 31, 2026. Apple changed its pages and discord-player cannot read them. Links to one song with `?i=` work. The owner decided that day to skip a custom reader for now.
- **Some forms of SoundCloud and Spotify playlist links are not found.** Seen in a local test on December 31, 2026. discord-player does not open `www.soundcloud.com`, `m.soundcloud.com` and `embed.spotify.com`, or Spotify links that end in other options than `?si=`. The plain link works.
- **Old Spotify entries in saved playlists can be missing or play another song.** From the code. Tracks from a Spotify playlist or album were saved with a wrong link before December 31, 2026. Remove them and add them again.
- **Spotify and Apple Music songs in saved playlists can change their recording.** From the code. A saved playlist keeps the link and not the YouTube video, so the bot looks for a match again. It can then pick another video. `/replay` keeps the video.
- **A search that fails looks like a search without results.** From the code. discord-player hides the error, so `/play choose`, `/playlist add` and the dashboard say that nothing was found, also when YouTube could not be reached.
- **A single Spotify link shows Spotify's default picture.** From the code. Without an API key, discord-player gets no cover for it.
- **A failed track is not reported in Discord when the queue was started from the dashboard.** From the code. That queue has no text channel, and it stays that way when someone uses `/play` later. The log has the failure.

## Dashboard

- **The tabs at the top are cramped on windows from about 770 to 1,100 pixels wide.** Reported on December 31, 2026, while the phone layout was made.

## Tools

- `npm run format` rewrites files that are not formatted yet, so a small change can turn into a big one. Check `git diff` after it.
- `schema.sql` creates missing tables at start. It does not add a column to a table that exists.
- The lockfile does not fix the yt-dlp version. [Deployment](deployment.md#go-back-to-an-older-version) says how to keep the old file when you go back by hand. The update script does it by itself.

## Not tested

- No automated test plays music in a real voice channel, connects to Discord or opens the page in a browser. [Development](development.md#what-the-tests-cover) lists the commands that no test runs.
- The PM2 setup has not been checked. The production host uses systemd.
- No person has tried the menu of `/play choose`, continuing after a restart, or dragging on a real phone.
- The steps to [put back a backup](deployment.md#backups) worked on a test copy, but have not been run on the live bot.
- [Going back to an older version](deployment.md#go-back-to-an-older-version) by hand has not been tried on the live bot.
- The bot has no load test. Two servers use it.

## Limits

- One password for the whole dashboard, with the same rights for everyone.
- The dashboard's playlists and uploads are shared by all servers.
- Files from other websites can be at most 1 GB. Some must be saved before they play, and those can be at most 200 MB. [Architecture](architecture.md#files-from-other-websites) lists the formats.
- `/extract` stops at 15 minutes of music or video, 720p, and the size Discord allows.
- YouTube returns nothing for some explicit searches, even with cookies. `/play` tries SoundCloud then.
- Spotify and Apple Music links play the best match on YouTube, which can be the wrong recording. If YouTube has nothing that can be opened, a SoundCloud match plays, and that can be another version.
- A linked SoundCloud song that is encrypted cannot play. SoundCloud gives it only to its own website and app, and the bot says so. Some others play only as a 30-second preview.
- Nobody is told when a backup or its second copy fails. The [log](deployment.md#backups) says so.
- A YouTube playlist stops at 100 tracks, and so does a Spotify playlist without an API key. The bot does not say so.
- `/playlist add` and the dashboard's import take at most 200 tracks at a time, always the first ones.
- A livestream cannot be moved forward or back in the dashboard.
