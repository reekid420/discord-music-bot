# Dashboard

The dashboard is a web page served by the bot, on port 3000 unless `DASHBOARD_PORT` says otherwise. [CONTRACT](CONTRACT.md#rest-routes) has its routes and events.

## Signing in

There is one shared password, `DASHBOARD_PASSWORD`. A sign-in lasts 24 hours. The login form and the dashboard are the same page, so the address does not change.

- Everyone who signs in can control every server the bot is in. Keep the dashboard on a private network.
- After 10 wrong tries within 15 minutes you have to wait. The page still says "Invalid password" then.
- Behind HTTPS, set `DASHBOARD_SECURE_COOKIES=1`.

## Choosing a server

The list at the top has every server the bot is in. Now Playing, Queue and Settings follow the chosen server. Playlists and uploads are shared by all of them.

## Views

Up to 768 pixels wide, the five views are in a bar at the bottom. While something plays, a strip above it shows the track with a play or pause button. Tap the track to open Now Playing. That view has the full controls, so the strip is not shown there.

### Now Playing

- Cover, title and artist
- A progress bar you can click or drag. With the keyboard, the arrow keys move 5 seconds, and Home and End jump to the start and end
- Back and forward 10 seconds
- Play or pause, skip, stop, loop mode and volume

### Queue

Shows position, title, artist, length and who asked for it. You can remove a track or shuffle. There is no way to change the order.

### Playlists

Each card shows the name, the number of tracks and whether it is public. Open one to:

- add a song by name or link
- import a YouTube playlist
- remove tracks
- play all of it
- delete it

New playlists made here are public, so slash commands can find them.

### Upload

Drop a file or choose one. Only the first file is taken when you drop several. The [contract](CONTRACT.md#uploads) lists the file types. The limit is 100 MB.

Uploaded files can be played or deleted. They cannot be added to a playlist.

### Settings

DJ role, vote-skip threshold, auto-leave time and default volume. Nothing changes until you press Save.

## Live updates

The page gets [Socket.io events](CONTRACT.md#socketio-events) for the chosen server. While music plays, it also asks for the full state every 10 seconds, because the events carry no progress. Some slash commands send no event. [Known issues](known-issues.md#dashboard) lists what can look out of date.

## Code

The page is plain HTML, CSS and ES modules in `src/web/public/`. There is no build step, so reloading the browser shows a change.
