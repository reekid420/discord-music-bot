# DJ Miyabi

A Discord music bot you host yourself, with a web dashboard. It plays YouTube, SoundCloud, TikTok, uploaded files and links to audio files. Spotify links work too, with the audio taken from SoundCloud.

## What it does

- 17 slash commands for playback, voting, playlists, lyrics and downloads
- A dashboard with the queue, player controls, playlists, uploads and settings
- A DJ role, and vote skipping for everyone else
- Queues that can be loaded again after a restart

To run your own, follow [setup](docs/setup.md).

## How it works

The bot and the dashboard are one Node.js process with one SQLite file. `discord-player` plays the music, and yt-dlp finds the YouTube and TikTok streams. When something changes, the bot tells the open dashboards over Socket.io. There is no build step.

## Layout

| Path | Contents |
| --- | --- |
| `src/bot/` | Start, slash commands, events, player and helpers |
| `src/web/` | Web server, routes and the dashboard page |
| `src/db/` | Tables and all database access |
| `test/` | Tests |
| `docs/` | Documents |
| `data/`, `uploads/`, `logs/` | Made while running. Not in git |

## Checks

```
pnpm install --frozen-lockfile
npm run lint
npm test
```

## Documents

| Document | Contents |
| --- | --- |
| [AGENTS.md](AGENTS.md) | Entry point for AI agents |
| [Handoff](docs/HANDOFF.md) | Where things stand and what comes next |
| [Project rules](docs/project-rules.md) | Approvals, checks, code conventions and traps |
| [Contract](docs/CONTRACT.md) | Routes, events, tables, settings and permissions |
| [Architecture](docs/architecture.md) | How the parts fit together |
| [Commands](docs/commands.md) | What each slash command does |
| [Dashboard](docs/dashboard.md) | What the web page does |
| [Setup](docs/setup.md) | First start |
| [Development](docs/development.md) | Checks, tests and worktrees |
| [Deployment](docs/deployment.md) | Running, updating and fixing the live bot |
| [Known issues](docs/known-issues.md) | Bugs, untested parts and limits |
| [Changelog](CHANGELOG.md) | What changed and when |
| [Plans](plans/README.md) | Which planned work is done |
| [Debugging history](docs/debugging-2026-08.md) | How the August 2026 outages were solved |
