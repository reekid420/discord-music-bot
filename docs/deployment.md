# Deployment

Running the bot on a Linux server, updating it and fixing it. The production host uses systemd on Debian 13.

Tested changes may go live when nothing is playing. [Project rules](project-rules.md#get-approval-first) has the approvals. These commands run on the server as root, in bash, in the bot's folder.

## First install

These steps put the bot in `/opt/dj-miyabi` and run it as its own user, `miyabi`. That user has no password and no login. It can read the code but only change `data/`, `uploads/` and `logs/`, so a break-in through the bot does not hand over the server. Run them as root.

1. Follow [setup](setup.md) steps 1 to 5 in `/opt/dj-miyabi`. Use absolute paths in `.env` or paths that start with `./`.
2. Make the user and give it its folders:

```bash
cd /opt/dj-miyabi
useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin miyabi
mkdir -p data uploads logs /var/backups/dj-miyabi
chown -R miyabi:miyabi data uploads logs /var/backups/dj-miyabi
chmod 700 data uploads logs /var/backups/dj-miyabi
chown root:miyabi .env
chmod 640 .env
sed -i 's#^BACKUP_DIR=.*#BACKUP_DIR=/var/backups/dj-miyabi#' .env
```

3. If the bot is in another folder, or `node` is not in `/usr/bin`, change the paths in the three `dj-miyabi*` unit files.
4. Install and start it:

```bash
cp dj-miyabi.service dj-miyabi-backup.service dj-miyabi-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now dj-miyabi dj-miyabi-backup.timer
ln -s /opt/dj-miyabi/scripts/update.sh /usr/local/bin/dj-miyabi-update
ln -s /opt/dj-miyabi/scripts/restore.sh /usr/local/bin/dj-miyabi-restore
journalctl -u dj-miyabi -n 50 --no-pager
```

If the server has a firewall, allow the dashboard port only from your own network.

Cookie files belong in `data/`. yt-dlp writes to them, so they must belong to `miyabi`. Code and packages belong to root, so run git, pnpm and the update script as root.

## Update the live bot

```bash
dj-miyabi-update
```

It asks y/n before each change. With `--accept-all` it answers yes to everything. That also registers changed slash commands and restarts while music is playing, so check first that both are allowed. The steps are:

1. Show what is new on GitHub, and whether the service files, the slash commands or yt-dlp have changed.
2. Say so when music is playing. A restart stops it in every server.
3. Back up the database.
4. Install, load the new version once without signing in, and look up a song.
5. Restart, and check that the bot signs in and the dashboard answers.
6. Register the slash commands, if they changed and you said yes.

If step 4 or 5 fails, the script goes back to the old version and starts it. It does not put the database back. It stops before changing anything when files were edited by hand, or when the copy has commits that are not on GitHub.

A queue that was playing [continues by itself](architecture.md#continuing-after-a-restart) if someone is still in the voice channel. People can bring back the others with `/replay`.

## Backups

`dj-miyabi-backup.timer` saves the bot every night at 04:30 to `BACKUP_DIR`. Each backup is one file, such as `dj-miyabi-2026-12-31-043000.tar.gz`, with the database and the uploaded songs in it. It is safe while the bot runs, and each file is checked.

It keeps the newest 14, plus 5 each from before updates and before restores. When the disk is nearly full it keeps fewer, but never less than 3. `.env` and the cookie files are not in a backup, because they hold passwords.

These backups are on the same disk as the bot. They help after a mistake or a damaged file, and not after a broken disk. The [second copy](#second-copy-on-an-nfs-share) is for that.

```bash
systemctl start dj-miyabi-backup                       # make one now
journalctl -u dj-miyabi-backup -n 5 --no-pager         # see how the last one went
ls -l /var/backups/dj-miyabi
```

### Put a backup back

```bash
dj-miyabi-restore                    # shows the backups to pick from
dj-miyabi-restore <file>.tar.gz      # uses that file, from any folder
```

It shows what is in the backup and asks y/n. Then it saves what the bot has now, puts the backup back and restarts the bot. If the bot does not start, it returns to the old data by itself. To undo a restore later, restore the newest file that ends in `before-restore`.

The list also has the files that are only on the NFS share. Uploaded songs that are newer than the backup stay in `uploads/`, but the dashboard no longer lists them.

On a new server, do the [first install](#first-install) first, with a new `.env`.

### Second copy on an NFS share

After each nightly backup, `dj-miyabi-backup-copy` copies what is new to a folder on an NFS share, and reads it back to compare. It needs no mount, so it also works in a container that may not mount anything. To turn it on:

1. Make a folder for it on the share.
2. Install the programs and the unit, as root:

```bash
apt install libnfs-utils
echo 'BACKUP_COPY_TO=nfs://<server>/<export>/<folder>' >> .env
cp dj-miyabi-backup-copy.service /etc/systemd/system/
systemctl daemon-reload
systemctl start dj-miyabi-backup-copy
journalctl -u dj-miyabi-backup-copy -n 5 --no-pager
```

- It never changes or deletes anything on the share, so old backups stay there until you remove them. Each one is as large as all uploaded songs together.
- If the share is away, it tries again every 30 minutes, 12 times a day at most. The next night also copies what is missing.
- The share must accept NFS version 3. Version 4 failed on a share that refuses changes to file permissions.
- The bot itself cannot open the share when that only accepts ports below 1024, which is the usual setting. Only this unit may use those ports.

## Register slash commands

```bash
runuser -u miyabi -- node src/bot/deploy-commands.js
```

The update script offers this when a command changed. Run it yourself after the bot joins a new server. It changes what people see in Discord, so ask the owner first. If `GUILD_ID` is set in `.env`, only that server is updated. If one server fails, the others are still tried and the script exits with status 1.

## Go back to an older version

The update script does this by itself when a new version does not start. To do it later by hand, use these steps. They have not been tried on the production host.

```bash
git log --oneline -n 20
git switch --detach <old-commit>
cp node_modules/youtube-dl-exec/bin/yt-dlp /root/yt-dlp-keep
pnpm install --frozen-lockfile
install -m 755 /root/yt-dlp-keep node_modules/youtube-dl-exec/bin/yt-dlp
systemctl restart dj-miyabi
```

The package install can bring another yt-dlp, so these lines keep the one that works. Use `install`, not `cp`, to put it back. pnpm can share that file with its own store, and `cp` would change both.

If the commands differ between the versions, register them again. To return to the newest code, run `git switch main`, then the update script.

The database stays as it is. So far every schema change only added tables, and older code ignores those. If a version changed an existing table, put back the [backup](#backups) from before that update.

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
