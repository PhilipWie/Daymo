#!/usr/bin/env bash
# Updates a Compose stack that runs the published images, see docs/deployment.md.
#
#   scripts/update.sh            updates to the newest commit of the present branch
#   scripts/update.sh --timer    the same for docker/systemd: says less, and does
#                                not try again what has failed
#
# Run it as the owner of the clone or as root. It works on the Compose project of
# this directory. COMPOSE_PROJECT_NAME, COMPOSE_FILE and COMPOSE_ENV_FILES choose
# another one.
#
# The update replaces this file, and Bash reads a script while it runs. So all is
# in functions, and the last line reads the rest before anything happens.
set -euo pipefail

fail() {
  echo "$1" >&2
  exit 1
}
# An output that is gone must not end an update halfway.
step() { "$timer" || echo "==> $1" || true; }

# git runs as the owner of the clone: as root it would refuse, or leave files that
# the owner cannot change.
as_owner() {
  if [ "$(id -u)" = "$owner" ]; then
    "$@"
  else
    runuser -u "$owner_name" -- "$@"
  fi
}
repository() { as_owner env GIT_TERMINAL_PROMPT=0 git "$@" </dev/null; }
compose() { "${compose_command[@]}" "$@" </dev/null; }

# limit <seconds>: sets `limited`, to put before a command, so that a network
# that hangs does not block for ever. Without `timeout`, as on macOS, it is empty.
limit() {
  limited=()
  ! command -v timeout >/dev/null || limited=(timeout --foreground "$1")
}

# Of the container of the app, which need not run. Empty if there is none.
app_value() {
  local id
  id=$(compose ps --all --quiet app) || return 1
  [ -z "$id" ] || docker inspect --format "$1" "$id"
}
app_revision() { app_value '{{index .Config.Labels "org.opencontainers.image.revision"}}'; }
app_state() { app_value '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}'; }

# In one step, and with the mode and the owner of the file, which holds secrets.
set_version() {
  temporary=$(mktemp "$env_file.update-XXXXXX")
  cp -p "$env_file" "$temporary"
  awk -v line="DAYMO_VERSION=$new" '
    /^[ \t]*(export[ \t]+)?DAYMO_VERSION[ \t]*=/ { if (!done) print line; done = 1; next }
    { print }
    END { if (!done) print line }
  ' "$env_file" >"$temporary"
  mv -f "$temporary" "$env_file"
  temporary=""
}

