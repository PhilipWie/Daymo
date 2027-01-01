#!/usr/bin/env bash
# Builds and starts the Compose stack as its own throwaway project and checks it.
# It never reads `.env` and never touches the project `daymo`.
# Needs Docker Engine 28 or later with Compose, curl, git and openssl. Set DAYMO_TEST_PORT to choose the port.
# Every image and build stage gets a label with the project name. At the end, also
# after a failure or an interruption, exactly these are removed.
# DAYMO_TEST_STALE_IMAGES=1 also tests the update from older base images. It moves
# the shared tags of those images, so it works only with CI=true.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if docker compose version >/dev/null 2>&1; then
  compose_command=(docker compose)
else
  compose_command=(docker-compose)
fi
"${compose_command[@]}" version

stale=false
case ${DAYMO_TEST_STALE_IMAGES:-} in
  "") ;;
  1)
    if [ "${CI:-}" != true ]; then
      echo "DAYMO_TEST_STALE_IMAGES retags shared images, so it works only with CI=true." >&2
      exit 1
    fi
    stale=true
    ;;
  *)
    echo "DAYMO_TEST_STALE_IMAGES must be 1 or empty." >&2
    exit 1
    ;;
esac
# Older patches of the images in compose.yaml and docker/Dockerfile. The Node.js
# version must satisfy `engines` in package.json.
stale_postgres=18.6
stale_node=24.23.0

# Variables from the shell take precedence over an env file, so drop them.
unset POSTGRES_PASSWORD DAYMO_PORT DATABASE_URL DAYMO_USERNAME DAYMO_INITIAL_PASSWORD
unset DAYMO_BACKUP_DIR DAYMO_BACKUP_DAYS DAYMO_VERSION
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES

docker info >/dev/null 2>&1 || {
  echo "Docker is not reachable." >&2
  exit 1
}

project="daymo-test-$(openssl rand -hex 4)"
label="daymo.test-run=$project"
env_file=$(mktemp)
# Holds the copies of the build context that the images are built from, and the
# backups. With a template, so that macOS follows TMPDIR too: Docker must be able
# to mount the directory.
work=$(mktemp -d "${TMPDIR:-/tmp}/daymo-test.XXXXXX")

# compose_from <directory> <arguments...>: with the compose.yaml of that copy of the
# build context, so that its `context: .` means the copy.
compose_from() {
  local directory=$1
  shift
  "${compose_command[@]}" --project-name "$project" --file "$directory/compose.yaml" --env-file "$env_file" "$@"
}
compose() { compose_from "$work/context" "$@"; }
# With the images built from the context of the new version.
compose_new() { compose_from "$work/new" "$@"; }
# The names of compose.images.yaml, with a tag that no registry has: the built
# images get them for a while, and nothing can be fetched in their place.
published_app=ghcr.io/philipwie/daymo-app:$project
published_migrate=ghcr.io/philipwie/daymo-migrate:$project
compose_published() {
  DAYMO_VERSION=$project "${compose_command[@]}" --project-name "$project" --env-file "$env_file" \
    --file "$work/context/compose.yaml" --file "$work/context/compose.images.yaml" "$@"
}
# As an installation chooses the images: by COMPOSE_FILE in the file of settings.
compose_chosen() {
  (cd "$work/context" &&
    "${compose_command[@]}" --project-name "$project" --env-file "$work/images.env" "$@")
}

# With the classic builder, every step of a build leaves an image, and a failed or
# interrupted step also a container. Both inherit the label.
labelled_images() { docker images --all --quiet --no-trunc --filter "label=$label" | sort -u; }
labelled_containers() { docker ps --all --quiet --filter "label=$label"; }
remove_built() {
  local containers images id removed idle=0 empty=0
  while [ "$idle" -lt 10 ]; do
    containers=$(labelled_containers) && images=$(labelled_images) || return 1
    if [ -z "$containers$images" ]; then
      # Twice in a row: an interrupted build can still be finishing a step.
      empty=$((empty + 1))
      [ "$empty" -lt 2 ] || return 0
      sleep 5
      continue
    fi
    empty=0
    removed=false
    for id in $containers; do
      if docker rm --force --volumes "$id" >/dev/null 2>&1; then removed=true; fi
    done
    # Never the parents along with an image: they can be shared. An image that
    # still has a child is refused and goes in a later pass.
    for id in $images; do
      if docker rmi --no-prune "$id" >/dev/null 2>&1; then removed=true; fi
    done
    if ! "$removed"; then
      idle=$((idle + 1))
      sleep 1
    fi
  done
  return 1
}

port_in_use() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

port=${DAYMO_TEST_PORT:-}
if [ -z "$port" ]; then
  port=$((20000 + RANDOM % 10000))
  while port_in_use "$port"; do port=$((port + 1)); done
elif port_in_use "$port"; then
  echo "Port $port is in use." >&2
  exit 1
fi

# Set just before the first command that creates something.
started=false
# Not when a secret is in the logs.
dump_logs=true

cleanup() {
  status=$?
  # A second interruption must not stop the cleanup.
  trap '' INT TERM
  trap - EXIT
  if "$started"; then
    if [ "$status" -ne 0 ]; then
      echo "--- logs ---" >&2
      if "$dump_logs"; then compose logs --no-color --tail 50 >&2 || true; fi
    fi
    # Only this project: its containers, networks and volumes.
    # Tried twice: a second Ctrl+C can stop the first one.
    if ! compose down --volumes --remove-orphans >/dev/null 2>&1 &&
      ! compose down --volumes --remove-orphans >/dev/null 2>&1; then
      echo "FAILED: cleanup. Remove the Compose project $project by hand." >&2
      if [ "$status" -eq 0 ]; then status=1; fi
    fi
    # Only the names that this run gave to its own images.
    docker image rm --no-prune "$published_app" "$published_migrate" >/dev/null 2>&1 || true
    for name in $(docker images --filter "label=$label" --format '{{.Repository}}:{{.Tag}}' | grep '^ghcr\.io/'); do
      docker image rm --no-prune "$name" >/dev/null 2>&1 || true
    done
    if remove_built && left=$(labelled_images) && [ -z "$left" ]; then
      echo "No image with the label $label is left."
    else
      echo "FAILED: images with the label $label are left." >&2
      if [ "$status" -eq 0 ]; then status=1; fi
    fi
  fi
  rm -rf "$env_file" "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

step() { echo "==> $1"; }
fail() {
  echo "FAILED: $1" >&2
  exit 1
}
expect() { [ "$2" = "$3" ] || fail "$1: expected '$3', got '$2'"; }
# newer <version> <than>
newer() { [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$1" ]; }

# The helpers return a failure instead of an empty result. Their callers must
# assign the output to a variable first, or use `check`: a failed command
# substitution in an argument or a test goes unnoticed.
container() {
  local id
  id=$(compose ps --all --quiet "$1") || return 1
  [ -n "$id" ] || return 1
  printf '%s\n' "$id"
}
inspect() {
  local id
  id=$(container "$1") || return 1
  docker inspect --format "$2" "$id"
}
bindings() {
  inspect "$1" '{{range .NetworkSettings.Ports}}{{range .}}{{.HostIp}}:{{.HostPort}} {{end}}{{end}}'
}
health() { curl --silent --max-time 10 --write-out ' %{http_code}' "http://127.0.0.1:$port/api/health" || true; }
psql() { compose exec -T db psql --username=daymo --dbname=daymo --set=ON_ERROR_STOP=1 --tuples-only --no-align --command="$1"; }

# Which version the running app is. Asked inside the container: without a login,
# the app serves no file.
marker() { compose exec -T app sh -c 'if [ -e public/update-marker.txt ]; then echo new; else echo old; fi'; }
# Of the running app, without the leading `v`.
node_version() {
  local version
  version=$(compose exec -T app node --version) || return 1
  printf '%s\n' "${version#v}"
}

# check <description> <expected> <command...>
check() {
  local description=$1 expected=$2 actual
  shift 2
  actual=$("$@") || fail "$description: could not run '$*'"
  expect "$description" "$actual" "$expected"
}

# wait_for <description> <expected> <command...>
wait_for() {
  local description=$1 expected=$2 actual=""
  shift 2
  for _ in $(seq 1 90); do
    actual=$("$@") || actual="(command failed)"
    [ "$actual" = "$expected" ] && return 0
    sleep 1
  done
  fail "$description: expected '$expected', still '$actual'"
}

app_is_healthy() {
  wait_for "app health" healthy inspect app '{{.State.Health.Status}}'
  check "health response" '{"status":"ok"} 200' health
  port_in_use "$port" || fail "the port check does not see the running app"
}

# Opens a TCP connection from the network namespace of the Docker host. With
# Colima or Docker Desktop that is the virtual machine, not this computer.
# Prints `open` or `closed`, and fails if the probe itself could not run.
probe() {
  local result
  result=$(docker run --rm --pull never --network host --entrypoint bash "$probe_image" -c \
    'if timeout 3 bash -c "exec 3<>/dev/tcp/$0/$1" 2>/dev/null; then echo open; else echo closed; fi' \
    "$1" "$2") || return 1
  case $result in
    open | closed) printf '%s\n' "$result" ;;
    *) return 1 ;;
  esac
}

addresses() {
  inspect "$1" '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{.GlobalIPv6Address}} {{end}}'
}

# Logs in like a browser without JavaScript, from inside the app container, and
# opens the settings. Prints `rejected`, or `ok` and the session token, which must
# not end up in any output.
login() {
  compose exec -T -e LOGIN_USER="$username" -e LOGIN_PASSWORD="$1" app node - <<'JS'
const base = "http://127.0.0.1:3000";
(async () => {
  const page = await (await fetch(`${base}/login`)).text();
  const form = new FormData();
  for (const [input] of page.matchAll(/<input type="hidden"[^>]*>/g)) {
    const value = /value="([^"]*)"/.exec(input)?.[1] ?? "";
    form.set(/name="([^"]*)"/.exec(input)[1], value.replaceAll("&quot;", '"'));
  }
  form.set("username", process.env.LOGIN_USER);
  form.set("password", process.env.LOGIN_PASSWORD);
  const options = { method: "POST", body: form, headers: { origin: base }, redirect: "manual" };
  const response = await fetch(`${base}/login`, options);
  const cookie = response.headers.getSetCookie().find((c) => c.startsWith("__Host-daymo-session="));
  if (!cookie) return console.log("rejected");
  const settings = await fetch(`${base}/settings`, {
    headers: { cookie: cookie.split(";")[0] },
    redirect: "manual",
  });
  const token = cookie.split(";")[0].split("=")[1];
  console.log(settings.status === 200 ? `ok ${token}` : `settings answered ${settings.status}`);
})();
JS
}

