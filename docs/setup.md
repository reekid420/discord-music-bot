# Setup

How to get your own copy of the bot running for the first time. To work on the code afterwards, see [development](development.md). For a server that stays on, see [deployment](deployment.md).

The commands work in bash and fish.

## 1. Make the Discord application

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and create an application.
2. On the Bot page, reset the token and copy it. This is `DISCORD_TOKEN`.
3. Leave the privileged intents off. The bot needs none.
4. On General Information, copy the Application ID. This is `CLIENT_ID`.

## 2. Invite the bot

1. Open OAuth2, then URL Generator.
2. Choose the scopes `bot` and `applications.commands`.
3. Choose these permissions: View Channels, Send Messages, Embed Links, Read Message History, Use Slash Commands, Connect and Speak.
4. Open the address it makes and pick your server.

## 3. Install what it needs

- Node.js 22.18 or newer
- pnpm 11 or newer
- ffmpeg from your Linux distribution, on `PATH`. The package must include `ffprobe`
- Python 3.11 or newer as `python3`, which yt-dlp needs. Without it the package install stops

Then:

```
git clone https://github.com/reekid420/discord-music-bot.git
cd discord-music-bot
pnpm install --frozen-lockfile
```

Check with `node --version`, `python3 --version` and `ffmpeg -version`.

## 4. Fill in the settings

```
cp .env.example .env
```

Edit `.env`. `DISCORD_TOKEN`, `CLIENT_ID` and `DASHBOARD_PASSWORD` are required. [CONTRACT](CONTRACT.md#environment-variables) explains every setting.

- Remove the `GUILD_ID` line, or put a real server id there. The template has a placeholder that is not a valid id.
- Set `YOUTUBE_COOKIES_FILE` if you can. Without it YouTube may block the bot for up to an hour. It is a cookie file in Netscape format, exported from a browser that is signed in. Keep it in `data/`, which git ignores.

## 5. Register the commands

```
node src/bot/deploy-commands.js
```

- Without `GUILD_ID`, it registers the commands in every server the bot is in. Run it again after inviting the bot to a new server.
- With `GUILD_ID`, it registers them in that server only.

Either way they should show up right away. If registering fails, the script says so and exits with status 1.

## 6. Start it

```
pnpm start
```

Look for `[Ready] Logged in as ...`. The dashboard is at `http://localhost:3000`.

If something fails, see [troubleshooting](deployment.md#troubleshooting).
