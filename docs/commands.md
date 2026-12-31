# Commands

What the 17 slash commands do. [CONTRACT](CONTRACT.md#slash-commands) has the table of who may use each one.

## Playing music

If a track fails, the bot tries it once more. Then it skips it and says so in the channel where the music was started.

### /play

Give it a link or some words. It joins your voice channel and starts, or adds to the queue.

It accepts:

- words, which search YouTube and then SoundCloud if YouTube finds nothing
- YouTube videos and playlists, up to 100 tracks
- SoundCloud links
- Spotify track, album and playlist links; the audio comes from SoundCloud
- TikTok videos, short links and sound pages; a sound page adds up to 3 videos

It does not take a file. Use the dashboard's [upload page](dashboard.md#upload) for that.

### /pause and /resume

Pause and continue. Anyone in the bot's channel can use them.

### /nowplaying

Shows the track, a progress bar, the volume, the loop mode and who asked for it.

### /queue

Shows 10 tracks per page with title and length.

### /lyrics

Finds lyrics on [lrclib.net](https://lrclib.net) for the current track or for the song you name. "Artist - Title" gives the best match. Long lyrics are cut at 4,000 characters.

## Skipping

### /skip

A DJ skips at once. For everyone else it counts as a vote. It also works while the music is paused or loading.

### /voteskip

Adds your vote.

- Votes needed: the number of people in the channel times the server's threshold, rounded up. The default threshold is 51%.
- If you are the only person there, it skips at once.
- You can vote once.
- If someone leaves, their vote goes and the number needed is worked out again. That alone can cause the skip.
- A vote ends after 60 seconds.
- All votes are cleared when a track starts.

## Managing the queue

| Command | What it does |
| --- | --- |
| `/stop` | Stops, clears the queue and leaves. `/replay` can bring the queue back |
| `/volume` | Sets the volume from 1 to 100 |
| `/loop` | `off`, `track` or `queue` |
| `/shuffle` | Mixes the waiting tracks |
| `/remove` | Removes the track at that position. 1 is the next track |
| `/replay` | Loads the last queue, also after a restart. It adds to a queue that is already playing |

`/replay` tries to continue the interrupted track where it stopped. The saved position is often old. [Saved queues](architecture.md#saved-queues) explains why.

## Playlists

| Command | What it does | On which playlists |
| --- | --- | --- |
| `/playlist create <name>` | Makes an empty playlist. A name has at most 50 characters | |
| `/playlist add <name> [query]` | Adds the current track, a search result or a whole YouTube playlist | Yours. DJs: also those made in this server |
| `/playlist play <name>` | Adds all its tracks to the queue | Yours, then public ones. DJs: also private ones made in this server |
| `/playlist view <name>` | Shows its track titles | Yours, then public ones. DJs: also private ones made in this server |
| `/playlist list` | Lists playlists with their number of tracks | Yours. DJs: also public ones and those made in this server |
| `/playlist share <name>` | Switches it between private and public | Yours |
| `/playlist delete <name>` | Deletes it | Yours |

A public playlist can be used in every server the bot is in. A long list or playlist ends with "and N more".

Importing a YouTube playlist skips links that are already in yours. The reply says how many. Playlists made in the dashboard are always public.

## Downloading

### /extract

Downloads a track and sends you the file in a private message. Without `url` it takes the current track.

- Formats: `mp4` (default), `webm` and `mkv` for video; `mp3`, `aac`, `ogg`, `wav` and `flac` for audio.
- The bot refuses files over 25 MB. Discord's own limit is [20 MiB by default](https://docs.discord.com/developers/reference#uploading-files), so a file between the two probably fails when it is sent.
- `mp3`, `aac` and `ogg` give the smallest files.
- You must allow private messages from server members.
- Spotify links do not work here. yt-dlp refuses them because of copy protection.

## Server settings

`/settings <key> <value>` is for administrators.

| Key | Value | Default |
| --- | --- | --- |
| DJ Role (`dj_role`) | A role mention, a role id or `none` | none |
| Vote-skip Threshold (`vote_threshold`) | 1 to 100 percent | 51 |
| Auto-leave Timeout (`auto_leave`) | 0 to 3600 seconds. 0 means never | 300 |
| Default Volume (`default_volume`) | 1 to 100, for new queues | 80 |

For example, `/settings key:DJ Role value:@DJ`.