# The images of versions before the one from before. Only the two published names
# with the SHA of a commit that the new one descends from, and never one that a
# container uses.
remove_old_images() {
  local image tag
  for image in $(docker images --format '{{.Repository}}:{{.Tag}}' |
    grep -E '^ghcr\.io/philipwie/daymo-(app|migrate):[0-9a-f]{40}$'); do
    tag=${image##*:}
    [ "$tag" != "$new" ] && [ "$tag" != "$previous" ] || continue
    repository merge-base --is-ancestor "$tag" "$new" 2>/dev/null || continue
    docker image rm --no-prune "$image" >/dev/null 2>&1 || true
  done
}

# What a failure after the merge leaves behind.
report() {
  echo
  echo "The update to $new is not complete. The code is at that commit, and Daymo may be down."
  echo "Look with: ${compose_command[*]} ps -a, then: ${compose_command[*]} logs migrate app"
  echo "Try again with: scripts/update.sh. The timer does not try this commit again."
  echo "To go back, see \"Going back\" in docs/deployment.md, and turn the timer off first."
  echo "  Version from before: ${previous:-built on this machine}"
  echo "  Backup from before: $backup"
}

cleanup() {
  status=$?
  trap '' INT TERM HUP PIPE
  trap - EXIT
  set +e
  [ -z "$temporary" ] || rm -f "$temporary"
  [ -z "$lock_id" ] || docker rm --volumes "$lock_id" >/dev/null 2>&1
  if [ "$status" -ne 0 ] && "$changing"; then report >&2; fi
  exit "$status"
}

main() {
  timer=false
  case $# in
    0) ;;
    1)
      [ "$1" = --timer ] || fail "Usage: scripts/update.sh [--timer]"
      timer=true
      ;;
    *) fail "Usage: scripts/update.sh [--timer]" ;;
  esac
  cd "$(dirname "${BASH_SOURCE[0]}")/.."

  owner=$(ls -ldn . | awk '{ print $3 }')
  owner_name=$(id -nu "$owner") || fail "The owner of $PWD is no user of this machine."
  if [ "$(id -u)" != "$owner" ] && [ "$(id -u)" != 0 ]; then
    fail "Run this as $owner_name, who owns $PWD, or as root."
  fi

  if docker compose version >/dev/null 2>&1; then
    compose_command=(docker compose)
  else
    compose_command=(docker-compose)
  fi
  # Also checks that the settings are complete. The whole configuration holds the
  # password, so it only goes through a pipe.
  project=$(compose config | sed -n 's/^name: //p') || exit 1
  [ -n "$project" ] || fail "Could not find out the name of the Compose project."
  images=$(compose config --images) || exit 1
  case $images in
    *ghcr.io/philipwie/daymo-app:*) ;;
    *) fail "This updates only installations with the published images, see \"Published images\" in docs/deployment.md." ;;
  esac
  # The last one wins, as for Compose.
  env_file=${COMPOSE_ENV_FILES:-.env}
  env_file=${env_file##*,}
  [ -f "$env_file" ] && [ ! -L "$env_file" ] || fail "$env_file must be a file, not a link."
  [ -O "$env_file" ] || [ "$(id -u)" = 0 ] || fail "$env_file belongs to another user. Run this as its owner or as root."

  temporary="" changing=false previous="" backup=""
  # Shared with scripts/restore.sh. Sets `lock` and `lock_id`.
  . scripts/lock.sh
  trap cleanup EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  db_image=$(compose config --images db | grep '^postgres:' | head -n 1) || fail "Could not find the image of db."
  if ! take_lock "$db_image"; then
    local running="Another update or restore of $project is running. Nothing was changed."
    if "$timer"; then
      echo "$running"
      exit 0
    fi
    fail "$running
If you are sure that none is, remove its lock: docker rm $lock"
  fi

  step "Look for a new version"
  branch=$(repository symbolic-ref --quiet --short HEAD) || branch=""
  case $branch in
    develop | main) ;;
    *) fail "The clone must be on the branch main or develop, not ${branch:-on a single commit}. Nothing was changed." ;;
  esac
  changed=$(repository status --porcelain --untracked-files=no) || fail "Could not look at the clone."
  [ -z "$changed" ] || fail "Files of the clone were changed by hand, see: git status. Nothing was changed."
  remote=$(repository config "branch.$branch.remote") || remote=origin
  limit 300
  as_owner env GIT_TERMINAL_PROMPT=0 ${limited[@]+"${limited[@]}"} \
    git fetch --quiet "$remote" "refs/heads/$branch" </dev/null ||
    fail "Could not fetch $branch. Nothing was changed."
  head=$(repository rev-parse HEAD)
  new=$(repository rev-parse 'FETCH_HEAD^{commit}')
  repository merge-base --is-ancestor "$head" "$new" ||
    fail "The clone has commits that $remote/$branch does not have. Nothing was changed."

  # Left by an update that failed or was cut off: the commit that it tried, the
  # version and the backup from before.
  marker=$(repository rev-parse --git-dir)/daymo-update-failed
  failed="" failed_previous="" failed_backup=""
  if [ -f "$marker" ]; then read -r failed failed_previous failed_backup <"$marker" || true; fi

  revision=$(app_revision) || fail "Could not look at the app."
  state=$(app_state) || fail "Could not look at the app."
  if [ "$revision" = "$new" ] && [ "$head" = "$new" ]; then
    # With the timer, an app that was stopped by hand stays stopped.
    if [ "$state" = "running healthy" ] ||
      { [ "$failed" != "$new" ] && { "$timer" || [ "$state" = "running starting" ]; }; }; then
      [ -z "$failed" ] || [ "$state" != "running healthy" ] || as_owner rm -f "$marker"
      "$timer" || echo "Nothing new: Daymo runs ${new:0:12}, the newest of $branch."
      exit 0
    fi
  fi
  if "$timer" && [ "$failed" = "$new" ]; then
    fail "The update to ${new:0:12} failed and is not tried again by itself. Run: scripts/update.sh"
  fi

  # `migrate` first, as it is published first.
  step "Fetch the images of ${new:0:12}"
  limit 900
  for image in $(DAYMO_VERSION=$new compose config --images | grep '^ghcr\.io/philipwie/daymo-' | sort -r); do
    if ! output=$(${limited[@]+"${limited[@]}"} docker pull --quiet "$image" 2>&1 </dev/null); then
      # What registries say for a tag that they do not have.
      case $output in
        *"manifest unknown"* | *"manifest for "*" not found"* | *"failed to resolve reference "*": not found"*)
          echo "The images of ${new:0:12} are not there yet. Nothing was changed."
          exit 0
          ;;
      esac
      fail "Could not fetch $image. Nothing was changed.
$output"
    fi
  done

  step "Back up"
  backup=$(compose exec -T backup sh /scripts/backup.sh now) && [ -n "$backup" ] ||
    fail "No backup, so no update. Nothing was changed. Look at: ${compose_command[*]} logs backup"
  made=$backup
  # While Daymo has not worked since a failure, going back still means to the
  # version and the backup from before that one.
  previous=${revision:-}
  if [ -z "$previous" ] && [ "$head" != "$new" ]; then previous=$head; fi
  if [ -n "$failed" ] && [ "$state" != "running healthy" ]; then
    previous=$failed_previous backup=$failed_backup
    [ "$previous" != - ] || previous=""
  fi

  # From here on, do not stop halfway for a lost terminal or a stop of the
  # service.
  trap '' TERM HUP PIPE
  step "Update the code"
  repository merge --ff-only --quiet "$new" || fail "Could not update the code. Nothing was changed."
  changing=true
  # Before the rest, so that it also stays after a power cut.
  as_owner sh -c 'echo "$1" >"$2"' sh "$new ${previous:--} $backup" "$marker"
  set_version

  step "Start ${new:0:12}"
  quiet=()
  ! "$timer" || quiet=(--progress quiet)
  DAYMO_VERSION=$new compose ${quiet[@]+"${quiet[@]}"} up --detach --no-build
  healthy=false
  for _ in $(seq 1 90); do
    if [ "$(app_state)" = "running healthy" ]; then
      healthy=true
      break
    fi
    sleep 2
  done
  "$healthy" || fail "The app did not become healthy."
  changing=false
  as_owner rm -f "$marker"
  remove_old_images || true

  from=${previous:0:12}
  echo "Updated Daymo from ${from:-the version built here} to ${new:0:12}. Backup from before: $backup"
  [ "$made" = "$backup" ] || echo "Backup from just now: $made"
}

main "$@"; exit
