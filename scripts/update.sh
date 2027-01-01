#!/usr/bin/env bash
# Updates DJ Miyabi on the server. It asks before each step, and goes back to
# the old version by itself if the new one does not start.
#
#   scripts/update.sh                asks y/n
#   scripts/update.sh --accept-all   answers yes to everything
set -Eeuo pipefail

SERVICE=dj-miyabi
YTDLP=node_modules/youtube-dl-exec/bin/yt-dlp
UNITS=${SYSTEMD_UNITS_DIR:-/etc/systemd/system} # the tests use another folder
ACCEPT_ALL=no

say() { printf '%s\n' "$@"; }
stop() { say "$*" >&2; exit 1; }

ask() {
  local answer
  if [ "$ACCEPT_ALL" = yes ]; then say "$1 yes"; return 0; fi
  read -r -p "$1 [y/n] " answer || { say; return 1; }
  [[ $answer =~ ^[Yy]([Ee][Ss])?$ ]]
}

# Run as the bot's own user, so that no file ends up belonging to root.
as_bot() {
  local user
  user=$(systemctl show -p User --value "$SERVICE")
  if [ -z "$user" ] || [ "$user" = root ]; then "$@"; return; fi
  runuser -u "$user" -- env HOME=/nonexistent "XDG_CACHE_HOME=/var/cache/$SERVICE" "$@"
}

port() { sed -n 's/^DASHBOARD_PORT=\([0-9]\{1,\}\).*/\1/p' .env | tail -n 1; }

go_back() {
  trap - ERR INT TERM
  say "That did not work. Going back to the old version."
  systemctl stop "$SERVICE" || true
  git reset -q --hard "$OLD"
  pnpm install --frozen-lockfile >/dev/null 2>&1 || true
  install -m 755 "$SAVED/yt-dlp" "$YTDLP"
  for unit in "$SAVED"/*.service "$SAVED"/*.timer; do
    if [ -f "$unit" ]; then cp "$unit" "$UNITS/"; fi
  done
  systemctl daemon-reload
  rm -rf "$SAVED"
  systemctl start "$SERVICE"
  stop "The old version is running again. To see what went wrong: journalctl -u $SERVICE -n 100"
}

# The new version has to sign in to Discord, stay up and answer on the dashboard.
wait_until_ready() {
  local since=$1 try
  for try in $(seq 1 60); do
    if journalctl -u "$SERVICE" --since "$since" --no-pager | grep 'Logged in as' >/dev/null; then
      sleep 5
      [ "$(systemctl show -p NRestarts --value "$SERVICE")" = 0 ] || return 1
      curl -fs -o /dev/null "http://127.0.0.1:$(port | grep . || echo 3000)/"
      return
    fi
    sleep 1
  done
  return 1
}

main() {
  case ${1:-} in
    '') ;;
    --accept-all) ACCEPT_ALL=yes ;;
    *) stop "Use it without anything, or with --accept-all." ;;
  esac
  [ "$(id -u)" = 0 ] || stop "Run this as root."
  cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.."
  export PATH="$PATH:$HOME/.local/share/pnpm/bin"
  [ "$(git branch --show-current)" = main ] || stop "This folder is not on the main branch."
  [ -z "$(git status --porcelain)" ] || stop "Files were changed here by hand. Look at 'git status' first."

  # ─── What is new ───
  local code=no units=no commands=no ytdlp=no count have latest unit
  say "Looking for updates..."
  git fetch -q origin main
  git merge-base --is-ancestor HEAD origin/main || stop "This copy has changes that are not on GitHub."

  count=$(git rev-list --count --no-merges HEAD..origin/main)
  if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
    say "" "New on GitHub:"
    git log --no-merges --format='  %s' HEAD..origin/main | sed -n 1,20p
    if [ "$count" -gt 20 ]; then say "  and $((count - 20)) more"; fi
    if ask "Install the new bot version?"; then code=yes; fi
  fi
  if [ $code = yes ] && ! git diff --quiet HEAD origin/main -- '*.service' '*.timer'; then
    if ask "Its service files changed too. Install them?"; then units=yes; fi
  fi
  if [ $code = yes ] && ! git diff --quiet HEAD origin/main -- src/bot/commands; then
    if ask "Slash commands changed. Show the new ones in Discord?"; then commands=yes; fi
  fi

  have=$("$YTDLP" --version)
  latest=$(curl -fsSL -o /dev/null -w '%{url_effective}' https://github.com/yt-dlp/yt-dlp/releases/latest || true)
  latest=${latest##*/}
  if [[ ! $latest =~ ^[0-9]{4}\. ]]; then
    say "Could not check for a new yt-dlp."
  elif [ "$latest" != "$have" ]; then
    if ask "Update yt-dlp from $have to $latest?"; then ytdlp=yes; fi
  fi

  if [ $code = no ] && [ $ytdlp = no ]; then
    say "Nothing installed. The bot was not touched."
    exit 0
  fi

  if pgrep -x ffmpeg >/dev/null; then say "Music is playing right now. It stops, and continues by itself after the restart."; fi
  ask "Restart the bot now?" || { say "Stopped. Nothing was changed."; exit 0; }

  # ─── Install ───
  as_bot node scripts/backup.mjs --before-update
  OLD=$(git rev-parse HEAD)
  SAVED=$(mktemp -d)
  cp "$YTDLP" "$SAVED/yt-dlp"
  trap go_back ERR INT TERM

  systemctl stop "$SERVICE"
  if [ $code = yes ]; then
    git merge -q --ff-only origin/main
    pnpm install --frozen-lockfile | tail -n 2
  fi
  # The install can bring its own yt-dlp, and pnpm can share the file with its
  # store. Put back a separate copy of the one that was here.
  install -m 755 "$SAVED/yt-dlp" "$YTDLP"
  if [ $ytdlp = yes ]; then
    "$YTDLP" -U | tail -n 1
    [ "$("$YTDLP" --version)" = "$latest" ]
  fi
  if [ $units = yes ]; then
    for unit in *.service *.timer; do
      if [ ! -f "$UNITS/$unit" ]; then
        say "$unit is new. docs/deployment.md says how to turn it on."
      elif git show "$OLD:$unit" 2>/dev/null | cmp -s - "$UNITS/$unit"; then
        cp "$UNITS/$unit" "$SAVED/"
        cp "$unit" "$UNITS/"
      elif ! cmp -s "$unit" "$UNITS/$unit"; then
        say "$unit was changed by hand on this server, so it was left alone. Compare it yourself."
      fi
    done
    systemctl daemon-reload
  fi
  as_bot node scripts/check-install.mjs

  local since
  since=$(date '+%Y-%m-%d %H:%M:%S')
  systemctl start "$SERVICE"
  say "Waiting for the bot to sign in..."
  wait_until_ready "$since"
  trap - ERR INT TERM
  rm -rf "$SAVED"

  if [ $commands = yes ]; then
    as_bot node src/bot/deploy-commands.js | tail -n 3 ||
      say "The bot runs, but Discord refused the commands. Try again: node src/bot/deploy-commands.js"
  fi
  say "Done. Running $(git rev-parse --short HEAD) with yt-dlp $("$YTDLP" --version)."
}

# In a function, because the update can replace this file while it runs.
main "$@"
exit
