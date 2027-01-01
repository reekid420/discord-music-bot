# Instructions for AI agents

Before doing any work in this repo:

1. Read [docs/HANDOFF.md](docs/HANDOFF.md). It says where things stand and what comes next.
2. Read [docs/project-rules.md](docs/project-rules.md). It says what needs the owner's approval, which checks must pass and how the code is written.
3. Read [docs/CONTRACT.md](docs/CONTRACT.md). It lists the routes, events, tables, settings and commands that the parts share.

The code in `src/` is the truth when a document disagrees with it. Fix the document in the same change.

- Run `npm run lint` and `npm test` before every commit. [Development](docs/development.md) has the setup and the smoke test.
- You may update and restart the live bot with tested changes when nothing is playing. Use the update script; [deployment](docs/deployment.md#update-the-live-bot) has the steps.
- Starting the bot does not register slash commands. `src/bot/deploy-commands.js` does, and so does the update script with `--accept-all` when a command changed. It changes what real servers see, so ask first.
- Before changing yt-dlp options, cookies, ffmpeg or thumbnails, read the [traps](docs/project-rules.md#traps). Each one broke the live bot once.
- The GitHub repo is public. Never print or commit `.env`, anything in `data/`, or details about the production host.
