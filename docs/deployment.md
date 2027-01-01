# Deployment

Running the bot on a Linux server, updating it and fixing it. The production host uses systemd on Debian 13.

Tested changes may go live when nothing is playing. [Project rules](project-rules.md#get-approval-first) has the approvals. These commands run on the server, in bash.

## First install

1. Follow [setup](setup.md) steps 1 to 5 on the server.
2. Edit `dj-miyabi.service` for that machine. Set `User`, `WorkingDirectory` and the path to `node` in `ExecStart`. Keep the `FFMPEG_BIN` line.
3. Install and start it:

```bash
sudo cp dj-miyabi.service /etc/systemd/system/dj-miyabi.service
sudo systemctl daemon-reload
sudo systemctl enable --now dj-miyabi
sudo journalctl -u dj-miyabi -n 50 --no-pager
```

If the server has a firewall, allow the dashboard port only from your own network.

## Update the live bot

This stops the music in every server, so first check that nothing is playing. Open the dashboard and look at Now Playing for each server, or read the player's last lines:

```bash
sudo journalctl -u dj-miyabi -n 500 --no-pager | grep -F '[Player]' | tail -n 20
```

If a server has a `Now playing` line without a later `Queue empty in` or `Left`, it is still in use. A paused track counts as playing. The log only shows recent lines, so trust the dashboard if they differ.

1. Note the commit that is running, in case you need to go back:

```bash
cd /path/to/discord-music-bot
git rev-parse --short HEAD
git status --short
```

If `git status` lists changed files, stop and find out why first.

2. Save the yt-dlp file. It is not in the lockfile. A package install can replace it with the newest version, or with a copy pnpm kept from an earlier install:

```bash
node_modules/youtube-dl-exec/bin/yt-dlp --version
cp node_modules/youtube-dl-exec/bin/yt-dlp ~/yt-dlp-before-update
```

3. Get the new code:

```bash
git pull --ff-only
pnpm install --frozen-lockfile
```

4. If `dj-miyabi.service` changed, compare it with the installed one before copying it. Then run `sudo systemctl daemon-reload`.
5. If commands were added or changed, [register them](#register-slash-commands). That needs the owner's approval.
6. Check again that nothing is playing. Then restart and watch the log:

```bash
sudo systemctl restart dj-miyabi
sudo journalctl -u dj-miyabi -n 50 --no-pager
```

7. Look for `[Ready] Logged in as ...`. Then play something and open the dashboard.

A queue that was playing [continues by itself](architecture.md#continuing-after-a-restart) if someone is still in the voice channel. People can bring back the others with `/replay`.

## Register slash commands

```bash
node src/bot/deploy-commands.js
```

Run this after adding or changing a command, and after the bot joins a new server. It changes what people see in Discord, so ask the owner first. If `GUILD_ID` is set in `.env`, only that server is updated. If one server fails, the others are still tried and the script exits with status 1.

## Go back to an older version

These steps have not been tried on the production host.

```bash
git switch --detach <old-commit>
pnpm install --frozen-lockfile
cp --remove-destination ~/yt-dlp-before-update node_modules/youtube-dl-exec/bin/yt-dlp
node_modules/youtube-dl-exec/bin/yt-dlp --version
sudo systemctl restart dj-miyabi
```

The `cp` line puts back the yt-dlp file saved before the update. Keep `--remove-destination`. pnpm can share that file with its own store, and a plain `cp` would change both.

If the commands differ between the versions, register them again. To return to the newest code later, run `git switch main` and update as usual.

The database stays as it is. So far every schema change only added tables, and older code ignores those. Before an update that changes an existing table, stop the bot and copy the file from `DB_PATH` together with its `-wal` and `-shm` files, if they are there.

## When the server starts without a network

The bot exits when it cannot log in to Discord. systemd starts it again after 10 seconds, with no limit on the number of tries. The dashboard goes down and up with it. In the logs since November 11, 2026, it recovered all eight times.

A wrong token makes it retry in the same way, so read the error. A timeout does not mean the token is wrong.

## PM2 instead of systemd

`pm2.ecosystem.config.cjs` is included for people who prefer PM2. The production host does not use it, and it was not tested for this page.

```bash
pnpm add -g pm2
pm2 start pm2.ecosystem.config.cjs
pm2 startup systemd
pm2 save
```

- It does not set `FFMPEG_BIN`. ffmpeg must be on `PATH`.
- It waits 5 seconds between restarts. It gives up after 10 starts in a row that each last less than 10 seconds, so a long network outage can leave the bot stopped.
- Its logs go to `logs/error.log` and `logs/out.log`. PM2 does not shorten them without an extra module.

## Troubleshooting

| Problem | Likely cause | What to do |
| --- | --- | --- |
| The bot exits with "Missing required env var" | `.env` is missing or incomplete | See the [settings](CONTRACT.md#environment-variables) |
| A command is missing in Discord | It was not registered in that server | [Register the commands](#register-slash-commands) |
| "Unknown command" | The bot was not restarted after the command was added | Restart it |
| "Missing Access" | The bot lacks permissions | Invite it again with the ones in [setup](setup.md#2-invite-the-bot) |
| It joins but there is no sound | ffmpeg is missing or broken | Run `ffmpeg -version`. Then read [ffmpeg](architecture.md#ffmpeg) |
| Every YouTube link says "This content isn't available, try again later" | YouTube is limiting the bot | Set `YOUTUBE_COOKIES_FILE` and restart. The block lasts up to an hour |
| A YouTube video fails with 403 | YouTube blocked that request | Try again, or use a SoundCloud link |
| Every TikTok link fails with "Usage: yt-dlp" | A wrong yt-dlp option in the code | See [traps](project-rules.md#traps) |
| One TikTok fails | It is private, blocked in the region or age-restricted | For age limits, set `TIKTOK_COOKIES_FILE` |
| The dashboard does not open | The bot is down, or the firewall blocks the port | Check `systemctl status dj-miyabi`, then the firewall |
| The dashboard returns to the login form at once | Over plain HTTP, `DASHBOARD_SECURE_COOKIES=1` stops the browser from keeping the cookie | Remove that setting or use HTTPS |
| The right password is refused | 10 wrong tries | Wait 15 minutes |
| The bot stays in an empty channel | Auto-leave waits 300 seconds by default, and 0 turns it off | Change it with `/settings` |
| The channel says "Couldn't connect to the voice channel" | The voice connection took longer than 20 seconds | Run `/play` again |
| The channel says "Couldn't play" | The track failed twice, or has no stream | Read the log lines before `[Player] Could not play` |
| The package install stops and asks for Python | `python3` is older than 3.11 | Install a newer Python |

For more detail about playback, read `logs/verbose.log`. Do not share it, because it contains links and names.
