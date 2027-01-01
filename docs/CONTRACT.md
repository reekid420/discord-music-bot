# Code contract

What the parts of DJ Miyabi agree on. Change this page in the same commit as the code.

- [Who owns what](#who-owns-what)
- [Signing in](#signing-in)
- [REST routes](#rest-routes)
- [Socket.io events](#socketio-events)
- [Track object](#track-object)
- [Database tables](#database-tables)
- [Environment variables](#environment-variables)
- [Slash commands](#slash-commands)

## Who owns what

| Part | File |
| --- | --- |
| Start order, required settings, loading commands and events | `src/bot/index.js` |
| Registering commands with Discord | `src/bot/deploy-commands.js` |
| One slash command each | `src/bot/commands/*.js` |
| The song menu of `/play` with `choose`, and clicks on it | `src/bot/utils/songMenu.js` |
| The "Added to Queue" message of `/play` | `src/bot/utils/addedEmbed.js` |
| Running a command or a click on the song menu, and catching its errors | `src/bot/events/interactionCreate.js` |
| Leaving an empty channel, also checked when a track starts; dropping votes of people who leave | `src/bot/events/voiceStateUpdate.js` |
| Bot status text, and continuing queues after login | `src/bot/events/ready.js` |
| Player, extractor order, player events | `src/bot/player/setup.js` |
| Switch to the normal YouTube address when HLS gives no sound for 6 s | `src/bot/player/hlsTimeout.js` |
| Failed tracks, one more try, notices in the text channel | `src/bot/player/playbackGuard.js` |
| Options for a new queue | `src/bot/utils/queueOptions.js` |
| YouTube | `src/bot/player/YoutubeDlpExtractor.js` |
| TikTok | `src/bot/player/TikTokExtractor.js` |
| Correct addresses for Spotify playlists and albums | `src/bot/player/SpotifyLinkExtractor.js` |
| Artist, length and cover of a linked Apple Music song | `src/bot/player/AppleMusicLinkExtractor.js` |
| Writing a stream to the player's ffmpeg | `src/bot/player/feedPlayer.js` |
| Importing a playlist or album into a saved playlist | `src/bot/player/importPlaylist.js` |
| Uploads and files from other websites | `src/bot/player/WebFileExtractor.js` |
| Opening a link to a file | `src/bot/utils/webFile.js` |
| Checking that a file is audio or video | `src/bot/utils/mediaCheck.js` |
| Preparing the next track | `src/bot/player/prefetch.js` |
| Kept lookups | `src/bot/player/ExpiringCache.js` |
| Saving and restoring tracks without a lookup | `src/bot/player/savedTracks.js` |
| Songs SoundCloud does not give to other players | `src/bot/player/SoundCloudOpenExtractor.js` |
| The sound of Spotify and Apple Music songs | `src/bot/player/originalAudio.js` |
| Choosing the original among YouTube results | `src/bot/player/songMatch.js` |
| Opening a track's sound (`onBeforeCreateStream`) | `src/bot/player/openStream.js` |
| Joining voice during a lookup | `src/bot/utils/earlyJoin.js` |
| Requests from another voice channel, and whether someone asked for music since the start | `src/bot/utils/voiceClaim.js` |
| Downloads for `/extract`, and their limits | `src/bot/utils/extractMedia.js` |
| Running yt-dlp for playback, and its time limits | `src/bot/utils/ytdlp.js` |
| Track object | `src/bot/utils/trackDto.js` |
| DJ and voice channel checks | `src/bot/utils/permissions.js` |
| Vote skip | `src/bot/utils/voteSkip.js` |
| Saved queues | `src/bot/utils/queuePersist.js` |
| Continuing a queue after a restart | `src/bot/player/autoResume.js` |
| Choosing a search engine, playlist links | `src/bot/utils/urlHelpers.js` |
| Retrying on SoundCloud | `src/bot/utils/searchFallback.js` |
| Lyrics lookup | `src/bot/utils/lyrics.js` |
| Durations, progress bar, safe thumbnails | `src/bot/utils/formatters.js` |
| `logs/verbose.log` | `src/bot/utils/logger.js` |
| Tables | `src/db/schema.sql` |
| All database access, default settings and their ranges | `src/db/database.js` |
| Express, Socket.io, bot events to the browser | `src/web/server.js` |
| Login, sessions, login limit | `src/web/middleware/auth.js` |
| Queue output, voice channel choice, player state | `src/web/helpers.js` |
| REST routes | `src/web/routes/*.js` |
| Dashboard page | `src/web/public/` |
| Requests from the page and their error messages | `src/web/public/js/api.js` |
| Updating the live bot | `scripts/update.sh` |
| Checking a new version before it starts | `scripts/check-install.mjs` |
| Backups | `scripts/backup.mjs`, `scripts/copy-backups.mjs`, `scripts/restore.sh` |
| Fakes for tests | `test/helpers/` |

## Signing in

`POST /api/login` checks the password and sets the cookie `miyabi_session`. The cookie is `httpOnly` and `sameSite=lax`, and lasts 24 hours. It is `secure` only when `DASHBOARD_SECURE_COOKIES=1`. Sessions are in the `sessions` table.

After 10 failed logins from one address within 15 minutes, login answers 429 with a `Retry-After` header. It says how many seconds are left.

Logging out also closes the live connections of that session.

`/api/login` and `/api/logout` work without a session. Every other path under `/api` answers 401 `{"error":"Not authenticated"}` without one. Everyone who signs in has the same rights in every server the bot is in.

## REST routes

Bodies are JSON unless noted. Errors look like `{"error":"<text>"}`. `guild` is a Discord server id.

These hold for every route:

- An unhandled error answers 500 `Internal server error`. JSON that cannot be read answers 400, and a JSON body over 100 kB answers 413. Both come before the session check. A missing body answers 400 on routes that need one, and 401 on `/api/login`.
- An unknown address under `/api` answers 404 `Not found`, or 401 without a session. Any other unknown `GET` path answers with the dashboard page, and other methods answer Express's own 404 page.

### Login

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `POST /api/login` | `{password}` | `{success:true}` and the cookie | 401 wrong password, 429 too many tries, 503 no password set |
| `POST /api/logout` | none | `{success:true}` | |

### Servers and player

| Method and path | Body or query | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/guilds` | | `[{id, name, icon, memberCount}]` | 503 `starting` until Discord is ready |
| `GET /api/player` | `?guild` | The [player state](#player-state) | 400 no guild |
| `GET /api/player/search` | `?query` | `{tracks}`, at most 5. A link is opened, words search YouTube | 400 no query, 500 |
| `POST /api/player/play` | `{guild, query}` | `{success, track, isPlaylist, trackCount?}` | 400 field missing, no voice channel, a link that is not an audio or video file, or one to an encrypted SoundCloud song, 404 unknown guild, 500 |
| `POST /api/player/seek` | `{guild, position}` in ms | `{success, position}` | 400 no guild, 404 nothing playing, 500 |
| `POST /api/player/skip` | `{guild}` | `{success}` | 400 no guild, 404 no queue |
| `POST /api/player/pause` | `{guild}` | `{success}` | 400 no guild, 404 no queue |
| `POST /api/player/resume` | `{guild}` | `{success}` | 400 no guild, 404 no queue |
| `POST /api/player/stop` | `{guild}` | `{success}` | 400 no guild, 404 no queue |
| `POST /api/player/loop` | `{guild, mode}`: 0 off, 1 track, 2 queue | `{success, mode}` | 400 no guild or other mode, 404 no queue |
| `POST /api/player/volume` | `{guild, volume}` | `{success, volume}` | 400 no guild, 404 no queue |

- In the `play` answer, `track` is the title of the track or playlist.
- Volume is held between 1 and 100. A missing, unreadable or zero volume becomes 80.
- Playing from the dashboard uses the bot's voice channel. If it is in none, it takes the first channel with a person in it.

### Player state

`GET /api/player` and the `playerState` event send the same object, from `buildPlayerState` in `src/web/helpers.js`.

| Field | Meaning |
| --- | --- |
| `guildId` | Server id |
| `active` | Whether there is a current track |
| `queue` | Waiting tracks |
| `currentTrack` | [Track object](#track-object) |
| `isLive` | Whether it is a livestream |
| `progress` | `{current, currentLabel, total, totalLabel}`, with times in ms and labels like `1:23` |
| `volume` | 1 to 100 |
| `paused` | true or false |
| `repeatMode` | 0 off, 1 track, 2 queue |

When `active` is false, only `guildId`, `active` and `queue` are sent.

### Queue

Positions start at 1, and 1 is the next track. A position must be a whole number inside the queue.

| Method and path | Body or query | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/queue` | `?guild` | `{tracks}`, empty when nothing is queued | 400 no guild |
| `DELETE /api/queue/:position` | `?guild&id?` | `{success}` | 400 bad position, 404 no queue, 409 another track is there now |
| `POST /api/queue/shuffle` | `{guild}` or `?guild` | `{success}` | 400 no guild, 404 no queue |
| `POST /api/queue/move` | `{guild, from, to, id, toId}` | `{success}` | 400 no guild, no ids or bad position, 404 no queue, 409 the queue has changed |

`move` takes one track to the new position. The others keep their order. `id` and `toId` are the ids of the tracks the page showed at `from` and `to`. If either is no longer there, nothing moves.

Removing, moving and shuffling here save the queue for `/replay` and prepare the new next track.

### Playlists

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/playlists` | | Playlist rows, each with `trackCount` | |
| `GET /api/playlists/:id` | | The row with `tracks` | 404 |
| `POST /api/playlists` | `{name, ownerId, guildId?, is_public?}` | The new row | 400 field missing, 409 the owner has that name already |
| `PUT /api/playlists/:id` | `{name?, is_public?}` | The changed row | 400 no field or empty name, 404, 409 the owner has that name already |
| `DELETE /api/playlists/:id` | | `{success}` | 404 |
| `POST /api/playlists/:id/tracks` | `{title, url, duration_ms?, thumbnail?}` | `{success, trackCount}` | 400 field missing, 404 |
| `DELETE /api/playlists/:id/tracks/:trackId` | | `{success}` | 404 no such track in this playlist |
| `POST /api/playlists/:id/tracks/:trackId/move` | `{before}`: id of the track it goes in front of, `null` for the end | `{success}` | 400 bad `before`, 404 no such track in this playlist, 409 `before` is not in it |
| `POST /api/playlists/:id/play` | `{guild}` | `{success, added, total}` | 400 no guild, empty playlist or no voice channel, 404 unknown playlist or guild, 500 |
| `POST /api/playlists/:id/import` | `{url}` | `{success, added, skipped, total, cut, playlistTitle}` | 400 no url or no tracks found, 404, 500 |

`import` takes the first 200 tracks of a playlist or album, or the best match of any other link. `total` is how many were found and `cut` how many were left out because of the limit. It skips links that are already in the playlist. If the database refuses one track, none are added. Names are saved without spaces around them.

The dashboard sends `dashboard` as `ownerId` and makes its playlists public, so slash commands can find them.

### Uploads

| Method and path | Body | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/upload` | | Rows from `local_files` | |
| `POST /api/upload` | Multipart field `file` | The new row | 400 no file, wrong field, file type not allowed or not audio, 413 over 100 MB, 500 not saved |
| `POST /api/upload/:id/play` | `{guild}` | `{success, title}` | 400 no guild or no voice channel, 404 unknown file or guild, 500 |
| `DELETE /api/upload/:id` | | `{success}`, also when the file was already gone | 400 file is outside the uploads folder, 404, 500 file cannot be deleted |

Allowed file types: `.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.opus`, `.webm`. The server also reads the file and refuses it if it finds no audio.

### Settings

| Method and path | Body or query | Success | Errors |
| --- | --- | --- | --- |
| `GET /api/settings` | `?guild` | `{settings, roles:[{id, name, color}]}` | 400 no guild, 404 unknown guild |
| `POST /api/settings` | `{guild, dj_role_id?, vote_threshold?, auto_leave_s?, default_volume?}` | The changed row | 400 no guild, no setting, unknown setting or bad value, 404 unknown guild |

The route and `/settings` use the same ranges, from `SETTING_RANGES` in `src/db/database.js`:

| Setting | Allowed | Default |
| --- | --- | --- |
| `dj_role_id` | A role of that server, or `null` | `null` |
| `vote_threshold` | 0.01 to 1. `/settings` takes 1 to 100 percent | 0.51 |
| `auto_leave_s` | Whole number from 0 to 3600. 0 means never | 300 |
| `default_volume` | Whole number from 1 to 100 | 80 |

If one value is wrong, nothing is saved.

## Socket.io events

The handshake checks the same session cookie and fails with `unauthorized` without it. The server closes the connection when the session expires. Each server has a room called `guild:<id>`.

| Event | Direction | Data | When |
| --- | --- | --- | --- |
| `selectGuild` | Browser to server | The guild id as a string of digits | The user picks a server, and after every reconnect. The socket leaves the previous room and joins the new one. The server checks the session again and closes the connection if it has ended |
| `playerState` | Server to browser | The [player state](#player-state) | After `selectGuild`, to that page only. After pause, resume, loop or volume from Discord or the dashboard, and after stop from the dashboard, to the whole room |
| `trackStart` | Server to browser | `{guildId, track, queue}` | A track starts |
| `queueUpdate` | Server to browser | `{guildId, queue}` | Tracks are added, removed, shuffled, moved or skipped, or the queue ends |
| `playerDisconnect` | Server to browser | `{guildId}` | The queue is deleted: `/stop`, auto-leave, a kick or a failed voice connection |

The track in `trackStart` comes from `serializeTrack`, like every other track. The page asks for the full state after it.

Inside the process these are emitted on the Discord client. `src/bot/player/setup.js` sends them all, `/remove` and `/shuffle` send `playerQueueUpdate`, and `src/web/server.js` listens. `playerQueueEdited` goes the other way: the queue routes, `/remove` and `/shuffle` send it, and `setup.js` listens.

| Event | Arguments |
| --- | --- |
| `playerTrackStart` | `guildId, track, queue` |
| `playerQueueUpdate` | `guildId, queue` |
| `playerDisconnect` | `guildId` |
| `playerQueueEdited` | `queue` |

## Track object

`serializeTrack` in `src/bot/utils/trackDto.js` returns:

| Field | Meaning |
| --- | --- |
| `title` | Title |
| `artist` | Artist or channel |
| `duration` | Text such as `3:45` |
| `durationMs` | Length in ms |
| `thumbnail` | Picture address |
| `url` | Page address |
| `requestedBy` | Discord tag, or `Unknown`. Tracks played from the dashboard have no requester |

Tracks in a queue also have `position`, starting at 1, and `id`, a string. Two copies of a song have different ids.

## Database tables

One SQLite file in WAL mode. [`src/db/schema.sql`](../src/db/schema.sql) has the full definitions. Times are Unix seconds.

| Table | Holds | Notes |
| --- | --- | --- |
| `guild_settings` | `guild_id`, `dj_role_id`, `vote_threshold`, `auto_leave_s`, `default_volume`, `created_at` | A row is made when a setting is first changed. Until then the [defaults](#settings) apply |
| `playlists` | `id`, `owner_id`, `guild_id`, `name`, `is_public`, `created_at` | One owner cannot use a name twice |
| `playlist_tracks` | `id`, `playlist_id`, `title`, `url`, `duration_ms`, `thumbnail`, `track_order`, `added_at` | Deleted with the playlist. The same track can be in it twice. `track_order` is a REAL: a moved track gets the number halfway between its neighbours, and the playlist is numbered again when there is none left |
| `local_files` | `id`, `filename`, `filepath`, `title`, `duration_ms`, `uploaded_at` | `filepath` is an absolute path |
| `sessions` | `token`, `created_at`, `expires_at` | Dashboard sign-ins. Never print these rows |
| `queue_snapshots` | `guild_id`, `payload`, `saved_at` | One saved queue per server. The payload is JSON: `{current, position, tracks, volume, repeatMode, voiceChannelId, textChannelId, interrupted}`, with `position` in ms. Only a queue with `interrupted: true` continues by itself. A track is `{url, title, author, thumbnail, durationMs}`, and `soundUrl` for a Spotify or Apple Music song whose sound is known. Older rows lack the last four fields, and the oldest tracks have only `url` and `title` |

## Environment variables

They come from `.env`. [`.env.example`](../.env.example) is the template.

| Variable | Default | Use |
| --- | --- | --- |
| `DISCORD_TOKEN` | Required | Bot token |
| `CLIENT_ID` | Required | Discord application id |
| `DASHBOARD_PASSWORD` | Required | Dashboard password |
| `GUILD_ID` | none | Registers commands for this server only. The running bot does not read it |
| `DASHBOARD_PORT` | `3000` | Dashboard port. 0 takes a free one. Anything outside 0 to 65535 becomes 3000 |
| `DASHBOARD_SECURE_COOKIES` | off | Set to `1` when the dashboard is served over HTTPS |
| `DB_PATH` | `./data/miyabi.db` | Database file |
| `UPLOADS_DIR` | `./uploads` | Uploaded audio |
| `BACKUP_DIR` | `./backups` | Where `scripts/backup.mjs` saves. The bot itself does not use it |
| `BACKUP_COPY_TO` | none | `nfs://` address of a folder for a second copy, used by `scripts/copy-backups.mjs` |
| `YOUTUBE_COOKIES_FILE` | none | Netscape cookie file for YouTube |
| `TIKTOK_COOKIES_FILE` | none | Netscape cookie file for age-restricted TikToks |
| `FFMPEG_BIN` | `ffmpeg` | ffmpeg for `/extract` and for files from other websites. `ffprobe` must be next to it. The systemd unit sets it. [Architecture](architecture.md#ffmpeg) explains playback |

The bot exits with status 1 when a required one is missing.

## Slash commands

[Commands](commands.md) explains what each one does. The checks are in the command files and `src/bot/utils/permissions.js`.

| Who | Commands |
| --- | --- |
| Anyone | `/nowplaying`, `/queue [page]`, `/lyrics [query]`, `/extract [url] [format]`, `/playlist` except `play` |
| Anyone in a voice channel | `/play <query> [choose]`, `/playlist play <name>`, `/replay` |
| In the bot's voice channel | `/pause`, `/resume`, `/voteskip`, `/skip`, `/remove <position>` |
| DJ in the bot's voice channel | `/stop`, `/volume <1-100>`, `/loop <off\|track\|queue>`, `/shuffle` |
| Administrator | `/settings <key> <value>` |

- When the bot is in no channel, any voice channel counts as the bot's channel.
- `/play`, `/playlist play` and `/replay` are refused when the bot is in another voice channel, unless it is idle and alone there. Then it moves.
- Only the person who ran `/play` can use its song menu. The voice channel is checked again at the pick.
- `/replay` is also refused while something is playing.
- A DJ has Administrator, Manage Channels, or the role set with `/settings dj_role`.
- `/skip` from someone who is not a DJ counts as a vote.
- `/remove` works on your own tracks. A DJ can remove any track.
- `/settings` relies on Discord's default permission for the command. A server admin can change who may use it in Discord's own settings.
- With `/playlist`, a DJ also reaches the private playlists made in the same server, but not those made in another one.
- `/playlist delete` and `/playlist share` are for the owner of the playlist.
