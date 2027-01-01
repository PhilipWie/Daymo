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

# The value of DAYMO_VERSION in the settings, if there is one.
version_setting() {
  awk -F= -v quote="'" '
    /^[ \t]*(export[ \t]+)?DAYMO_VERSION[ \t]*=/ { value = $2 }
    END { gsub("[ \t\r\"" quote "]", "", value); print value }
  ' "$env_file"
}

# On the disk before it takes the place of the old file, also after a power cut.
to_disk() { sync "$1" 2>/dev/null || sync; }

# In one step, and with the mode and the owner of the file, which holds secrets.
set_version() {
  temporary=$(mktemp "$env_file.update-XXXXXX")
  cp -p "$env_file" "$temporary"
  awk -v line="DAYMO_VERSION=$new" '
    /^[ \t]*(export[ \t]+)?DAYMO_VERSION[ \t]*=/ { if (!done) print line; done = 1; next }
    { print }
    END { if (!done) print line }
  ' "$env_file" >"$temporary"
  to_disk "$temporary"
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

# The marker of an update that failed or was cut off, in one step.
write_marker() {
  as_owner sh -c 'echo "$1" >"$2.new" && { sync "$2.new" 2>/dev/null || sync; } && mv -f "$2.new" "$2"' \
    sh "$1" "$marker"
}

# Whether the new commit has all that the running version has, so that it can
# read its data. A release is a merge commit that the other branch does not have.
# It counts as the parent whose files are the same.
descends() {
  local tree parent
  repository merge-base --is-ancestor "$1" "$new" 2>/dev/null && return 0
  tree=$(repository rev-parse --quiet --verify "$1^{tree}") || return 1
  for parent in $(repository rev-list --parents --max-count=1 "$1" | cut -s -d ' ' -f 2-); do
    if [ "$(repository rev-parse "$parent^{tree}")" = "$tree" ] &&
      repository merge-base --is-ancestor "$parent" "$new"; then
      return 0
    fi
  done
  return 1
}

# Sets `images` to those that the Compose files of the new commit name with the
# present settings. The files are tried out in a directory of their own, so that
# a commit that does not fit this server changes nothing.
look_at_new() {
  local file
  local env_arguments=() files=()
  mkdir "$scratch/new"
  repository archive --format=tar "$new" | tar -xf - -C "$scratch/new"
  # Own Compose files, which git does not track.
  for file in *.yaml *.yml; do
    [ -f "$file" ] && ! repository ls-files --error-unmatch "$file" >/dev/null 2>&1 || continue
    cp "$file" "$scratch/new/$file"
  done
  IFS=, read -r -a files <<<"${COMPOSE_ENV_FILES:-.env}"
  for file in "${files[@]}"; do
    case $file in
      /*) env_arguments+=(--env-file "$file") ;;
      *) env_arguments+=(--env-file "$PWD/$file") ;;
    esac
  done
  # No output of errors: it can quote the settings, which hold secrets.
  images=$(
    [ -z "${COMPOSE_FILE:-}" ] || export COMPOSE_FILE="${COMPOSE_FILE//"$PWD"/$scratch/new}"
    unset COMPOSE_ENV_FILES
    cd "$scratch/new" && DAYMO_VERSION=$new compose "${env_arguments[@]}" config --images 2>/dev/null
  )
}

# Brings the code to the new commit. If that fails, takes back what it changed.
merge_new() {
  local file added
  local new_files=()
  added=$(repository -c core.quotePath=false diff --name-only --diff-filter=A "$head" "$new")
  while IFS= read -r file; do
    [ -z "$file" ] || [ -e "$file" ] || [ -L "$file" ] || new_files+=("$file")
  done <<<"$added"
  repository merge --ff-only --quiet "$new" && return 0
  # The clone was clean, so this loses nothing.
  for file in ${new_files[@]+"${new_files[@]}"}; do as_owner rm -f -- "$file"; done
  repository reset --quiet --hard "$head" || true
  if [ "$(repository rev-parse HEAD)" = "$head" ] &&
    changed=$(repository status --porcelain --untracked-files=no) && [ -z "$changed" ]; then
    fail "Could not update the code. Nothing was changed."
  fi
  fail "Could not update the code, and the clone is not as before. Remove what is in the way, then run: git reset --hard $head"
}

# What a failure after the merge leaves behind.
report() {
  echo
  echo "The update to $new is not complete. The code is at that commit, and Daymo may be down."
  echo "Look with: ${compose_command[*]} ps -a, then: ${compose_command[*]} logs migrate app"
  echo "Try again with: scripts/update.sh. The timer does not try this commit again."
  echo "To go back, see \"Going back\" in docs/deployment.md, and turn the timer off first."
  echo "  Version from before: ${previous:-not known}"
  echo "  Backup from before: $backup"
  [ "$made" = "$backup" ] || echo "  Backup from just now: $made"
}

cleanup() {
  status=$?
  trap '' INT TERM HUP PIPE
  trap - EXIT
  set +e
  [ -z "$temporary" ] || rm -f "$temporary"
  [ -z "$scratch" ] || rm -rf "$scratch"
  if [ -n "$lock_id" ]; then
    # Left by an interrupted backup.
    docker rm --force --volumes "$project-update-work" >/dev/null 2>&1
    docker rm --volumes "$lock_id" >/dev/null 2>&1
  fi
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
  # Its errors can quote the settings, so they stay out of the journal.
  project=$(compose config 2>/dev/null | sed -n 's/^name: //p') || project=""
  [ -n "$project" ] || fail "Compose does not accept the files and settings here, see: ${compose_command[*]} config --quiet"
  images=$(compose config --images 2>/dev/null) || fail "Could not find out the images."
  case $images in
    *ghcr.io/philipwie/daymo-app:*) ;;
    *) fail "This updates only installations with the published images, see \"Published images\" in docs/deployment.md." ;;
  esac
  # The last one wins, as for Compose.
  env_file=${COMPOSE_ENV_FILES:-.env}
  env_file=${env_file##*,}
  [ -f "$env_file" ] && [ ! -L "$env_file" ] || fail "$env_file must be a file, not a link."
  [ -O "$env_file" ] || [ "$(id -u)" = 0 ] || fail "$env_file belongs to another user. Run this as its owner or as root."

  temporary="" scratch="" changing=false previous="" backup="" made=""
  # Shared with scripts/restore.sh. Sets `lock` and `lock_id`.
  . scripts/lock.sh
  trap cleanup EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  db_image=$(compose config --images db 2>/dev/null | grep '^postgres:' | head -n 1) || fail "Could not find the image of db."
  if ! take_lock "$db_image"; then
    local running="Another update or restore of $project is running. Nothing was changed."
    running="$running
If you are sure that none is, remove its lock: docker rm $lock"
    if "$timer"; then
      echo "$running"
      exit 0
    fi
    fail "$running"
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
  # The failed version can work after all, for example after a repair by hand.
  # Right after a start, wait to see that.
  if [ -n "$failed" ] && [ "$revision" = "$failed" ]; then
    for _ in $(seq 1 60); do
      [ "$state" = "running starting" ] || break
      sleep 2
      state=$(app_state) || fail "Could not look at the app."
    done
  fi
  if [ "$revision" = "$new" ] && [ "$head" = "$new" ]; then
    # With the timer, an app that was stopped by hand stays stopped.
    if [ "$state" = "running healthy" ] ||
      { [ "$failed" != "$new" ] && { "$timer" || [ "$state" = "running starting" ]; }; }; then
      [ -z "$failed" ] || [ "$state" != "running healthy" ] || as_owner rm -f "$marker"
      # Left from going back: the next `up` by hand would start that version.
      named=$(version_setting)
      if [[ $state == running* && $named =~ ^[0-9a-f]{40}$ && $named != "$new" ]]; then
        set_version
        echo "DAYMO_VERSION in $env_file named another version. It now names the one that runs, ${new:0:12}."
      fi
      "$timer" || echo "Nothing new: Daymo runs ${new:0:12}, the newest of $branch."
      exit 0
    fi
  fi
  # An update to a newer commit does not go back to before a failure that is over.
  if [ "$revision" = "$failed" ] && [ "$state" = "running healthy" ]; then failed=""; fi
  if "$timer" && [ "$failed" = "$new" ]; then
    fail "The update to ${new:0:12} failed and is not tried again by itself. Run: scripts/update.sh"
  fi

  # Never an older version on newer data. Without a container after a failed
  # update, the data can be that of the commit that failed.
  held=$revision
  [ -n "$state" ] || held=$failed
  [ -n "$held" ] ||
    fail "It is not known which version of Daymo runs here, so nothing was changed. Start it, or see \"Published images\" in docs/deployment.md."
  descends "$held" ||
    fail "Daymo runs ${held:0:12}, which $branch (now at ${new:0:12}) does not contain: its data can be newer. Nothing was changed."

  scratch=$(mktemp -d "${TMPDIR:-/tmp}/daymo-update.XXXXXX")
  look_at_new ||
    fail "The Compose files of ${new:0:12} do not work with the settings here. Nothing was changed. Compare: git diff $head $new -- .env.example '*.yaml'
Own Compose files must be next to compose.yaml and use no other own files."
  others=$(grep -v '^ghcr\.io/philipwie/daymo-' <<<"$images" | sort -u) || others=""
  # `migrate` first, as it is published first.
  images=$(grep '^ghcr\.io/philipwie/daymo-' <<<"$images" | sort -r) || images=""
  [ "$images" = "ghcr.io/philipwie/daymo-migrate:$new
ghcr.io/philipwie/daymo-app:$new" ] ||
    fail "The Compose files of ${new:0:12} do not name the two published images. Nothing was changed."

  step "Fetch the images of ${new:0:12}"
  limit 900
  for image in $images; do
    if ! output=$(${limited[@]+"${limited[@]}"} docker pull --quiet "$image" 2>&1 </dev/null); then
      # What registries say for a tag that they do not have.
      case $output in
        *"manifest unknown"* | *"manifest for "*" not found"* | *"failed to resolve reference "*": not found"*)
          [ -z "$failed" ] || [ "$state" = "running healthy" ] ||
            fail "The images of ${new:0:12} are not there yet, and Daymo is still down after the failed update to ${failed:0:12}."
          echo "The images of ${new:0:12} are not there yet. Nothing was changed."
          exit 0
          ;;
      esac
      fail "Could not fetch $image. Nothing was changed.
$output"
    fi
  done
  # Those of other services, if the new commit names one that is not here.
  for image in $others; do
    docker image inspect "$image" >/dev/null 2>&1 ||
      ${limited[@]+"${limited[@]}"} docker pull --quiet "$image" >/dev/null </dev/null ||
      fail "Could not fetch $image. Nothing was changed."
  done

  # Before the backup: without the marker, the timer would try a failing update
  # again and again, with a backup each time.
  [ ! -d "$marker" ] && as_owner sh -c ': >"$1.new"' sh "$marker" ||
    fail "Cannot write $marker. Nothing was changed."

  step "Back up"
  # After a failed update the service can be left not started, as it waits for
  # the migrations. Then a container of its own makes the backup.
  if [ -n "$(compose ps --quiet --status running backup)" ]; then
    made=$(compose exec -T backup sh /scripts/backup.sh now) || made=""
  else
    made=$(compose --progress quiet run --rm --no-deps -T --name "$project-update-work" backup now) || made=""
  fi
  [ -n "$made" ] ||
    fail "No backup, so no update. Nothing was changed. Look at: ${compose_command[*]} logs backup"
  backup=$made
  # Only what really ran. While the failed version is still in place, going back
  # means to the version and the backup from before it.
  [[ $state == created* ]] || previous=$revision
  if [ -n "$failed" ] && { [ "$revision" = "$failed" ] || [ -z "$previous" ]; }; then
    previous=$failed_previous backup=$failed_backup
    [ "$previous" != - ] || previous=""
  fi

  # From here on, do not stop halfway: not for Ctrl+C, a lost terminal or a stop
  # of the service.
  trap '' INT TERM HUP PIPE
  # Fetching took time. What somebody changed meanwhile must not get lost when a
  # failed merge is taken back.
  changed=$(repository status --porcelain --untracked-files=no) || fail "Could not look at the clone."
  [ -z "$changed" ] && [ "$(repository rev-parse HEAD)" = "$head" ] ||
    fail "The clone was changed during the update, so it stopped. Nothing else was changed."
  write_marker "$new ${previous:--} $backup" || fail "Cannot write $marker. Nothing was changed."
  step "Update the code"
  merge_new
  changing=true
  set_version
  trap 'exit 130' INT

  step "Start ${new:0:12}"
  # Into a file: Compose would end on an output that is gone.
  if ! DAYMO_VERSION=$new compose --progress quiet up --detach --no-build >"$scratch/up" 2>&1; then
    cat "$scratch/up" >&2 || true
    fail "Could not start the new version."
  fi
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
  if [ "$previous" = "$new" ]; then
    echo "Started ${new:0:12} again, the newest of $branch. Backup from before: $backup" || true
    return
  fi
  # Only if the version from before is known, as its images must stay.
  [ -z "$previous" ] || remove_old_images || true

  from=${previous:0:12}
  echo "Updated Daymo from ${from:-an unknown version} to ${new:0:12}. Backup from before: $backup" || true
  [ "$made" = "$backup" ] || echo "Backup from just now: $made" || true
}

main "$@"; exit
