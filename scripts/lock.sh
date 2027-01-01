# The lock of a Compose project, so that scripts/restore.sh and scripts/update.sh
# never run at the same time. Read with `.` after `project` and `fail` are set.

# The lock is a container that never starts: Docker gives a name only once.
lock=$project-restore-lock
lock_id=""

# When a process started. With its ID, this names one process for good: the ID
# alone is used again, above all after a restart of the machine. Prints nothing
# if there is no such process.
process_start() {
  if [ -d /proc/self ]; then
    # Ticks since this start of the machine, which the clock does not move.
    [ -r "/proc/$1/stat" ] &&
      echo "$(cat /proc/sys/kernel/random/boot_id) $(sed 's/.*) //' "/proc/$1/stat" | cut -d ' ' -f 20)"
  else
    LC_ALL=C TZ=UTC ps -o lstart= -p "$1"
  fi
}
create_lock() {
  # The image would otherwise bring a volume with it.
  lock_id=$(docker create --name "$lock" --label "daymo.restore.pid=$$" \
    --label "daymo.restore.started=$started_at" --tmpfs /var/lib/postgresql "$1")
}
lock_label() { docker inspect --format "{{index .Config.Labels \"daymo.restore.$2\"}}" "$1"; }

# take_lock <image of db>: sets `lock_id`, or returns 1 if another run holds the
# lock. The caller removes the container `lock_id` at its end.
take_lock() {
  local other pid start now
  started_at=$(process_start $$) || fail "Could not find out when this script started."
  if create_lock "$1" 2>/dev/null; then return 0; fi
  lock_id=""
  other=$(docker inspect --format '{{.Id}}' "$lock") || fail "Could not create the container $lock."
  pid=$(lock_label "$other" pid)
  start=$(lock_label "$other" started)
  now=$(process_start "$pid" 2>/dev/null) || now=""
  if [ -n "$now" ]; then
    [ "$now" != "$start" ] || return 1
  else
    # It can be there and hidden from this user, as with `hidepid` for /proc.
    case $(LC_ALL=C kill -0 "$pid" 2>&1) in
      "" | *"not permitted"*) return 1 ;;
    esac
  fi
  # Left by a run that was killed. By its ID, so that no newer lock goes.
  docker rm --volumes "$other" >/dev/null
  create_lock "$1"
}
