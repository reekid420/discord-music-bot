# shellcheck shell=bash
# Shared by update.sh and restore.sh. Both run as root, in the bot's folder.

SERVICE=dj-miyabi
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

# setting NAME DEFAULT: a value from .env
setting() {
  local value
  value=$(sed -n "s/^$1=//p" .env | tail -n 1 | sed "s/^[\"']\(.*\)[\"']\$/\1/")
  printf '%s\n' "${value:-$2}"
}

# The bot has to sign in to Discord, stay up and answer on the dashboard.
wait_until_ready() {
  local since=$1 try
  for try in $(seq 1 60); do
    if journalctl -u "$SERVICE" --since "$since" --no-pager | grep 'Logged in as' >/dev/null; then
      sleep 5
      [ "$(systemctl show -p NRestarts --value "$SERVICE")" = 0 ] || return 1
      curl -fs -o /dev/null "http://127.0.0.1:$(setting DASHBOARD_PORT 3000)/"
      return
    fi
    sleep 1
  done
  return 1
}
