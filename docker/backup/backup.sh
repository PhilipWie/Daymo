#!/bin/sh
# The daily database backup of the `backup` service in compose.yaml, for the
# BusyBox shell of the PostgreSQL image.
#
#   backup.sh [loop]   makes a backup whenever the newest one is a day old
#   backup.sh now      makes one at once and prints the name of its file
#   backup.sh now --keep-all
#                      the same, but removes no old backup, for restoring
#   backup.sh healthy  fails if there is no backup of the last 26 hours
#
# Only a complete and checked dump gets the name daymo-YYYYMMDDTHHMMSSZ.dump.
# The time in that name, in UTC, is the age of a backup.
set -u
umask 077

directory=/backups
# For pg_dump, so that an unreachable database does not hold the lock for long.
export PGCONNECT_TIMEOUT=10
# Between two looks at the age of the newest backup, and after a failure.
look_every=300
retry_after=900
day=86400
# Never fewer backups than this, however old, for example after a long pause or
# with a wrong clock.
keep=3

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1" >&2; }

# A time as in the file names, without the letters, so that it compares as a number.
stamp() { date -u -d "@$1" +%Y%m%d%H%M%S; }

# The time of a backup file as such a number. Fails for any other file.
time_of() {
  name=${1##*/}
  case $name in
    daymo-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z.dump) ;;
    *) return 1 ;;
  esac
  [ -f "$1" ] && [ ! -L "$1" ] && [ -s "$1" ] || return 1
  name=${name#daymo-}
  name=${name%Z.dump}
  echo "${name%T*}${name#*T}"
}

# Whether there is a backup of the last <seconds>. A name that lies in the future,
# from a wrong clock, does not count: it would look new for a very long time.
has_backup_within() {
  now=$(date -u +%s)
  from=$(stamp $((now - $1)))
  # A few minutes ahead are only a corrected clock.
  to=$(stamp $((now + look_every)))
  for file in "$directory"/daymo-*.dump; do
    time=$(time_of "$file") || continue
    if [ "$time" -ge "$from" ] && [ "$time" -le "$to" ]; then return 0; fi
  done
  return 1
}

# The process that is waited for, and the file that it writes.
child=
partial=

stop() {
  trap '' INT TERM
  if [ -n "$child" ]; then
    kill "$child" 2>/dev/null
    wait "$child" 2>/dev/null
  fi
  if [ -n "$partial" ]; then rm -f "$partial"; fi
  exit 143
}

# In the background, as the shell handles a signal only between its commands, but
# at once while it waits.
run() {
  "$@" &
  child=$!
  wait "$child"
  status=$?
  child=
  return "$status"
}

# Why a PostgreSQL tool failed: only its own error lines, shortened. The lines
# with details, which can hold content of the database, are left out. A tool that
# was killed leaves none, so its exit status is there too.
reason() {
  echo "exit status $1. $(grep -E '^pg_(dump|restore): error:' /tmp/backup.err | head -n 2 | cut -c 1-200 | tr '\n' ' ')"
}

failed() {
  log "Backup failed: $1"
  rm -f "$partial"
  partial=
  return 1
}

# Removes backups older than the set number of days, but leaves the newest ones.
# Only after a new one, which stays whatever its time says.
remove_old() {
  oldest=$(stamp $(($(date -u +%s) - days * day)))
  # Names in the future are from a wrong clock. They are not among the newest.
  latest=$(stamp $(($(date -u +%s) + look_every)))
  left=0
  for file in "$directory"/daymo-*.dump; do
    time=$(time_of "$file") || continue
    if [ "$time" -le "$latest" ]; then left=$((left + 1)); fi
  done
  # In the order of their names, so the oldest comes first.
  for file in "$directory"/daymo-*.dump; do
    [ "$left" -gt "$keep" ] || break
    [ "$file" != "$1" ] || continue
    time=$(time_of "$file") || continue
    [ "$time" -lt "$oldest" ] || continue
    if rm -f "$file"; then
      left=$((left - 1))
      log "Removed old backup ${file##*/}"
    else
      log "Could not remove ${file##*/}"
    fi
  done
}

# Sets `made` to the new file. The caller holds the lock.
make_backup() {
  # Left by a run that was killed.
  rm -f "$directory"/.daymo-*.partial.dump
  started=$(date -u +%s)
  while
    name=daymo-$(date -u +%Y%m%dT%H%M%SZ).dump
    [ -e "$directory/$name" ]
  do
    sleep 1
  done
  partial=$directory/.${name%.dump}.partial.dump
  # The password comes from PGPASSWORD. Waiting for a lock ends: a migration
  # could hold one for long.
  run pg_dump --dbname="$DATABASE_URL" --no-password \
    --format=custom --lock-wait-timeout=60s --file="$partial" 2>/tmp/backup.err ||
    { failed "$(reason $?)"; return 1; }
  # Reads all of the file. Its list alone would not show that it is cut off.
  run pg_restore --file=/dev/null "$partial" 2>/tmp/backup.err ||
    { failed "the dump cannot be read, $(reason $?)"; return 1; }
  note=
  chmod 600 "$partial" || note=", mode not changed"
  # To the owner of the directory, so that they can copy it without root. Some
  # file systems, such as shares of macOS, refuse that.
  chown "$(stat -c %u:%g "$directory")" "$partial" 2>/dev/null || note="$note, owner not changed"
  size=$(stat -c %s "$partial")
  # On the disk before it has the name of a backup.
  sync "$partial" || { failed "could not write it to the disk"; return 1; }
  mv "$partial" "$directory/$name" || { failed "could not rename it"; return 1; }
  partial=
  sync "$directory" 2>/dev/null
  made=$directory/$name
  log "Backup $name, $size bytes, $(($(date -u +%s) - started)) s$note"
  if "$remove"; then remove_old "$made"; fi
}

remove=true
if [ "${2:-}" = --keep-all ]; then remove=false; fi

days=${DAYMO_BACKUP_DAYS:-14}
case $days in
  *[!0-9]* | 0* | ??????*)
    log "DAYMO_BACKUP_DAYS must be a whole number from 1 to 99999."
    exit 2
    ;;
esac

case ${1:-loop} in
  healthy)
    has_backup_within $((26 * 3600)) || { echo "No backup of the last 26 hours." >&2; exit 1; }
    ;;
  now)
    trap stop INT TERM
    # Waits for a backup that the loop is making.
    exec 9>/tmp/backup.lock
    run flock 9 || exit 1
    make_backup || exit 1
    echo "${made##*/}"
    ;;
  loop)
    trap stop INT TERM
    pause=$look_every
    if ! has_backup_within "$day"; then
      exec 9>/tmp/backup.lock
      # If `now` holds the lock, the next round sees its backup.
      if flock -n 9; then
        make_backup || pause=$retry_after
      fi
      exec 9>&-
    fi
    run sleep "$pause"
    # Anew from the file, so that an update of the code takes effect.
    exec sh "$0" loop
    ;;
  *)
    echo "Usage: backup.sh [loop|now [--keep-all]|healthy]" >&2
    exit 2
    ;;
esac
