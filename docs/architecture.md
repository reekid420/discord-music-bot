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

The dashboard is up before the login finishes, so for a moment it can show no servers.

## Main libraries

| Job | Library |
| --- | --- |
| Discord | `discord.js` 14 |
| Playback and queues | `discord-player` 7 |
| SoundCloud, Spotify, Apple Music, Vimeo, ReverbNation, files | `@discord-player/extractor` |
| YouTube and TikTok | our own extractors on `src/bot/utils/ytdlp.js`, the only file that starts yt-dlp (through `youtube-dl-exec`) |
| Web server and live updates | `express` 5, `socket.io` 4 |
| Uploads | `multer`, and `mediaplex` to check the audio |
| Database | `better-sqlite3` |
| Checks | ESLint 10, Prettier, Vitest |

`package.json` has the versions. Node 22 or newer is needed.

## Where tracks come from

The extractors are registered in this order in `src/bot/player/setup.js`. The first one that accepts the query handles it.

1. The defaults from `@discord-player/extractor`
2. `TikTokExtractor`
3. `YoutubeDlpExtractor`

To change the order, change the `loadMulti` and `register` calls there.

- **Plain text** goes to YouTube search. This keeps YouTube's automatic mixes out of the queue. If YouTube finds nothing, `/play` tries SoundCloud once and says so.
- **YouTube** goes through yt-dlp, which returns a direct stream address. A playlist stops at 100 tracks. Looking up one video gives up after 60 seconds.
- **TikTok** handles videos, short links and sound pages. For a sound page it reads TikTok's public embed page, checks up to 5 videos and queues up to 3.
- **Spotify and Apple Music** links only provide the title and artist. The audio comes from a matching SoundCloud track, because that is the only extractor here that can stand in for another. The match can be a different version of the song.

`discord-player-youtubei` was removed in August 2026 because its streams failed silently.

## ffmpeg

Playback and `/extract` find ffmpeg in different ways:

| Use | Which ffmpeg |
| --- | --- |
| Playback | `discord-player` runs `ffmpeg` from `PATH`. If there is none, it tries other names and then npm packages, `ffmpeg-static` among them |
| `/extract` | `FFMPEG_BIN`, or `ffmpeg` from `PATH` when it is not set |

Install the distribution's ffmpeg and both work. The systemd unit also sets `FFMPEG_BIN`. The `ffmpeg-static` package reads that variable too, so its own faulty build stays unused. It is no longer in `package.json`, but `@discordjs/voice` still brings it in.

This was read from the installed versions, `@discord-player/ffmpeg` 7.2.0 and `ffmpeg-static` 5.3.0. The [August 2026 notes](debugging-2026-08.md) describe an earlier version that tried `ffmpeg-static` first.

## Saved queues

The queue is saved to SQLite when a track starts, is added or is skipped. `/replay` loads it again. A queue that plays to its end is deleted. `/stop` and a restart keep it.

The position in the track is only saved at those same moments. A long track therefore usually starts from the beginning or from the last time something was added.

## Leaving an empty channel

Two timers run when everyone leaves:

- Our own, in `src/bot/events/voiceStateUpdate.js`, uses the server's `auto_leave_s` setting. 0 turns it off.
- The one in `discord-player` is fixed at 300 seconds wherever we start playback.

The shorter one wins, so 0 or anything above 300 seconds probably has no effect. This comes from reading the code and has not been tested.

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
