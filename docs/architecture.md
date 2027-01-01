# Architecture

How DJ Miyabi is put together and why. [CONTRACT.md](CONTRACT.md) has the exact routes, events, tables and settings, and lists [which file owns what](CONTRACT.md#who-owns-what).

## One process

The bot and the dashboard run in one Node.js process. They share memory and one SQLite file.

```
Discord gateway                      Browser
      │                                 │ HTTP and Socket.io
┌─────▼───────┐   client events   ┌─────▼────────────────┐
│ discord.js  ├──────────────────▶│ Express + Socket.io  │
│ and player  │◀──────────────────┤ routes               │
└─────┬───────┘   direct calls    └─────┬────────────────┘
      └──────────────┬──────────────────┘
              ┌──────▼──────┐
              │   SQLite    │
              └─────────────┘
```

1. `discord-player` reports that a track started or the queue changed.
2. `src/bot/player/setup.js` saves the queue and emits an event on the Discord client.
3. `src/web/server.js` hears it and sends it to the browsers watching that server.

Routes go the other way by calling the player directly. This needs no message broker, which suits a bot for a few servers. The cost is that a crash or restart takes both parts down.

## Starting up

`src/bot/index.js` works in this order:

1. Check the required environment variables. Exit with status 1 if one is missing.
2. Open the database and run `schema.sql`.
3. Create the player and register the extractors.
4. Load every file in `src/bot/commands/` and `src/bot/events/`.
5. Start the dashboard.
6. Log in to Discord. If that fails, exit with status 1 so systemd tries again.

The dashboard is up before the login finishes. Until then the server list answers 503, and the page tries again every 3 seconds.

## Main libraries

| Job | Library |
| --- | --- |
| Discord | `discord.js` 14 |
| Playback and queues | `discord-player` 7 |
| SoundCloud, Spotify, Apple Music, Vimeo, ReverbNation | `@discord-player/extractor` |
| Uploads, and files from other websites | our own `WebFileExtractor`, with `ffprobe` and `ffmpeg` |
| YouTube and TikTok | our own extractors on `src/bot/utils/ytdlp.js`, which starts yt-dlp through `youtube-dl-exec`. `/extract` starts it in `src/bot/utils/extractMedia.js` |
| Web server and live updates | `express` 5, `socket.io` 4 |
| Uploads | `multer`, and `mediaplex` to check the audio |
| Database | `better-sqlite3` |
| Checks | ESLint 10, Prettier, Vitest |

`package.json` has the versions. Node 22.18 and pnpm 11 are the oldest supported versions.

## Where tracks come from

The extractors are registered in this order in `src/bot/player/setup.js`. The first one that accepts the query handles it. `WebFileExtractor` has the lowest priority, so it is always tried last.

1. The defaults from `@discord-player/extractor`, without its extractor for files. `SoundCloudOpenExtractor`, `SpotifyLinkExtractor` and `AppleMusicLinkExtractor` take the place of the SoundCloud, Spotify and Apple Music ones
2. `WebFileExtractor`
3. `TikTokExtractor`
4. `YoutubeDlpExtractor`

To change the order, change the `loadMulti` and `register` calls there.

- **Plain text** goes to YouTube search. This keeps YouTube's automatic mixes out of the queue. If YouTube finds nothing, `/play` tries SoundCloud once and says so.
- **YouTube** goes through yt-dlp, which returns a direct stream address. A playlist stops at 100 tracks. For a video with an ad, YouTube refuses the normal address for some seconds. If that wait is over a second, the bot uses YouTube's HLS audio, which works at once. If there is none, it waits for at most 15 seconds.
- **TikTok** handles videos, short links and sound pages. For a sound page it reads TikTok's public embed page, checks up to 5 videos and queues up to 3.
- **SoundCloud** gives most songs from big labels to its own website and app only: encrypted, or as a 30-second preview. The bot does not work around that. `src/bot/player/SoundCloudOpenExtractor.js` leaves them out of searches, also when a Spotify or Apple Music link needs a match. A link to an encrypted song is refused with a message that says why, and such a song in a playlist is skipped the same way. A link to a preview plays the preview.
- **Spotify and Apple Music** links only describe a song. `src/bot/player/originalAudio.js` takes the sound from YouTube. It makes one search of 10 results when the song is about to play, and `src/bot/player/songMatch.js` puts them in order by title, artist, channel and length. Live versions, covers, karaoke, remixes and changed speeds lose, unless the Spotify title names them. If nothing fits well, the closest length wins. If the best two videos cannot be opened, the library takes an open song from SoundCloud, which can be another version.
- The track keeps its Spotify or Apple Music details. The video is in its `bridgedTrack`, and is saved with the queue. Seeking, `/replay` and the resume after a restart use the same video.
- **Spotify playlists and albums** need one correction. Without an API key, the library gives their tracks a wrong address. `src/bot/player/SpotifyLinkExtractor.js` puts in the right one, so the tracks can be saved and opened again.
- **Apple Music songs** need their artist, which the library can no longer read from Apple's pages. `src/bot/player/AppleMusicLinkExtractor.js` asks Apple's public iTunes lookup, which needs no key. If that fails, the library's own answer is used.

`discord-player-youtubei` was removed in August 2026 because its streams failed silently.

## Files from other websites

A link that no site's own extractor takes goes to `src/bot/player/WebFileExtractor.js`. It opens the link itself and follows up to 5 redirects. Then it checks the file:

1. The file extension, the content type and the first bytes must agree.
2. `ffprobe` reads the start and must find sound.

If the file is refused, `/play` and the dashboard say so. Otherwise ffmpeg gets the data. It never gets the address. The file is checked again when it starts to play, because the site can answer differently.

- Formats: MP3, AAC, M4A, MP4, MOV, Ogg, Opus, FLAC, WAV, WebM and MKV. A web page or a text playlist is refused.
- Internet radio in these formats works too.
- The limit is 1 GB. Some MP4 files can only be read as a whole. Those are saved first, up to 200 MB and 60 seconds.
- If the connection breaks, the bot tries again and goes on from the same place, if the site allows it.

The checks are in `src/bot/utils/mediaCheck.js` and `src/bot/utils/webFile.js`. `/extract` uses them for its finished file.

## Starting quickly

- `/play` joins the voice channel while the song is still being looked up. If the lookup fails, it leaves again.
- A search for words gets the best match and its stream address in one yt-dlp run.
- With `choose`, `/play` lists 5 results without their stream addresses and does not join early. The picked track goes to the player as it was found, so only its stream address is looked up then.
- A YouTube or TikTok lookup is kept for an hour. A YouTube stream address is kept until 10 minutes before it expires. Both are only in memory.
- While a track plays, the bot gets the address of the next YouTube track, in `src/bot/player/prefetch.js`. For a Spotify or Apple Music track it finds the video first. Other tracks in the queue are not searched for yet.
- The YouTube match of a Spotify or Apple Music song is kept for a day, in memory.
- Saved playlists and `/replay` build YouTube, SoundCloud and TikTok tracks from stored details, in `src/bot/player/savedTracks.js`. `/replay` also does this for Spotify and Apple Music songs; saved playlists do not store the artist, so these are looked up. Other tracks, and tracks without a stored length, are looked up.

## When a track fails

`src/bot/player/playbackGuard.js` watches for tracks that end without playing. The player reports those as finished.

- A track counts as failed after less than 5 seconds of sound, or less than half of a shorter track.
- It gets one more try, with a new stream address. After that the bot skips it and says so in the text channel.
- A track with no stream at all is skipped and reported at once.
- A failed track is not repeated by loop mode.
- A YouTube HLS address that gives no sound for 6 seconds is replaced by the normal one (`src/bot/player/hlsTimeout.js`). This does not count as a failed try and is only logged.

The message goes to the channel where the queue was started with a slash command. A queue started from the dashboard has no channel, so the failure is only logged.

If the voice connection is not ready within 20 seconds, the bot says so and drops the queue. `/play` then starts fresh.

## Time limits for yt-dlp

| Use | Limit |
| --- | --- |
| Search, one video, stream address, TikTok lookup | 30 seconds |
| YouTube playlist | 90 seconds |
| TikTok stream | None. It ends when the player's ffmpeg ends |
| `/extract` | 5 minutes for the whole download |

At the limit the process is killed.

## ffmpeg

The parts find ffmpeg in different ways:

| Use | Which ffmpeg |
| --- | --- |
| Playback | `discord-player` runs `ffmpeg` from `PATH`. If there is none, it looks for `avconv` and for npm packages that are not installed here |
| `/extract` and files from other websites | `FFMPEG_BIN`, or `ffmpeg` from `PATH` when it is not set |
| Checking files | `ffprobe` next to `FFMPEG_BIN`, or from `PATH` when it is not set |

Uploads, TikToks and files from other websites are written to the player's ffmpeg by `src/bot/player/feedPlayer.js`. The usual `pipe()` can fail there on Node 26. It also ends the source when the player's ffmpeg ends.

Install the distribution's ffmpeg and all of them work. The systemd unit also sets `FFMPEG_BIN`.

The order was read from `@discord-player/ffmpeg` 7.2.0. The [August 2026 notes](debugging-2026-08.md) describe an earlier version that tried the faulty `ffmpeg-static` package first. That package is no longer installed.

## Saved queues

The queue is saved to SQLite when a track starts, is added, skipped or paused, every 15 seconds while there is a current track, and when the bot shuts down normally. After a restart it continues by itself, or `/replay` loads it. A queue that plays to its end is deleted, unless its last track failed. `/stop` and a restart keep it.

After a normal restart, the music goes on where it stopped. After `/stop` or a crash, the position can be up to 15 seconds old. A track stopped in its first 5 seconds starts from the beginning, and a livestream starts at live.

### Continuing after a restart

After login, `src/bot/player/autoResume.js` continues each queue that was playing when the bot went down, also after a crash. It joins the old voice channel, keeps the volume and loop mode, and says so in the old text channel once there is sound. This needs all of the following. Otherwise the queue waits for `/replay`.

- The queue was playing. One that was paused, stopped or left by the bot does not count.
- It was saved in the last 15 minutes. That covers an update, a reboot or a short Discord outage. Later, music that starts by itself would surprise people.
- The voice channel exists, the bot may join and speak there, and a person is in it.
- Nobody asked for music first, with a command or on the dashboard. The bot gets the stream address before it takes the queue, so a person can still be first during that time.

A queue that brings the bot down is not retried forever. Its mark is removed before the attempt and comes back after one minute of sound. If the bot goes down or is restarted within that minute, the queue waits for `/replay`.

Continued tracks have no requester, so only a DJ can remove them.

## Leaving an empty channel

`src/bot/events/voiceStateUpdate.js` starts a countdown when the bot is alone in its channel. It uses the server's `auto_leave_s` setting, and 0 means it never leaves. Someone joining stops the countdown.

The bot checks this when a track starts and when anyone's voice state changes, so it also works after the bot is moved. A countdown that is already running keeps its old length when the setting changes. Setting 0 does stop it.

The player's own timer is off, in `src/bot/utils/queueOptions.js`.

## Logs

The bot writes to standard output, which systemd keeps. Player debug messages go to `logs/verbose.log`. At 10 MB it becomes `verbose.log.old`, and the previous `.old` becomes `.older`. Player heartbeats below 100 ms are left out.

## Adding things

### A slash command

1. Add `src/bot/commands/<name>.js`. Export `data`, a `SlashCommandBuilder`, and `execute(interaction)`.
2. Add it to [CONTRACT](CONTRACT.md#slash-commands) and [commands](commands.md).
3. After approval, [register it with Discord](deployment.md#register-slash-commands) and restart the bot. It is loaded at start without any other change.

### A route

1. Add `src/web/routes/<name>.js`. Export a function that takes the client and returns a router.
2. Mount it in `src/web/server.js` below `authMiddleware`.
3. Add it to [CONTRACT](CONTRACT.md#rest-routes).
