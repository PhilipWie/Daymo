#!/usr/bin/env bash
# Restores a backup of the Compose stack, see README.
#
#   scripts/restore.sh                        lists the backups
#   scripts/restore.sh <file> [--yes]         restores one of them
#     --yes             does not ask before the present data is replaced
#     --without-backup  makes no backup of the present data first
#
# It works on the Compose project of this directory, `daymo` by default.
# COMPOSE_PROJECT_NAME, COMPOSE_FILE and COMPOSE_ENV_FILES choose another one.
# The database steps are in `docker/backup/restore.sh`.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

usage() {
  echo "Usage: scripts/restore.sh [<name of a backup> [--yes] [--without-backup]]" >&2
  exit 2
}
fail() {
  echo "$1" >&2
  exit 1
}
step() { echo "==> $1"; }

file="" yes=false without_backup=false
for argument in "$@"; do
  case $argument in
    --yes) yes=true ;;
    --without-backup) without_backup=true ;;
    -*) usage ;;
    *)
      [ -z "$file" ] || usage
      file=$argument
      ;;
  esac
done
pattern='^daymo-[0-9]{8}T[0-9]{6}Z\.dump$'
if [ -n "$file" ] && ! [[ $file =~ $pattern ]]; then
  fail "Give the plain name of a backup, such as daymo-20270101T030000Z.dump, without a path."
fi
if [ -z "$file" ] && [ $# -gt 0 ]; then usage; fi

if docker compose version >/dev/null 2>&1; then
  compose_command=(docker compose)
else
  compose_command=(docker-compose)
fi
compose() { "${compose_command[@]}" "$@"; }
# Also checks that the settings are complete. Never printed: it holds the password.
config=$(compose config) || exit 1
project=$(sed -n 's/^name: //p' <<<"$config")
[ -n "$project" ] || fail "Could not find out the name of the Compose project."
# One name for all throwaway containers, so that none can be left running.
work=$project-restore-work

# once <option or service>...: a throwaway container. It reads no input, so that
# it cannot take the answer to the question below.
once() {
  compose --progress quiet run --rm --no-deps -T --name "$work" "$@" </dev/null
}
# A script of docker/backup in the image, mounts and network of `backup`.
in_backup() {
  local script=$1
  shift
  once --entrypoint sh backup "/scripts/$script" "$@"
}
database() { in_backup restore.sh "$@"; }

if [ -z "$file" ]; then
  work=$project-list-$$
  database list
  exit
fi

# The lock is a container that never starts: Docker gives a name only once.
lock=$project-restore-lock
lock_id=""
# Services that ran before, to start them again after a failure.
running=""
# `preparing`, `exchanging` or `exchanged`.
stage=preparing
loading=false
safety=""

go_back() {
  if [ -n "$safety" ]; then
    echo "The data from before is in the backup $safety. To go back to it:"
    echo "  scripts/restore.sh $safety"
  fi
}

cleanup() {
  status=$?
  # A second interruption must not stop the cleanup.
  trap '' INT TERM HUP
  trap - EXIT
  set +e
  if [ -n "$lock_id" ]; then
    # Left by an interrupted step, and possibly still at work.
    docker rm --force --volumes "$work" >/dev/null 2>&1
    if [ "$stage" = exchanging ]; then
      case $(database exchanged) in
        yes) stage=exchanged ;;
        no) stage=preparing ;;
      esac
    fi
    if [ "$status" -ne 0 ]; then
      echo >&2
      case $stage in
        preparing)
          if "$loading" && ! database discard; then
            echo "The database daymo_restore is left. The next run removes it." >&2
          fi
          # shellcheck disable=SC2086
          if [ -n "$running" ] && ! docker start $running >/dev/null; then
            echo "Could not start Daymo again. Run: ${compose_command[*]} up -d" >&2
          fi
          echo "Nothing was restored. The present data is unchanged." >&2
          ;;
        exchanging)
          echo "It is not known whether the backup took the place of the present data." >&2
          echo "Look with: ${compose_command[*]} exec db psql -U daymo -d postgres -l" >&2
          echo "daymo_restore is there only if it did not. Then run: ${compose_command[*]} up -d" >&2
          go_back >&2
          ;;
        exchanged)
          echo "The backup is restored and in place, but Daymo is not confirmed to be healthy." >&2
          echo "Start it with: ${compose_command[*]} up -d" >&2
          echo "Then look at: ${compose_command[*]} logs migrate app" >&2
          go_back >&2
          ;;
      esac
    fi
    docker rm --volumes "$lock_id" >/dev/null 2>&1
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

