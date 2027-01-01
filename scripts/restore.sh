#!/usr/bin/env bash
# Puts a backup of DJ Miyabi back. It saves what the bot has now first, and
# returns to that by itself if the bot does not start with the backup.
#
#   scripts/restore.sh                   shows the backups to pick from
#   scripts/restore.sh <file>.tar.gz     uses that file
set -Eeuo pipefail
umask 077 # the database has dashboard sign-ins in it

here=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")
# shellcheck source=scripts/common.sh
. "$here/common.sh"

MAX_SHOWN=15
WORK=
trap 'if [ -n "$WORK" ]; then rm -rf "$WORK"; fi' EXIT

go_back() {
  trap - ERR INT TERM
  say "That did not work. Putting back what the bot had before."
  systemctl stop "$SERVICE" || true
  rm -f "$DB" "$DB-wal" "$DB-shm"
  for file in "$WORK/before/"*; do
    if [ -f "$file" ]; then cp -p "$file" "$(dirname "$DB")/"; fi
  done
  systemctl start "$SERVICE"
  stop "The bot runs with its old data again. To see what went wrong: journalctl -u $SERVICE -n 100"
}

# Sets FILE to the backup the person picks.
pick() {
  local folder share on_share names name answer i=0
  folder=$(setting BACKUP_DIR ./backups)
  share=$(setting BACKUP_COPY_TO '')
  on_share=
  if [ -n "$share" ]; then
    on_share=$(timeout 30 nfs-ls "${share%/}?version=3" 2>/dev/null | awk '{print $NF}') ||
      say "The share with the second copies cannot be reached, so these are only the ones on this server."
  fi
  mapfile -t names < <(
    { ls "$folder" 2>/dev/null || true; printf '%s\n' "$on_share"; } |
      grep -E '^dj-miyabi-[0-9-]{17}.*\.tar\.gz$' | sort -ru | head -n "$MAX_SHOWN"
  )
  [ ${#names[@]} -gt 0 ] || stop "There are no backups yet."

  say "Newest first:"
  for name in "${names[@]}"; do
    i=$((i + 1))
    printf '%3d) %s%s\n' "$i" "$name" "$([ -f "$folder/$name" ] || echo '  (on the share)')"
  done
  read -r -p "Which one? [1-$i, or nothing to stop] " answer || say
  [[ $answer =~ ^[0-9]{1,3}$ ]] && [ "$answer" -ge 1 ] && [ "$answer" -le "$i" ] ||
    stop "Stopped. Nothing was changed."

  name=${names[$((answer - 1))]}
  FILE=$folder/$name
  if [ ! -f "$FILE" ]; then
    say "Getting it from the share..."
    FILE=$WORK/$name
    nfs-cat "${share%/}/$name?version=3" >"$FILE"
  fi
}

# The archive may only hold what a backup has, as plain files.
check_contents() {
  tar -tzf "$FILE" >"$WORK/list" 2>/dev/null || stop "This file is damaged, or not a backup."
  grep -qx 'miyabi.db' "$WORK/list" || stop "This is not a DJ Miyabi backup."
  if grep -qvE '^(miyabi\.db|how-to-restore\.txt|uploads/[A-Za-z0-9_-][A-Za-z0-9._-]*)$' "$WORK/list" ||
    tar -tvzf "$FILE" | grep -v '^-' >/dev/null; then
    stop "There are other things in this file than in a DJ Miyabi backup, so it was not used."
  fi
}

main() {
  [ $# -le 1 ] && [[ ${1:-} != -* ]] || stop "Use it without anything, or with one backup file."
  [ "$(id -u)" = 0 ] || stop "Run this as root."
  FILE=
  if [ -n "${1:-}" ]; then
    [ -f "$1" ] || stop "There is no file $1"
    FILE=$(readlink -f "$1")
  fi
  cd "$here/.."
  local uploads since
  DB=$(setting DB_PATH ./data/miyabi.db)
  uploads=$(setting UPLOADS_DIR ./uploads)
  WORK=$(mktemp -d /var/tmp/dj-miyabi-restore-XXXXXX)

  if [ -z "$FILE" ]; then pick; fi
  check_contents
  mkdir "$WORK/new" "$WORK/new/uploads" "$WORK/before"
  tar -xzf "$FILE" -C "$WORK/new" --no-same-owner --no-same-permissions
  chown -R --reference="$(dirname "$DB")" "$WORK/new"
  chmod 711 "$WORK"

  say "" "$(basename "$FILE") has:"
  as_bot node scripts/check-backup.mjs "$WORK/new/miyabi.db" "$uploads"
  say "" "This replaces the playlists, settings and saved queues the bot has now."
  if pgrep -x ffmpeg >/dev/null; then say "Music is playing right now. It stops."; fi
  ask "Put this backup back?" || { say "Stopped. Nothing was changed."; exit 0; }

  say "Saving what the bot has now..."
  as_bot node scripts/backup.mjs --before-restore
  systemctl stop "$SERVICE"
  for file in "$DB" "$DB-wal" "$DB-shm"; do
    if [ -f "$file" ]; then cp -p "$file" "$WORK/before/"; fi
  done
  trap go_back ERR INT TERM

  # The -wal and -shm files belong to the old database and would damage the new one
  rm -f "$DB" "$DB-wal" "$DB-shm"
  cp -p "$WORK/new/miyabi.db" "$DB"
  chmod 600 "$DB"
  for file in "$WORK/new/uploads/"*; do
    if [ -f "$file" ] && [ ! -e "$uploads/$(basename "$file")" ]; then cp -p "$file" "$uploads/"; fi
  done

  since=$(date '+%Y-%m-%d %H:%M:%S')
  systemctl start "$SERVICE"
  say "Waiting for the bot to sign in..."
  wait_until_ready "$since"
  trap - ERR INT TERM
  say "Done. To undo this, restore the newest backup that ends in before-restore."
}

main "$@"
exit
