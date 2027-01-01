# Dashboard

The dashboard is a web page served by the bot, on port 3000 unless `DASHBOARD_PORT` says otherwise. [CONTRACT](CONTRACT.md#rest-routes) has its routes and events.

## Signing in

There is one shared password, `DASHBOARD_PASSWORD`. A sign-in lasts 24 hours. The login form and the dashboard are the same page, so the address does not change.

- Everyone who signs in can control every server the bot is in. Keep the dashboard on a private network.
- After 10 wrong tries within 15 minutes you have to wait. The page says so.
- When the sign-in ends, the login form comes back.
- Behind HTTPS, set `DASHBOARD_SECURE_COOKIES=1`.

## Choosing a server

The list at the top has every server the bot is in. Now Playing, Queue and Settings follow the chosen server. Playlists and uploads are shared by all of them.

The browser remembers the server you chose. While the bot is starting, the page waits and tries again every 3 seconds.

## Views

Up to 768 pixels wide, the five views are in a bar at the bottom. While something plays, a strip above it shows the track with a play or pause button. Tap the track to open Now Playing. That view has the full controls, so the strip is not shown there.

### Now Playing

- Cover, title and artist
- A progress bar you can click or drag, also by touch. A livestream shows "Live" and cannot be moved. With the keyboard, the arrow keys move 5 seconds, and Home and End jump to the start and end
- Back and forward 10 seconds
- Play or pause, skip, stop, loop mode and volume

### Queue

Shows position, title, artist, length and who asked for it. You can remove a track, [change the order](#changing-the-order) or shuffle.

### Playlists

Each card shows the name, the number of tracks and whether it is public. Open one to:

- add a song by name or link, also a link to an audio or video file
- import a playlist or album from YouTube, SoundCloud or Spotify, up to 200 tracks; the page says how many were added, how many were already there and how many were left out
- remove tracks or [change the order](#changing-the-order)
- play all of it
- delete it

New playlists made here are public, so slash commands can find them.

### Changing the order

In the queue and in an open playlist, drag a track by the dots and number on its left, with a mouse or a finger. Near the top or bottom of the screen the page scrolls along. Escape puts the track back. With the keyboard, focus the handle and press the up or down arrow. Screen readers hear the new position.

- The new order is what plays, and it is saved. `/replay`, `/playlist play` and `/playlist view` use it too.
- The list does not change under your finger. If a song ends or someone adds one, you see it after you let go.
- If the track or its new place has changed meanwhile, for example because a song ended, nothing moves. The page says so and shows the current order.

### Upload

Drop a file or choose one. Only the first file is taken when you drop several. The [contract](CONTRACT.md#uploads) lists the file types. The limit is 100 MB.

Uploaded files can be played or deleted. They cannot be added to a playlist.

### Settings

DJ role, vote-skip threshold, auto-leave time and default volume. Nothing changes until you press Save.

## Live updates

The page gets [Socket.io events](CONTRACT.md#socketio-events) for the chosen server. Slash commands and buttons both send them. The page also asks for the full state when a track starts and every 10 seconds while music plays.

After a lost connection, the page connects again and picks the same server.

## When something fails

A small message at the bottom of the page says what went wrong. It goes away after 6 seconds. The result of an import shows there too, with a green border. A failed upload says so below the upload box.

## Code

The page is plain HTML, CSS and ES modules in `src/web/public/`. There is no build step, so reloading the browser shows a change. `js/reorder.js` does the dragging for both lists.