db_image=$(compose config --images db | grep '^postgres:' | head -n 1) || fail "Could not find the image of db."
take_lock() {
  # The image would otherwise bring a volume with it.
  lock_id=$(docker create --name "$lock" --label "daymo.restore.pid=$$" \
    --tmpfs /var/lib/postgresql "$db_image")
}
if ! take_lock 2>/dev/null; then
  lock_id=""
  other=$(docker inspect --format '{{.Id}} {{index .Config.Labels "daymo.restore.pid"}}' "$lock") || fail "Could not create the container $lock."
  if ps -p "${other#* }" >/dev/null 2>&1; then
    fail "Another restore of $project is running. Nothing was changed."
  fi
  # Left by a run that was killed. By its ID, so that no newer lock goes.
  docker rm --volumes "${other% *}" >/dev/null
  take_lock || fail "Another restore of $project is running. Nothing was changed."
fi
docker rm --force --volumes "$work" >/dev/null 2>&1 || true

# Before anything is stopped, as this can take long or fail.
images=$(compose config --images)
for image in $images; do
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    step "Build the missing images"
    compose build
    break
  fi
done

running=$(compose ps --quiet --status running --status restarting app backup)

step "Start the database"
# Not recreated: a running database stays as it is.
compose up --detach --no-recreate --wait db

step "Check $file"
database check "$file"

state=$(database state)
present=${state% *}
left=${state#* }
if [ "$left" != none ] && { [ "$left" != saved ] || [ "$present" != daymo ]; }; then
  echo "A database daymo_replaced is left from an earlier restore. It holds the data from before" >&2
  echo "that restore, which may be in no backup. Save it if you need it, then remove it:" >&2
  echo "  ${compose_command[*]} exec -T db pg_dump -U daymo -Fc daymo_replaced > daymo-replaced.dump" >&2
  echo "  ${compose_command[*]} exec db dropdb -U daymo daymo_replaced" >&2
  exit 1
fi
# Whether there is something that can and should be saved.
save=false
if [ "$present" = daymo ] && ! "$without_backup"; then save=true; fi
if [ "$present" = unreadable ] && ! "$without_backup"; then
  fail "The present database cannot be read. To replace it all the same, add --without-backup."
fi

time="${file:6:4}-${file:10:2}-${file:12:2} ${file:15:2}:${file:17:2}:${file:19:2} UTC"
echo
echo "The backup of $time replaces the data of the Compose project $project."
echo "  - What was added or changed after that time is gone from Daymo."
if "$save"; then
  echo "  - A backup of the present state is made first."
elif [ "$present" != empty ]; then
  echo "  - NO backup of the present state is made."
fi
echo "  - All devices are signed out, and all tokens of agents are revoked."
echo "  - The password is the one of that time."
echo
if ! "$yes"; then
  [ -t 0 ] || fail "There is no terminal to ask in. Add --yes to restore without the question."
  answer=""
  read -r -p "Restore? Type yes: " answer || true
  [ "$answer" = yes ] || fail "Not restored."
fi

step "Restore into a new database, while Daymo keeps running"
loading=true
database load "$file"
found=$(database inspect)
newest=${found% *}
[ "${found#* }" != 0 ] || fail "This backup has no user, so nobody could log in."
# Before the migrations: an older version must not run a newer database.
known=$(once migrate node -p \
  'require("./drizzle/meta/_journal.json").entries.map((entry) => entry.when).join(" ")')
case " $known " in
  *" $newest "*) ;;
  *) fail "This backup is from a newer version of Daymo. Update Daymo first, see README, then restore." ;;
esac

step "Sign out all devices and revoke all tokens in it"
database revoke

step "Run the migrations on it"
# The backup has a user, so the variables for the first one are not wanted.
once -e DATABASE_URL=postgres://daymo@db:5432/daymo_restore \
  -e DAYMO_USERNAME= -e DAYMO_INITIAL_PASSWORD= migrate
database analyze

step "Stop Daymo"
compose stop app backup

if "$save"; then
  step "Back up the present state"
  # Removes no old backup: the chosen one could be among them.
  safety=$(in_backup backup.sh now --keep-all) || {
    safety=""
    fail "The present state could not be saved. If the database is broken, add --without-backup."
  }
fi
mark=""
if "$save" || [ "$present" = empty ]; then mark=saved; fi

step "Let the restored database take the place of the present one"
stage=exchanging
database exchange "$mark"
stage=exchanged

step "Start Daymo"
compose up --detach
health() {
  local id
  id=$(compose ps --quiet app) && [ -n "$id" ] &&
    docker inspect --format '{{.State.Health.Status}}' "$id"
}
healthy=false
for _ in $(seq 1 90); do
  if [ "$(health)" = healthy ]; then
    healthy=true
    break
  fi
  sleep 2
done
"$healthy" || fail "The app did not become healthy."

echo
echo "Restored the backup of $time."
if [ -n "$mark" ]; then
  database drop-replaced ||
    echo "Could not drop the database daymo_replaced. The next run does that."
else
  echo "The data from before is kept in the database daymo_replaced. Once you do not need it:"
  echo "  ${compose_command[*]} exec db dropdb -U daymo daymo_replaced"
fi
go_back
