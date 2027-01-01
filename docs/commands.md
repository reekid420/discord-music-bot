# Commands

What the 17 slash commands do. [CONTRACT](CONTRACT.md#slash-commands) has the table of who may use each one.

## Playing music

If a track fails, the bot tries it once more. Then it skips it and says so in the channel where the music was started.

### /play

Give it a link or some words. It joins your voice channel and starts, or adds to the queue.

If the bot is busy in another voice channel, it refuses and tells you which one. If it is idle and alone there, it moves to you. `/playlist play` and `/replay` do the same.

It accepts:

- words, which search YouTube and then SoundCloud if YouTube finds nothing
- YouTube videos and playlists, up to 100 tracks
- SoundCloud links; many songs from big labels only play on SoundCloud's own website and app, and the bot says so. If SoundCloud only gives a 30-second preview, the bot plays that and says so
- Spotify track, album and playlist links; the bot plays the original recording from YouTube, or a match from SoundCloud if YouTube has none
- links to one Apple Music song, which play the same way
- TikTok videos, short links and sound pages; a sound page adds up to 3 videos
- links to audio and video files and internet radio on any website; [architecture](architecture.md#files-from-other-websites) lists the formats. If the link is something else, the bot says so

Set `choose` to True to pick the song yourself. It is off unless you turn it on.

- The bot shows the first 5 results with title, artist and length. They come from SoundCloud if YouTube finds nothing.
- Only you can pick or cancel. The bot joins your voice channel after you pick.
- The menu closes after 60 seconds, and also stops working when the bot restarts. Nothing is added then.
- With a link, `choose` does nothing.

You cannot attach a file. Use the dashboard's [upload page](dashboard.md#upload) for that.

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
| `/replay` | Loads the last queue, also after a restart. While something is playing it is refused, so use `/stop` first |

After a restart, music that was playing continues by itself if someone is still in the voice channel. `/replay` is for the other cases.

`/replay` continues the interrupted track close to where it stopped. [Saved queues](architecture.md#saved-queues) explains how. The restored tracks count as yours, so you can remove them.

## Playlists

| Command | What it does | On which playlists |
| --- | --- | --- |
| `/playlist create <name>` | Makes an empty playlist. A name has at most 50 characters | |
| `/playlist add <name> [query]` | Adds the current track, a link, a search result, or a whole YouTube, SoundCloud or Spotify playlist or album, up to 200 tracks | Yours. DJs: also those made in this server |
| `/playlist play <name>` | Adds all its tracks to the queue | Yours, then public ones. DJs: also private ones made in this server |
| `/playlist view <name>` | Shows its track titles | Yours, then public ones. DJs: also private ones made in this server |
| `/playlist list` | Lists playlists with their number of tracks | Yours. DJs: also public ones and those made in this server |
| `/playlist share <name>` | Switches it between private and public | Yours |
| `/playlist delete <name>` | Deletes it | Yours |

A public playlist can be used in every server the bot is in. A long list or playlist ends with "and N more".

Importing a playlist or album skips links that are already in yours. The reply says how many, and whether some were left out. Apple Music albums and playlists [do not work](known-issues.md#playback-and-commands). Playlists made in the dashboard are always public.

## Downloading

### /extract

Downloads a track and sends you the file in a private message. Without `url` it takes the current track.

- Formats: `mp4` (default), `webm` and `mkv` for video; `mp3`, `aac`, `ogg`, `wav` and `flac` for audio.
- At most 15 minutes long. Video is sent up to 720p. Livestreams are refused.
- Discord tells the bot how large the file may be. A server can have a higher limit than a private message, so a file can still be refused when it is sent.
- One download per person, and two in total. A download is stopped after 5 minutes.
- The bot checks that the result is real audio or video before it sends it.
- An uploaded file that is playing cannot be downloaded, because it has no link.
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