# no_secrets_in_logs <secret...>: the logs of all containers, as they are now.
no_secrets_in_logs() {
  local logs secret
  logs=$(compose logs --no-color) || fail "could not read the logs"
  for secret in "$@"; do
    [ -n "$secret" ] || fail "an empty secret proves nothing"
    case $logs in
      *"$secret"*)
        dump_logs=false
        fail "the logs contain a username, password or session token"
        ;;
    esac
  done
}

# The script of the `backup` service, the files that it keeps, and one of them as
# the container sees it.
backup() { compose exec -T backup sh /scripts/backup.sh "$@"; }
backups() { ls -A "$work/backups"; }
backup_stat() { compose exec -T backup stat -c "$1" "/backups/$2"; }
partial_backups() { backups | grep -c partial || true; }
backup_health() { if backup healthy 2>/dev/null; then echo healthy; else echo old; fi; }
backup_count() { backups | grep -c '^daymo-.*Z\.dump$' || true; }
# Whether the service has looked for a backup and waits for the next time.
backup_sleeps() { compose exec -T backup ps -o args | grep -c '^sleep' || true; }
# Invented, and much older than any number of days that the test sets. More than
# the three that stay in any case.
old_backups=$(printf 'daymo-2020010%sT000000Z.dump\n' 1 2 3 4)
invent() { for name in "$@"; do echo invented >"$work/backups/$name"; done; }
left_over=.daymo-20200101T000000Z.partial.dump
# Out of the way, and back.
hide_backups() { mv "$work/backups"/daymo-*.dump "$work/aside/"; }
restore_backups() {
  rm -f "$work/backups"/daymo-*.dump
  mv "$work/aside"/* "$work/backups/"
}
mkdir "$work/aside"

# scripts/restore.sh on this project, and never on another one.
restore() {
  COMPOSE_PROJECT_NAME="$project" COMPOSE_FILE="$work/context/compose.yaml" \
    COMPOSE_ENV_FILES="$env_file" "$work/context/scripts/restore.sh" "$@"
}
# All that a user sees of their data, as one checksum.
# data [<database>]
data() {
  compose exec -T db psql --username=daymo --dbname="${1:-daymo}" --set=ON_ERROR_STOP=1 \
    --tuples-only --no-align --command="select md5(string_agg(line, chr(10) order by line)) from (
    select t::text as line from tasks t union all select e::text from events e
    union all select f::text from focus_sessions f union all select u::text from users u
    union all select a::text from audit_log a) lines"
}
databases() {
  psql "select string_agg(datname, ' ' order by datname) from pg_database where datname like 'daymo%'"
}
# Which containers run and since when, so that a short stop shows.
since() { inspect "$1" '{{.Id}} {{.State.StartedAt}}'; }
# As restore.sh and update.sh find it out.
eval "$(sed -n '/^process_start() {/,/^}/p' scripts/lock.sh)"
lock_gone() { ! docker inspect "$project-restore-lock" >/dev/null 2>&1 || fail "the lock is left"; }
# make_lock <start time>: the lock of a restore by the process of this script.
make_lock() {
  docker create --name "$project-restore-lock" --label "$label" --label "daymo.restore.pid=$$" \
    --label "daymo.restore.started=$1" --tmpfs /var/lib/postgresql "$(inspect db '{{.Config.Image}}')" >/dev/null
}
# The status of a page with a session, and of /mcp with a token.
session_status() {
  curl --silent --max-time 10 --output /dev/null --write-out '%{http_code}' \
    --header "cookie: __Host-daymo-session=$1" "http://127.0.0.1:$port/settings"
}
token_status() {
  curl --silent --max-time 10 --output /dev/null --write-out '%{http_code}' \
    --header "authorization: Bearer $1" --header 'content-type: application/json' \
    --header 'accept: application/json, text/event-stream' \
    --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}' \
    "http://127.0.0.1:$port/mcp"
}
# refused <message> <file>: the restore fails and leaves the running app as it is.
refused() {
  local message=$1 before after app db output
  before=$(data) && app=$(since app) && db=$(since db) || fail "could not look before a restore"
  if output=$(restore "$2" --yes 2>&1); then fail "$2 was restored"; fi
  [[ $output == *"$message"* ]] || fail "unclear message: $output"
  after=$(data) || fail "could not read the data"
  expect "data after a refused restore" "$after" "$before"
  check "app after a refused restore" "$app" since app
  check "db after a refused restore" "$db" since db
  lock_gone
  check "databases after a refused restore" daymo databases
  app_is_healthy
}

# The situation on a server: the same references, old content. Before anything is
# built or started.
if "$stale"; then
  step "Tag older base images as the current ones"
  docker pull "postgres:$stale_postgres-alpine"
  docker tag "postgres:$stale_postgres-alpine" postgres:18-alpine
  docker pull "node:$stale_node-alpine"
  docker tag "node:$stale_node-alpine" node:24-alpine
fi

# The images are built from a copy, whose Dockerfile labels every stage. The label
# must be the first step: it then is on every image, and the Dockerfile of a
# deployment needs no argument for it.
mkdir "$work/context"
tar -cf - --exclude=node_modules --exclude=.git --exclude=.next --exclude=.claude --exclude=./backups --exclude='.env*' . |
  tar -xf - -C "$work/context"
# Any other stage must build on an earlier one, or it would not inherit the label.
awk -v label="$label" '
  { print }
  toupper($1) == "FROM" {
    if ($0 == "FROM node:24-alpine AS base") { print "LABEL " label; labelled = 1 }
    else if (!($2 in stages)) wrong = 1
    if (toupper($3) == "AS") stages[$4] = 1
  }
  END { exit !labelled || wrong }
' docker/Dockerfile >"$work/context/docker/Dockerfile" || {
  echo "docker/Dockerfile: every FROM but 'FROM node:24-alpine AS base' must name an earlier stage." >&2
  exit 1
}
# Files that must stay out of the images, as .dockerignore says.
mkdir -p "$work/context/public"
for file in .env .env.local public/.env src/lib/.env drizzle/.env; do
  echo '# must not be in an image' >"$work/context/$file"
done

# Only where systemd is there anyway, as on the runners of GitHub.
if command -v systemd-analyze >/dev/null; then
  step "The units of the update timer are valid"
  mkdir "$work/units"
  for unit in docker/systemd/daymo-update.{service,timer}; do
    sed "s|@DAYMO_DIR@|$PWD|g" "$unit" >"$work/units/${unit##*/}"
  done
  systemd-analyze verify "$work/units"/* || fail "systemd refuses the units"
fi

step "Compose refuses to start without POSTGRES_PASSWORD"
printf 'POSTGRES_PASSWORD=\n' >"$env_file"
if output=$(compose config --quiet 2>&1); then fail "an empty password was accepted"; fi
case $output in
  *"Set POSTGRES_PASSWORD"*) ;;
  *) fail "unclear message: $output" ;;
esac

# Characters that would break a database URL, and a development DATABASE_URL that
# must not reach the containers.
db_password="$(openssl rand -hex 24)@:/?#%&\$x"
# Created here, so that it belongs to the user who runs the test.
mkdir "$work/backups"
{
  printf "POSTGRES_PASSWORD='%s'\n" "$db_password"
  printf "DAYMO_BACKUP_DIR='%s'\n" "$work/backups"
  printf 'DAYMO_PORT=%s\n' "$port"
  printf 'DATABASE_URL=postgres://leak:leak@leak.invalid:5432/leak\n'
} >"$env_file"

step "compose.images.yaml replaces the builds by images and changes nothing else"
{
  cat "$env_file"
  echo 'COMPOSE_FILE=compose.yaml:compose.images.yaml'
} >"$work/images.env"
# The whole configuration holds the password, so it is never printed.
built=$(compose config | awk '
  /^    build:$/ { build = 1; builds++; next }
  build && /^      / { next }
  { build = 0; print }
  END { exit builds != 2 }') || fail "compose.yaml does not build exactly two images"
chosen=$(compose_chosen config | sed '/^    image: ghcr\.io\//d') || fail "no configuration with the images"
[ "$chosen" = "$built" ] || fail "compose.images.yaml changes more than the builds and the images"
images() { compose_chosen config --images | sort; }
expected_images() {
  printf '%s\n' "ghcr.io/philipwie/daymo-app:$1" "ghcr.io/philipwie/daymo-migrate:$1" \
    postgres:18-alpine postgres:18-alpine
}
expected=$(expected_images main)
check "published images by default" "$expected" images
expected=$(expected_images some-version)
DAYMO_VERSION=some-version check "published images of a version" "$expected" images

step "The app does not start without an initial password"
started=true
if compose up --detach; then fail "up succeeded without a password for the first user"; fi
check "migrate exit code" 1 inspect migrate '{{.State.ExitCode}}'
check "app state" created inspect app '{{.State.Status}}'
logs=$(compose logs --no-color migrate)
case $logs in
  *"DAYMO_INITIAL_PASSWORD is not set"*) ;;
  *) fail "unclear message: $logs" ;;
esac

username=smoke-login-user
password=$(openssl rand -hex 16)
printf 'DAYMO_USERNAME=%s\nDAYMO_INITIAL_PASSWORD=%s\n' "$username" "$password" >>"$env_file"

step "Start from nothing ($project, port $port)"
compose up --detach
app_is_healthy
check "migrate exit code" 0 inspect migrate '{{.State.ExitCode}}'
# Without the label, the cleanup would find nothing and report success.
for service in app migrate; do
  check "label of the $service image" "$project" \
    docker image inspect --format '{{index .Config.Labels "daymo.test-run"}}' "$project-$service"
done

step "Neither image holds an .env file"
for service in app migrate; do
  found=$(docker run --rm --pull never --network none --entrypoint find "$project-$service" \
    /app -name '.env*') || fail "could not search the $service image"
  expect ".env files in the $service image" "$found" ""
done

step "A backup appears by itself and holds the user"
wait_for "backup health" healthy inspect backup '{{.State.Health.Status}}'
made=$(backups) || fail "could not list the backups"
[[ $made =~ ^daymo-[0-9]{8}T[0-9]{6}Z\.dump$ ]] || fail "expected one backup, got: $made"
check "mode of the backup" 600 backup_stat %a "$made"
owner=$(compose exec -T backup stat -c %u:%g /backups)
check "owner of the backup" "$owner" backup_stat %u:%g "$made"
[ -O "$work/backups/$made" ] || fail "the backup does not belong to the user of the directory"
rows=$(compose exec -T backup pg_restore --data-only --table=users --file=- "/backups/$made") ||
  fail "the backup cannot be read"
grep -q "$username" <<<"$rows" || fail "the backup does not hold the user"
check "backup port bindings" "" bindings backup
check "volumes of backup" "" inspect backup '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}{{end}}{{end}}'
check "DAYMO variables in backup" DAYMO_BACKUP_DAYS=14 compose exec -T backup sh -c 'env | grep ^DAYMO_'

step "Backups: health, a backup at once, and the removal of old ones"
# There is a fresh backup, so it then sleeps for minutes and stays out of the way.
compose restart backup
wait_for "the service sleeps" 1 backup_sleeps
hide_backups
if backup healthy 2>/dev/null; then fail "healthy without any backup"; fi
# shellcheck disable=SC2086
invent $old_backups
if backup healthy 2>/dev/null; then fail "healthy with only old backups"; fi
invent daymo-29990101T000000Z.dump
if backup healthy 2>/dev/null; then fail "healthy because of a name in the future"; fi
rm "$work/backups/daymo-29990101T000000Z.dump"
for days in 0 -1 1.5; do
  if output=$(compose exec -T -e DAYMO_BACKUP_DAYS="$days" backup sh /scripts/backup.sh now 2>&1); then
    fail "$days days were accepted"
  fi
  [[ $output == *"DAYMO_BACKUP_DAYS must be"* ]] || fail "unclear message: $output"
done
check "backups after refused settings" "$old_backups" backups
made=$(compose exec -T -e DAYMO_BACKUP_DAYS=99999 backup sh /scripts/backup.sh now 2>/dev/null) ||
  fail "a backup at once failed"
check "backups while old ones are kept" "$old_backups"$'\n'"$made" backups
rm "$work/backups/$made"
invent notes-20200101.dump "$left_over"
# Of 10, 9 and 8 days ago, so within the default of 14.
recent=$(compose exec -T backup sh -c 'for days in 10 9 8; do
  date -u -d "@$(($(date +%s) - days * 86400))" +daymo-%Y%m%dT%H%M%SZ.dump; done') || fail "no dates"
# shellcheck disable=SC2086
invent $recent
made=$(backup now 2>/dev/null) || fail "a backup at once failed"
check "backups after the removal of old ones" "$recent"$'\n'"$made"$'\n'"notes-20200101.dump" backups
# The newest three stay, however old. One from a wrong clock is none of them.
invent daymo-29990101T000000Z.dump
newest=$(compose exec -T -e DAYMO_BACKUP_DAYS=1 backup sh /scripts/backup.sh now 2>/dev/null) ||
  fail "a backup at once failed"
rm "$work/backups/daymo-29990101T000000Z.dump"
check "backups that always stay" \
  "${recent##*$'\n'}"$'\n'"$made"$'\n'"$newest"$'\n'"notes-20200101.dump" backups
backup healthy || fail "not healthy with a fresh backup"
rm "$work/backups/notes-20200101.dump"
restore_backups

step "Installing the app needs no login, and the image has the icons"
served() { curl --silent --max-time 10 --output /dev/null --write-out '%{http_code}' "http://127.0.0.1:$port$1"; }
for path in /manifest.webmanifest /sw.js /offline /icons/icon-192.png; do
  check "$path without a login" 200 served "$path"
done

step "The image sends the security headers"
headers=$(curl --silent --show-error --max-time 10 --dump-header - --output /dev/null \
  "http://127.0.0.1:$port/login") || fail "could not read the headers"
for header in "content-security-policy: default-src 'self'; script-src 'self' 'nonce-" \
  "x-content-type-options: nosniff" "x-frame-options: DENY"; do
  grep -qiF "$header" <<<"$headers" || fail "missing header: $header"
done
if grep -qi '^x-powered-by:' <<<"$headers"; then fail "X-Powered-By is sent"; fi

step "Only the app is published, and only on 127.0.0.1"
check "app port bindings" "127.0.0.1:$port " bindings app
check "db port bindings" "" bindings db

step "The database cannot be reached from the Docker host"
probe_image=$(inspect db '{{.Config.Image}}')
app_addresses=$(addresses app)
db_addresses=$(addresses db)
[ -n "${app_addresses// /}" ] && [ -n "${db_addresses// /}" ] || fail "a container has no address"
# The control: the same probe does reach the app's container address.
reached=false
for address in $app_addresses; do
  result=$(probe "$address" 3000) || fail "the probe did not run"
  if [ "$result" = open ]; then reached=true; fi
done
"$reached" || fail "the probe cannot reach the app either, so it proves nothing"
for address in $db_addresses; do
  check "database at its container address $address" closed probe "$address" 5432
done
# No IPv6 address besides loopback, not even a link-local one. Without IPv6 in the
# kernel, the file does not exist.
ipv6=$(compose exec -T db sh -c '[ ! -e /proc/net/if_inet6 ] || grep -v " lo$" /proc/net/if_inet6 || [ $? = 1 ]')
expect "database IPv6 addresses" "$ipv6" ""

step "App and migrate do not run as root"
check "app server user" 1000 compose exec -T app stat -c %u /proc/1
check "migrate user" 1000 compose run --rm --no-deps -T migrate id -u

step "The development DATABASE_URL does not reach the app"
check "app DATABASE_URL" "postgres://daymo@db:5432/daymo" compose exec -T app printenv DATABASE_URL

step "The login works, and only migrate has the initial password"
result=$(login "$password") || fail "the login did not run"
expect "login" "${result%% *}" ok
token=${result#ok }
# Before anything recreates a container: these logs show the creation of the user.
logs=$(compose logs --no-color migrate)
case $logs in
  *"Initial user created."*) ;;
  *) fail "the logs do not show that the user was created" ;;
esac
no_secrets_in_logs "$username" "$password" "$token"
check "DAYMO variables in the app" 0 compose exec -T app sh -c 'env | grep -c ^DAYMO_ || true'

step "No log holds what was searched for"
# The text is in the address of the page and in the request for the results.
searched=searched-marker-text
compose exec -T -e SEARCHED="$searched" -e TOKEN="$token" app node - <<'JS' || fail "the search did not work"
const base = "http://127.0.0.1:3000";
const cookie = `__Host-daymo-session=${process.env.TOKEN}`;
(async () => {
  const page = await fetch(`${base}/tasks/search?q=${process.env.SEARCHED}`, {
    headers: { cookie },
    redirect: "manual",
  });
  const results = await fetch(`${base}/api/tasks/search`, {
    method: "POST",
    headers: { cookie, origin: base, "content-type": "application/json" },
    body: JSON.stringify({ type: "search", query: `q=${process.env.SEARCHED}`, shown: [] }),
  });
  const { total } = await results.json();
  if (page.status !== 200 || total !== 0) throw new Error(`answered ${page.status} and ${results.status}`);
  // Without a session the address goes on to the login.
  await fetch(`${base}/tasks/search?q=${process.env.SEARCHED}`, { redirect: "manual" });
})();
JS
no_secrets_in_logs "$searched"

step "Changing the initial password later has no effect"
changed=$(openssl rand -hex 16)
printf 'DAYMO_INITIAL_PASSWORD=%s\n' "$changed" >>"$env_file"
compose up --detach
app_is_healthy
check "login with the changed password" rejected login "$changed"
logs=$(compose logs --no-color app) || fail "could not read the logs"
grep -qE '[0-9]{4}-[0-9-]{5}T[0-9:.]{12}Z Rejected login: invalid$' <<<"$logs" ||
  fail "the rejected login is not in the log"
result=$(login "$password") || fail "the login did not run"
expect "login with the first password" "${result%% *}" ok
no_secrets_in_logs "$username" "$password" "$changed" "$token" "${result#ok }"

step "Removing the initial password recreates migrate without it"
# The value in the environment of the stopped container.
initial_password() {
  local values
  values=$(inspect migrate '{{range .Config.Env}}{{println .}}{{end}}') || return 1
  printf '%s\n' "$values" | grep '^DAYMO_INITIAL_PASSWORD='
}
old=$(container migrate) || fail "there is no migrate container"
kept=$(initial_password) || fail "could not read the migrate environment"
[ "$kept" = "DAYMO_INITIAL_PASSWORD=$changed" ] || fail "the migrate container does not have the password"
printf 'DAYMO_INITIAL_PASSWORD=\n' >>"$env_file"
compose up --detach
app_is_healthy
new=$(container migrate) || fail "there is no migrate container"
[ "$new" != "$old" ] || fail "migrate was not recreated"
check "migrate exit code" 0 inspect migrate '{{.State.ExitCode}}'
check "password in the migrate container" "DAYMO_INITIAL_PASSWORD=" initial_password

step "The documented update keeps the data"
if "$stale"; then
  # Without these, the update would prove nothing.
  db_before=$(psql 'show server_version')
  node_before=$(node_version)
  expect "PostgreSQL before the update" "$db_before" "$stale_postgres"
  expect "Node.js before the update" "$node_before" "$stale_node"
fi
if "$stale"; then
  compose pull db
  compose build --pull
else
  echo "Fetching newer base images is only tested in CI (DAYMO_TEST_STALE_IMAGES=1)."
  compose build
fi
compose up --detach
app_is_healthy
if "$stale"; then
  db_after=$(psql 'show server_version')
  node_after=$(node_version)
  echo "PostgreSQL $db_before -> $db_after, Node.js $node_before -> $node_after"
  newer "$db_after" "$db_before" || fail "PostgreSQL was not updated"
  newer "$node_after" "$node_before" || fail "Node.js was not updated"
  expect "PostgreSQL major version" "${db_after%%.*}" "${db_before%%.*}"
fi
check "stored user" "$username" psql 'select username from users'
result=$(login "$password") || fail "the login did not run"
expect "login after the update" "${result%% *}" ok

step "Data survives down and up"
compose down
compose up --detach
app_is_healthy
check "stored user" "$username" psql 'select username from users'

step "The stack and a restore work with images under the published names"
docker tag "$project-app" "$published_app"
docker tag "$project-migrate" "$published_migrate"
compose_published up --detach --pull never --no-build
app_is_healthy
check "image of app" "$published_app" inspect app '{{.Config.Image}}'
check "image of migrate" "$published_migrate" inspect migrate '{{.Config.Image}}'
check "migrate exit code" 0 inspect migrate '{{.State.ExitCode}}'
check "stored user" "$username" psql 'select username from users'
made=$(backup now 2>/dev/null) || fail "a backup at once failed"
# restore_published <version> <arguments of restore.sh...>
restore_published() {
  local version=$1
  shift
  COMPOSE_PROJECT_NAME="$project" COMPOSE_ENV_FILES="$env_file" DAYMO_VERSION="$version" \
    COMPOSE_FILE="$work/context/compose.yaml:$work/context/compose.images.yaml" \
    "$work/context/scripts/restore.sh" "$@"
}
# A `docker` that fetches nothing, to see what the script would fetch.
mkdir "$work/stub"
printf '#!/bin/sh\n[ "$1" != pull ] || { echo "no fetching of $2" >&2; exit 1; }\nexec "%s" "$@"\n' \
  "$(command -v docker)" >"$work/stub/docker"
chmod +x "$work/stub/docker"
running_app=$(since app) || fail "could not look before a restore"
if output=$(PATH="$work/stub:$PATH" restore_published "$project-absent" "$made" --yes 2>&1); then
  fail "restored without the images"
fi
[[ $output == *"no fetching of ghcr.io/philipwie/daymo-"*"Nothing was restored"* ]] ||
  fail "unclear message: $output"
[[ $output != *"==> Stop Daymo"* ]] || fail "Daymo was stopped before the images were there"
check "app after missing images" "$running_app" since app
lock_gone
output=$(restore_published "$project" "$made" --yes 2>&1) || fail "the restore failed: $output"
app_is_healthy
check "image of app after the restore" "$published_app" inspect app '{{.Config.Image}}'
check "stored user" "$username" psql 'select username from users'
# Back to the built images.
compose up --detach
app_is_healthy
check "image of app" "$project-app" inspect app '{{.Config.Image}}'
docker image rm --no-prune "$published_app" "$published_migrate" >/dev/null

step "An installation with published images, cloned from a repository"
# A repository and a clone of it as on a server, without the settings of the user.
git_settings=(GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid
  GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid)
tgit() { env "${git_settings[@]}" git "$@"; }
mkdir "$work/source"
tar -C "$work/context" -cf - . | tar -C "$work/source" -xf -
tgit -C "$work/source" init --quiet --initial-branch=main
tgit -C "$work/source" add --all
tgit -C "$work/source" commit --quiet --message first
tgit clone --quiet --bare "$work/source" "$work/remote.git"
tgit -C "$work/source" remote add origin "$work/remote.git"
tgit clone --quiet "$work/remote.git" "$work/server"
# commit: a new commit on the branch. Prints its SHA.
commit() {
  echo "$RANDOM" >>"$work/source/README.md" &&
    tgit -C "$work/source" commit --quiet --all --message next &&
    tgit -C "$work/source" push --quiet origin main &&
    tgit -C "$work/source" rev-parse HEAD
}
# release: a commit that arrives by a merge commit, like a release on `main`. Sets
# `side` to the commit that was merged.
release() {
  tgit -C "$work/source" switch --quiet --create side &&
    echo side >>"$work/source/README.md" &&
    tgit -C "$work/source" commit --quiet --all --message side &&
    side=$(tgit -C "$work/source" rev-parse HEAD) &&
    tgit -C "$work/source" switch --quiet main &&
    tgit -C "$work/source" merge --quiet --no-ff --message release side &&
    tgit -C "$work/source" push --quiet origin main
}
# edit <file of the repository> <awk program>: for the next commit.
edit() {
  awk "$2" "$work/source/$1" >"$work/edited" && cat "$work/edited" >"$work/source/$1"
}
# publish <sha> [<command of migrate>]: the images of a commit, as GitHub makes
# them, from the built ones and without a build.
publish() {
  local target id change
  for target in app migrate; do
    change=(--change "LABEL org.opencontainers.image.revision=$1")
    if [ "$target" = migrate ] && [ $# -gt 1 ]; then change+=(--change "CMD $2"); fi
    id=$(docker create --network none "$project-$target") &&
      docker commit "${change[@]}" "$id" "ghcr.io/philipwie/daymo-$target:$1" >/dev/null &&
      docker rm --volumes "$id" >/dev/null || fail "could not make the image of $target"
  done
}
server_files="$work/server/compose.yaml:$work/server/compose.images.yaml"
compose_server() {
  "${compose_command[@]}" --project-name "$project" --env-file "$work/server/.env" \
    --file "$work/server/compose.yaml" --file "$work/server/compose.images.yaml" "$@"
}
# A `docker` whose `pull` finds the images, does not find them, or has no network.
cat >"$work/stub/docker" <<STUB
#!/bin/sh
if [ "\$1" = pull ]; then
  case \${PULL:-there} in
    there) exit 0 ;;
    other) case \$3 in ghcr.io/*) exit 0 ;; *) echo "no such host" >&2 ;; esac ;;
    edit) echo "by hand" >>"$work/server/README.md"; exit 0 ;;
    absent) echo "failed to resolve reference \"\$3\": \$3: not found" >&2 ;;
    *) echo "Error response from daemon: Get https://ghcr.io/v2/: dial tcp: no such host" >&2 ;;
  esac
  exit 1
fi
# Once, if the test asks for it: the app is still starting.
case "\$*" in
  *.State.Health*) if rm "$work/starting" 2>/dev/null; then echo "running starting"; exit 0; fi ;;
esac
exec "$(command -v docker)" "\$@"
STUB
chmod +x "$work/stub/docker"
# update <arguments of update.sh...>: PULL says what fetching does, and `prefix`
# runs it as another user.
prefix=()
update() {
  ${prefix[@]+"${prefix[@]}"} env "${git_settings[@]}" PATH="$work/stub:$PATH" PULL="${PULL:-there}" \
    COMPOSE_PROJECT_NAME="$project" COMPOSE_FILE="$server_files" \
    COMPOSE_ENV_FILES="$work/server/.env" "$work/server/scripts/update.sh" "$@"
}
first=$(tgit -C "$work/server" rev-parse HEAD) || fail "the clone has no commit"
publish "$first"
{
  cat "$env_file"
  echo 'COMPOSE_FILE=compose.yaml:compose.images.yaml'
  echo "DAYMO_VERSION=$first"
} >"$work/server/.env"
# Not the mode of a new temporary file, to see that it is kept.
chmod 640 "$work/server/.env"
compose_server up --detach --pull never --no-build
app_is_healthy
backup_sleeps_now() { wait_for "the backup service sleeps" 1 backup_sleeps; }
backup_sleeps_now

# All that an update without success must leave as it is.
installation() {
  since app && since db && since backup && backup_count &&
    tgit -C "$work/server" rev-parse HEAD && cat "$work/server/.env"
}
# unchanged <success or failure> <message> <arguments of update.sh...>
unchanged() {
  local expected=$1 message=$2 before after output result=success
  shift 2
  before=$(installation) || fail "could not look before an update"
  output=$(update "$@" 2>&1) || result=failure
  [ "$result" = "$expected" ] || fail "update that changes nothing ($message): $result: $output"
  [[ $output == *"$message"* ]] || fail "unclear message: $output"
  [[ $output != *"$db_password"* ]] || {
    dump_logs=false
    fail "the output of the update holds the database password"
  }
  after=$(installation) || fail "could not look after an update"
  [ "$after" = "$before" ] || fail "the installation changed: $output"
  lock_gone
}

step "Nothing new changes nothing"
unchanged success "Nothing new"
unchanged success "" --timer

step "Without images, network, backup, a clean clone or the lock, nothing changes"
second=$(commit) || fail "could not make a commit"
PULL=absent unchanged success "are not there yet" --timer
PULL=network unchanged failure "Could not fetch ghcr.io/philipwie/daymo-migrate:$second" --timer
publish "$second"
# The stopped service: a container of its own makes the backup, which this
# setting lets fail.
compose_server stop backup
echo 'DAYMO_BACKUP_DAYS=0' >>"$work/server/.env"
unchanged failure "No backup, so no update"
grep -v '^DAYMO_BACKUP_DAYS=0$' "$work/server/.env" >"$work/edited"
cat "$work/edited" >"$work/server/.env"
compose_server start backup
backup_sleeps_now
echo changed >>"$work/server/README.md"
unchanged failure "were changed by hand"
tgit -C "$work/server" checkout --quiet README.md
make_lock "$(process_start $$)"
# `unchanged` expects that no lock is left.
for arguments in "" --timer; do
  before=$(installation) || fail "could not look before an update"
  result=success
  # shellcheck disable=SC2086
  output=$(update $arguments 2>&1) || result=failure
  [[ $output == *"Another update or restore"* ]] || fail "unclear message: $output"
  expect "update while locked $arguments" "$result" "$([ -n "$arguments" ] && echo success || echo failure)"
  after=$(installation) || fail "could not look after an update"
  [ "$after" = "$before" ] || fail "a locked update changed the installation"
done
docker rm "$project-restore-lock" >/dev/null || fail "the lock of another run was removed"

step "An update keeps the data, makes a backup and sets the version"
# In CI as root, as the timer runs: git then runs as the owner of the clone.
if [ "${CI:-}" = true ] && sudo -n true 2>/dev/null; then prefix=(sudo -n env HOME=/root); fi
env_listing() { ls -ln "$work/server/.env" | awk '{ print $1, $3, $4 }'; }
other_settings() { grep -v '^DAYMO_VERSION=' "$work/server/.env"; }
listing=$(env_listing)
settings=$(other_settings)
before_data=$(data) || fail "could not read the data"
count=$(backup_count) || fail "could not count the backups"
output=$(update 2>&1) || fail "the update failed: $output"
app_is_healthy
[[ $output == *"from ${first:0:12} to ${second:0:12}. Backup from before: daymo-"* ]] ||
  fail "unclear message: $output"
check "commit of the clone" "$second" tgit -C "$work/server" rev-parse HEAD
check "image of app" "ghcr.io/philipwie/daymo-app:$second" inspect app '{{.Config.Image}}'
check "data after the update" "$before_data" data
check "backups after the update" $((count + 1)) backup_count
check "version in the settings" "DAYMO_VERSION=$second" grep '^DAYMO_VERSION=' "$work/server/.env"
check "mode and owner of the settings" "$listing" env_listing
check "other settings" "$settings" other_settings
check "files of another user in the clone" "" find "$work/server" ! -user "$(id -u)"
prefix=()
lock_gone

step "An older version is never started on the data of a newer one"
tgit -C "$work/source" push --quiet origin "$first:refs/heads/develop"
tgit -C "$work/server" switch --quiet --force-create develop "$first"
unchanged failure "does not contain"
tgit -C "$work/server" switch --quiet main

step "A stopped app stays stopped, and a version left from going back is corrected"
compose_server stop app
unchanged success "" --timer
compose_server start app
app_is_healthy
echo "DAYMO_VERSION=$first" >>"$work/server/.env"
output=$(update 2>&1) || fail "the update failed: $output"
[[ $output == *"now names the one that runs"*"Nothing new"* ]] || fail "unclear message: $output"
check "version in the settings" "DAYMO_VERSION=$second" grep '^DAYMO_VERSION=' "$work/server/.env"

step "A commit whose Compose files do not fit the settings changes nothing"
cp "$work/source/compose.yaml" "$work/compose.kept"
edit compose.yaml '{ print } /^x-database-environment:/ { print "  DAYMO_NEW: ${DAYMO_NEW:?Set DAYMO_NEW}" }'
unfit=$(commit) || fail "could not make a commit"
unchanged failure "do not work with the settings here" --timer

step "A failed start is reported, not tried again by the timer, and tried by hand"
# The repair, which also changes the backup service: it then waits for `migrate`.
cp "$work/compose.kept" "$work/source/compose.yaml"
edit compose.yaml '{ print } / DAYMO_BACKUP_DAYS: / { print "      SMOKE_CHANGED: \"1\"" }'
third=$(commit) || fail "could not make a commit"
publish "$third" '["false"]'
before_data=$(data) || fail "could not read the data"
if output=$(update --timer 2>&1); then fail "an update that cannot start succeeded"; fi
[[ $output == *"is not complete"*"Version from before: $second"*"Backup from before: daymo-"* ]] ||
  fail "unclear message: $output"
kept=$(sed -n 's/.*Backup from before: //p' <<<"$output")
[ -f "$work/backups/$kept" ] || fail "the named backup does not exist"
check "state of the changed backup service" created inspect backup '{{.State.Status}}'
check "version in the settings" "DAYMO_VERSION=$third" grep '^DAYMO_VERSION=' "$work/server/.env"
unchanged failure "is not tried again by itself" --timer
if output=$(update 2>&1); then fail "an update that cannot start succeeded"; fi
[[ $output == *"==> Start ${third:0:12}"*"Backup from before: $kept"*"Backup from just now: daymo-"* ]] ||
  fail "not tried again by hand: $output"

step "A repaired commit gets out of a failed update"
release || fail "could not make a release"
fourth=$(tgit -C "$work/source" rev-parse HEAD) || fail "no commit"
PULL=absent unchanged failure "is still down after the failed update" --timer
publish "$fourth"
output=$(update --timer 2>&1) || fail "the update failed: $output"
app_is_healthy
[[ $output == *"from ${second:0:12} to ${fourth:0:12}. Backup from before: $kept"*"Backup from just now: daymo-"* ]] ||
  fail "unclear message: $output"
check "data after the update" "$before_data" data
check "state of the backup service" running inspect backup '{{.State.Status}}'
[ ! -e "$work/server/.git/daymo-update-failed" ] || fail "the failure is still remembered"
# The version from before last is gone, the one from before stays.
image_there() { if docker image inspect "ghcr.io/philipwie/daymo-app:$1" >/dev/null 2>&1; then echo yes; else echo no; fi; }
check "image of the oldest version" no image_there "$first"
check "image of the version from before" yes image_there "$second"

step "From a release, the branch develop can be chosen"
tgit -C "$work/source" switch --quiet side
echo next >>"$work/source/README.md"
tgit -C "$work/source" commit --quiet --all --message next
tgit -C "$work/source" push --quiet origin side:develop
tgit -C "$work/source" switch --quiet main
tgit -C "$work/server" switch --quiet --force-create develop "$side"
PULL=absent unchanged success "are not there yet"
tgit -C "$work/server" switch --quiet main

step "A merge that fails is undone, and the timer tries it once"
echo new >"$work/source/added-file"
echo next >>"$work/source/docs/deployment.md"
tgit -C "$work/source" add added-file
fifth=$(commit) || fail "could not make a commit"
publish "$fifth"
count=$(backup_count) || fail "could not count the backups"
# git can write the other files, but not this one.
chmod a-w "$work/server/docs"
result=success
output=$(update --timer 2>&1) || result=failure
chmod u+w "$work/server/docs"
expect "update with a failing merge" "$result" failure
[[ $output == *"Could not update the code. Nothing was changed."* ]] || fail "unclear message: $output"
check "commit of the clone" "$fourth" tgit -C "$work/server" rev-parse HEAD
check "files of the clone" "" tgit -C "$work/server" status --porcelain --untracked-files=normal
unchanged failure "is not tried again by itself" --timer
check "backups after two runs of the timer" $((count + 1)) backup_count
app_is_healthy

step "A change by hand during an update stays, and an old failure is not remembered"
if output=$(PULL=edit update 2>&1); then fail "updated over a change by hand"; fi
[[ $output == *"was changed during the update"* ]] || fail "unclear message: $output"
check "change by hand" "by hand" tail -n 1 "$work/server/README.md"
check "commit of the clone" "$fourth" tgit -C "$work/server" rev-parse HEAD
tgit -C "$work/server" checkout --quiet README.md
# As if the update to the version that runs had failed first, and was repaired.
echo "$fourth $first daymo-20200101T000000Z.dump" >"$work/server/.git/daymo-update-failed"
output=$(update 2>&1) || fail "the update failed: $output"
app_is_healthy
[[ $output == *"from ${fourth:0:12} to ${fifth:0:12}. Backup from before: daymo-"* ]] || fail "unclear message: $output"
[[ $output != *daymo-20200101T000000Z.dump* ]] || fail "an old backup is named: $output"
check "image of the version from before" yes image_there "$fourth"

step "A failed update that works after all is not done again, also while it starts"
for arguments in "" --timer; do
  echo "$fifth $fourth daymo-20200101T000000Z.dump" >"$work/server/.git/daymo-update-failed"
  : >"$work/starting"
  message="Nothing new"
  [ -z "$arguments" ] || message=""
  # shellcheck disable=SC2086
  unchanged success "$message" $arguments
  [ ! -e "$work/starting" ] || fail "the update did not look at the state of the app"
  [ ! -e "$work/server/.git/daymo-update-failed" ] || fail "the failure is still remembered"
  check "image of the version from before" yes image_there "$fourth"
done

step "A stopped app is started again by hand, and the version from before stays"
compose_server stop app
output=$(update 2>&1) || fail "the update failed: $output"
app_is_healthy
[[ $output == *"Started ${fifth:0:12} again"* ]] || fail "unclear message: $output"
check "image of the version from before" yes image_there "$fourth"

step "An image of another service that cannot be fetched changes nothing"
sed 's/postgres:18-alpine/postgres:0-absent/' "$work/source/compose.yaml" >"$work/edited"
cat "$work/edited" >"$work/source/compose.yaml"
commit >/dev/null || fail "could not make a commit"
PULL=other unchanged failure "Could not fetch postgres:0-absent" --timer

step "An app that was built here is not updated"
compose up --detach
app_is_healthy
unchanged failure "It is not known which version"

step "The database log holds no content of a rejected row"
# Built by the database, so that the logged statement does not hold it either.
marker=rejected-row-marker
rejected="insert into tasks (title, position, status)
  values (reverse('$(rev <<<"$marker")'), 1, 'invalid')"
if psql "$rejected" >/dev/null 2>&1; then fail "the invalid row was accepted"; fi
logs=$(compose logs --no-color db) || fail "could not read the database logs"
grep -q tasks_status_check <<<"$logs" || fail "the rejected row left no log entry"
if grep -q "$marker" <<<"$logs"; then
  dump_logs=false
  fail "the database log holds the content of a row"
fi

step "Health reports a stopped database and recovers"
compose stop db
wait_for "health without database" '{"status":"error"} 503' health
# A failed backup leaves nothing behind and removes nothing, however old.
hide_backups
# shellcheck disable=SC2086
invent $old_backups "$left_over"
if output=$(backup now 2>&1); then fail "a backup without a database succeeded"; fi
[[ $output == *"Backup failed: "* ]] || fail "unclear message: $output"
[[ $output != *"$db_password"* ]] || fail "the message holds the database password"
check "backups after a failure" "$old_backups" backups
restore_backups
compose start db
wait_for "health after restart" '{"status":"ok"} 200' health

step "An update with a broken migration does not start the new version"
# The new version: one more migration, and a file that only its app serves.
cp -R "$work/context" "$work/new"
mkdir -p "$work/new/public"
echo new >"$work/new/public/update-marker.txt"
awk '/^  \]$/ { print "  ,{\"idx\":9999,\"version\":\"7\",\"when\":9999999999999,\"tag\":\"9999_smoke\",\"breakpoints\":true}" } { print }' \
  drizzle/meta/_journal.json >"$work/new/drizzle/meta/_journal.json"
grep -q 9999_smoke "$work/new/drizzle/meta/_journal.json" || fail "the journal was not extended"
printf 'create table smoke_update (id integer);\n--> statement-breakpoint\nselect daymo_no_such_function();\n' \
  >"$work/new/drizzle/9999_smoke.sql"

check "version before the update" old marker
# Build as a separate step, like the guide: after `up --build`, Compose 2.37.1 to
# 2.38.2 keep the old containers.
compose_new build
if compose_new up --detach; then fail "up succeeded although the migration cannot"; fi
check "migrate exit code" 1 inspect migrate '{{.State.ExitCode}}'
# Compose has already removed the old app container at this point.
check "app state" created inspect app '{{.State.Status}}'
if port_in_use "$port"; then fail "something listens on the app port"; fi
check "stored user" "$username" psql 'select username from users'
check "table of the failed migration" "" psql "select to_regclass('public.smoke_update')"

step "The previous version and then a repaired update start again"
compose build
compose up --detach
app_is_healthy
check "previous version" old marker

# For the restore below: data and backups of the previous version.
psql "with task as (
    insert into tasks (title, position) values ('smoke task', 1) returning id),
  calendar as (
    insert into calendars (name, color) values ('smoke', '#000000') returning id),
  event as (
    insert into events (calendar_id, title, all_day, start_date, end_date)
    select id, 'smoke event', true, '2030-01-01', '2030-01-01' from calendar),
  focus as (
    insert into focus_sessions (task_id, kind, status, planned_seconds, started_at, ended_at)
    select id, 'focus', 'completed', 1500, now() - interval '1 hour', now() from task)
  insert into audit_log (change_id, actor, action, entity_type, entity_id, after)
  select uuidv7(), 'ui', 'create', 'task', id, '{}' from task" >/dev/null
psql "update users set focus_minutes = 40" >/dev/null
agent_token="daymo_$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')"
token_hash=$(printf '%s' "$agent_token" | openssl dgst -sha256 -r)
psql "insert into api_tokens (user_id, name, token_hash, scope)
  select id, 'smoke', '${token_hash%% *}', 'read' from users" >/dev/null
result=$(login "$password") || fail "the login did not run"
session=${result#ok }
check "session before the backup" 200 session_status "$session"
check "token before the backup" 200 token_status "$agent_token"
old_data=$(data) || fail "could not read the data"
old_backup=$(backup now 2>/dev/null) || fail "a backup at once failed"
# With this table already there, the migration of the new version fails.
psql 'create table smoke_update (id integer)' >/dev/null
unmigratable=$(backup now 2>/dev/null) || fail "a backup at once failed"
psql 'drop table smoke_update' >/dev/null
old_migrate=$(docker image inspect --format '{{.Id}}' "$project-migrate") || fail "no migrate image"

echo 'create table smoke_update (id integer);' >"$work/new/drizzle/9999_smoke.sql"
compose_new build
compose_new up --detach
app_is_healthy
check "version after the update" new marker
check "stored user" "$username" psql 'select username from users'
check "table of the repaired migration" smoke_update psql "select to_regclass('public.smoke_update')"

step "A broken file or a failed step leaves everything as it was"
listed=$(restore 2>/dev/null) || fail "could not list the backups"
[[ $listed == *"$old_backup "*UTC* ]] || fail "the backup is not listed: $listed"
head -c 2000 "$work/backups/$old_backup" >"$work/backups/daymo-20200101T000000Z.dump"
refused "cannot be read completely" daymo-20200101T000000Z.dump
compose exec -T db pg_dump --username=daymo --format=custom template1 \
  >"$work/backups/daymo-20200102T000000Z.dump"
refused "not a backup of Daymo" daymo-20200102T000000Z.dump
refused "plain name of a backup" "../backups/$old_backup"
refused "Migration failed" "$unmigratable"
rm "$work/backups"/daymo-2020010[12]T000000Z.dump

step "A restore that fails after Daymo was stopped starts it again"
before=$(data) || fail "could not read the data"
# The safety backup refuses this setting at once. The running service keeps its own.
echo 'DAYMO_BACKUP_DAYS=0' >>"$env_file"
if output=$(restore "$old_backup" --yes 2>&1); then fail "restored without a safety backup"; fi
echo 'DAYMO_BACKUP_DAYS=' >>"$env_file"
[[ $output == *"==> Stop Daymo"*"could not be saved"* ]] || fail "unclear message: $output"
app_is_healthy
check "data after a failed safety backup" "$before" data
check "databases after a failed safety backup" daymo databases
lock_gone

step "A lock is taken over when its process is gone, and only then"
# It fails once it has the lock, as there is no such file.
missing=daymo-19990101T000000Z.dump
started_at=$(process_start $$) || fail "could not find the start of this script"
make_lock "$started_at"
if output=$(restore "$missing" --yes 2>&1); then fail "restored a missing file"; fi
[[ $output == *"Another restore"*"docker rm $project-restore-lock"* ]] || fail "unclear message: $output"
docker rm "$project-restore-lock" >/dev/null || fail "the live lock was removed"
# The same process ID, but another process: as after a restart of the machine.
make_lock "another start"
if output=$(restore "$missing" --yes 2>&1); then fail "restored a missing file"; fi
[[ $output == *"There is no file"* ]] || fail "the stale lock was not taken over: $output"
lock_gone

step "A backup of the previous version is restored and migrated"
psql "update tasks set title = 'changed'; delete from events; delete from focus_sessions;
  update users set focus_minutes = 10; delete from audit_log" >/dev/null
changed_data=$(data) || fail "could not read the data"
[ "$changed_data" != "$old_data" ] || fail "the data did not change"
# A backup at once would remove these.
# shellcheck disable=SC2086
invent $old_backups
before=$(backups) || fail "could not list the backups"
output=$(restore "$old_backup" --yes 2>&1) || fail "the restore failed: $output"
app_is_healthy
check "restored data" "$old_data" data
check "table of the migration" smoke_update psql "select to_regclass('public.smoke_update')"
check "databases after the restore" daymo databases
check "session of the backup" 307 session_status "$session"
check "token of the backup" 401 token_status "$agent_token"
result=$(login "$password") || fail "the login did not run"
expect "login after the restore" "${result%% *}" ok
after=$(backups) || fail "could not list the backups"
added=$(comm -13 <(sort <<<"$before") <(sort <<<"$after"))
[[ $added =~ ^daymo-[0-9]{8}T[0-9]{6}Z\.dump$ ]] || fail "expected one safety backup, got: $added"
[[ $output == *"scripts/restore.sh $added"* ]] || fail "the safety backup is not named"
check "backups removed by the restore" "" comm -23 <(sort <<<"$before") <(sort <<<"$after")
for name in $old_backups; do rm "$work/backups/$name"; done
# The safety backup holds the changed data.
compose exec -T db createdb --username=daymo smoke_safety
compose exec -T db pg_restore --username=daymo --dbname=smoke_safety --exit-on-error \
  <"$work/backups/$added" || fail "the safety backup cannot be restored"
check "data of the safety backup" "$changed_data" data smoke_safety
compose exec -T db dropdb --username=daymo smoke_safety

step "Without a safety backup the old database stays, until it is saved and removed"
before=$(backup_count) || fail "could not count the backups"
output=$(restore "$old_backup" --yes --without-backup 2>&1) || fail "the restore failed: $output"
app_is_healthy
check "backups without a safety backup" "$before" backup_count
check "databases" "daymo daymo_replaced" databases
check "mark of the old database" "" psql "select shobj_description(oid, 'pg_database')
  from pg_database where datname = 'daymo_replaced'"
if output=$(restore "$old_backup" --yes 2>&1); then fail "restored over an unsaved database"; fi
for hint in "daymo_replaced backup sh /scripts/backup.sh now --keep-all" "dropdb -U daymo daymo_replaced"; do
  [[ $output == *"$hint"* ]] || fail "the way out is not named: $output"
done
check "databases after the refusal" "daymo daymo_replaced" databases
lock_gone
compose exec -T -e DATABASE_URL=postgres://daymo@db:5432/daymo_replaced backup \
  sh /scripts/backup.sh now --keep-all >/dev/null 2>&1 || fail "the old database cannot be saved"
compose exec -T db dropdb --username=daymo daymo_replaced

step "A backup of a newer version is refused"
new_backup=$(backup now 2>/dev/null) || fail "a backup at once failed"
new_migrate=$(docker image inspect --format '{{.Id}}' "$project-migrate") || fail "no migrate image"
# The previous image again, without a build.
docker tag "$old_migrate" "$project-migrate"
refused "newer version of Daymo" "$new_backup"
docker tag "$new_migrate" "$project-migrate"

step "A restore on a new machine needs only the backup and a new password"
compose down --volumes
hide_backups
cp "$work/aside/$new_backup" "$work/backups/"
db_password="$(openssl rand -hex 24)@:/?#%&\$x"
printf "POSTGRES_PASSWORD='%s'\n" "$db_password" >>"$env_file"
output=$(restore "$new_backup" --yes 2>&1) || fail "the restore failed: $output"
app_is_healthy
check "restored data" "$old_data" data
check "databases after the restore" daymo databases
result=$(login "$password") || fail "the login did not run"
expect "login on the new machine" "${result%% *}" ok
restore_backups

step "The app stops on SIGTERM"
compose stop app
# 143 is SIGTERM. A process that ignores it is killed and exits with 137.
check "app exit code" 143 inspect app '{{.State.ExitCode}}'

step "A backup is made when the last one is old, and stops on SIGTERM"
hide_backups
# shellcheck disable=SC2086
invent $old_backups
# The dump has to wait for this lock, so that it can be stopped in the middle.
psql "begin; lock table users in access exclusive mode; select pg_sleep(600)" >/dev/null 2>&1 &
locking=$!
wait_for "the lock" 1 psql "select count(*) from pg_locks
  where relation = 'users'::regclass and mode = 'AccessExclusiveLock' and granted"
compose restart backup
wait_for "a dump on its way" 1 partial_backups
processes=$(compose exec -T backup ps -o args) || fail "could not list the processes"
[[ $processes == *pg_dump* ]] || fail "pg_dump is not running"
[[ $processes != *"$db_password"* ]] || {
  dump_logs=false
  fail "the list of processes holds the database password"
}
compose stop backup
# 143 is SIGTERM. A process that ignores it is killed and exits with 137.
check "backup exit code" 143 inspect backup '{{.State.ExitCode}}'
check "backups after an interrupted dump" "$old_backups" backups
psql "select pg_terminate_backend(pid) from pg_stat_activity
  where query like '%pg_sleep%' and pid <> pg_backend_pid()" >/dev/null
wait "$locking" || true
compose start backup
wait_for "a new backup" healthy backup_health
wait_for "the service sleeps" 1 backup_sleeps
check "backups with the new one" 3 backup_count
no_secrets_in_logs "$db_password" "$password"
restore_backups

step "A failing migration keeps the app from starting"
compose down
compose up --detach --wait db
# Without their records, the migrations run again and fail on the existing tables.
psql "delete from drizzle.__drizzle_migrations" >/dev/null
if compose up --detach; then fail "up succeeded although the migration cannot"; fi
check "migrate exit code" 1 inspect migrate '{{.State.ExitCode}}'
check "app state" created inspect app '{{.State.Status}}'
if port_in_use "$port"; then fail "something listens on the app port"; fi

step "A fresh start with the current images"
compose down --volumes
# The last images hold the smoke migration. With BuildKit, `--pull` leaves the
# local Node.js tag alone, so a plain build would use the older one again.
if "$stale"; then compose build --pull; else compose build; fi
# The new database needs a first user again.
printf 'DAYMO_INITIAL_PASSWORD=%s\n' "$password" >>"$env_file"
compose up --detach
app_is_healthy
if "$stale"; then
  check "PostgreSQL of the fresh start" "$db_after" psql 'show server_version'
  check "Node.js of the fresh start" "$node_after" node_version
fi
result=$(login "$password") || fail "the login did not run"
expect "login after the fresh start" "${result%% *}" ok

echo "All Compose checks passed."
