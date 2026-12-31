# Changelog

This file follows the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) layout, newest first. There are no releases with version numbers, so entries use dates. The dates are those of the commits.

## [Unreleased]

### Changed

- On phones, the dashboard has its views in a bar at the bottom, with the current track above it. Buttons are larger, and long names no longer push them off the screen.
- The dashboard is called DJ Miyabi. It still had the bot's old name, Groove.

## [Reliable playback and dashboard] - 2026-12-31

This is the version on the production host.

### Added

- If a track fails, the bot tries it once more. Then it says so in the channel and goes on.
- The bot says so when it cannot connect to the voice channel. `/play` works again right after.
- The dashboard shows a message when something fails.
- The dashboard remembers the chosen server and waits while the bot is starting.
- The dashboard shows "Live" for a livestream.
- Documents for picking up work: `AGENTS.md` as a short entry point, a [handoff](docs/HANDOFF.md), [project rules](docs/project-rules.md), a [code contract](docs/CONTRACT.md), [development](docs/development.md), [known issues](docs/known-issues.md) and this changelog.

### Changed

- DJs reach the private playlists of their own server.
- Importing a playlist skips tracks that are already in it and says how many.
- `/playlist list` and `/playlist view` shorten a list that is too long for one message.
- The dashboard refuses settings that are out of range.
- Searching gives up after 30 seconds, and a YouTube playlist after 90.
- The bot needs Node 22.18 and Python 3.11 or newer. Most packages are updated.
- The files in `docs/` have lowercase names and match the code again.
- `docs/CHANGELOG-2026-08.md` is now [docs/debugging-2026-08.md](docs/debugging-2026-08.md).

### Fixed

- YouTube videos with an ad could fail to start.
- Skipping did nothing while the music was paused or loading.
- Auto-leave did not follow the server's setting. 0 now means never, and it also works after the bot is moved.
- Seeking in the dashboard stopped working after pause, loop or volume. It now works by touch too.
- The dashboard could show an old state after a slash command, a lost connection or a change of server.
- Removing a track that was queued twice could remove the wrong one.
- Auto-leave 0 was shown as 300 in the dashboard and saved that way.
- After too many wrong passwords the dashboard said "Invalid password". It now says to wait.
- Uploads with accents in the name kept a broken name.
- YouTube Music and mobile playlist links were not imported as playlists.

## [Failed replies and links] - 2026-12-31

### Changed

- `/extract` and the TikTok and YouTube extractors only accept web links. `/extract` says so when the text is not a link.
- `/extract` answers a failed download with a plain sentence. The details are in the log.

### Fixed

- A reply that Discord no longer accepts is logged. Before, it could stop the bot.
- A failed TikTok stream and an unusual browser cookie no longer stop the bot.

## [Startup and search] - 2026-11-11

### Added

- `/play` tries SoundCloud when YouTube finds nothing for a text search.
- Tests for a failed Discord login.

### Changed

- Commands are registered in each server the bot is in, so they appear at once.
- `/lyrics` looks for an exact match first and then compares titles.
- Looking up one YouTube video gives up after 60 seconds.
- An upload is checked for real audio, even when it has no title or length.

### Fixed

- The bot exits when it cannot log in to Discord, so systemd can start it again. Before, only the dashboard kept running.

## [Saved queues and lyrics] - 2026-08-23

### Added

- `/replay` loads the last queue, also after a restart.
- `/lyrics` finds lyrics on lrclib.net.
- `YOUTUBE_COOKIES_FILE`, against YouTube's limits.

### Changed

- Anyone in the bot's voice channel can pause and resume.
- `/nowplaying` shows more.

### Fixed

- All TikTok links failed once a cookie file was set, because of a wrong yt-dlp option.
- `/play` crashed on some YouTube thumbnails.
- Stopping during a search no longer reports a playback error.

## [Sound, security and structure] - 2026-08-22

### Added

- TikTok sound pages, and `TIKTOK_COOKIES_FILE` for age-restricted videos.
- Our own YouTube extractor, based on yt-dlp.
- ESLint, Prettier and Vitest.
- The default volume and auto-leave settings take effect.

### Changed

- The bot refuses to start without `DASHBOARD_PASSWORD`.
- The dashboard limits failed logins and checks the session for live updates.
- The dashboard's script is split into modules.
- `verbose.log` starts a new file at 10 MB.

### Removed

- `discord-player-youtubei`. Its streams failed silently.

### Fixed

- The bot joined but played no sound. The bundled ffmpeg crashed on YouTube streams, and the bot now uses the system's.

## [Downloads and new name] - 2026-04-21

### Added

- `/extract` downloads a track and sends it as a private message.

### Changed

- Groove is now called DJ Miyabi.

### Fixed

- `/extract` hung without an error, used unclear file names and did not always make an mp4.

## [Seeking] - 2026-04-20

### Added

- A progress bar you can drag, and buttons for 10 seconds back and forward.

### Fixed

- The dashboard was slow to start a track.

## [First public version] - 2026-04-19

### Added

- The bot, the dashboard, playlists and uploads.
- Importing YouTube playlists in Discord and the dashboard.

### Changed

- DJs can use other people's playlists.

### Fixed

- A YouTube link no longer adds an automatic mix.
- Several problems in the dashboard.
