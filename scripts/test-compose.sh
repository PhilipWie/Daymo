#!/usr/bin/env bash
# Builds and starts the Compose stack as its own throwaway project and checks it.
# It never reads `.env` and never touches the project `daymo`.
# Needs Docker with Compose, curl and openssl. Set DAYMO_TEST_PORT to choose the port.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if docker compose version >/dev/null 2>&1; then
  compose_command=(docker compose)
else
  compose_command=(docker-compose)
fi

# Variables from the shell take precedence over an env file, so drop them.
unset POSTGRES_PASSWORD DAYMO_PORT DATABASE_URL
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_PROFILES COMPOSE_ENV_FILES

project="daymo-test-$(openssl rand -hex 4)"
env_file=$(mktemp)

compose() {
  "${compose_command[@]}" --project-name "$project" --file compose.yaml --env-file "$env_file" "$@"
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

cleanup() {
  status=$?
  trap - EXIT INT TERM
  if [ "$status" -ne 0 ]; then
    echo "--- logs ---" >&2
    compose logs --no-color --tail 50 >&2 || true
  fi
  # Only this project: its containers, networks, volumes and the images it built.
  compose down --volumes --remove-orphans --rmi local >/dev/null 2>&1 ||
    echo "Cleanup failed. Remove the Compose project $project by hand." >&2
  rm -f "$env_file"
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

container() { compose ps --all --quiet "$1"; }
inspect() { docker inspect --format "$2" "$(container "$1")"; }
bindings() {
  inspect "$1" '{{range .NetworkSettings.Ports}}{{range .}}{{.HostIp}}:{{.HostPort}} {{end}}{{end}}'
}
health() { curl --silent --max-time 10 --write-out ' %{http_code}' "http://127.0.0.1:$port/api/health" || true; }
psql() { compose exec -T db psql --username=daymo --dbname=daymo --set=ON_ERROR_STOP=1 --tuples-only --no-align --command="$1"; }

# wait_for <description> <expected> <command...>
wait_for() {
  local description=$1 expected=$2 actual=""
  shift 2
  for _ in $(seq 1 90); do
    actual=$("$@")
    [ "$actual" = "$expected" ] && return 0
    sleep 1
  done
  fail "$description: expected '$expected', still '$actual'"
}

app_is_healthy() {
  wait_for "app health" healthy inspect app '{{.State.Health.Status}}'
  expect "health response" "$(health)" '{"status":"ok"} 200'
}

step "Compose refuses to start without POSTGRES_PASSWORD"
printf 'POSTGRES_PASSWORD=\n' >"$env_file"
if output=$(compose config --quiet 2>&1); then fail "an empty password was accepted"; fi
case $output in
  *"Set POSTGRES_PASSWORD"*) ;;
  *) fail "unclear message: $output" ;;
esac

# Characters that would break a database URL, and a development DATABASE_URL that
# must not reach the containers.
{
  printf "POSTGRES_PASSWORD='%s@:/?#%%&\$x'\n" "$(openssl rand -hex 24)"
  printf 'DAYMO_PORT=%s\n' "$port"
  printf 'DATABASE_URL=postgres://leak:leak@leak.invalid:5432/leak\n'
} >"$env_file"

step "Start from nothing ($project, port $port)"
compose up --detach
app_is_healthy
expect "migrate exit code" "$(inspect migrate '{{.State.ExitCode}}')" 0

step "Only the app is published, and only on 127.0.0.1"
expect "app port bindings" "$(bindings app)" "127.0.0.1:$port "
expect "db port bindings" "$(bindings db)" ""

step "App and migrate do not run as root"
expect "app server user" "$(compose exec -T app stat -c %u /proc/1)" 1000
expect "migrate user" "$(compose run --rm --no-deps -T migrate id -u)" 1000

step "The development DATABASE_URL does not reach the app"
expect "app DATABASE_URL" "$(compose exec -T app printenv DATABASE_URL)" "postgres://daymo@db:5432/daymo"

step "Data survives down, a rebuild and up"
psql "insert into users (username, password_hash) values ('smoke-test', 'not-a-hash')" >/dev/null
compose down
compose up --detach --build
app_is_healthy
expect "stored user" "$(psql 'select username from users')" smoke-test

step "Health reports a stopped database and recovers"
compose stop db
wait_for "health without database" '{"status":"error"} 503' health
compose start db
wait_for "health after restart" '{"status":"ok"} 200' health

step "The app stops on SIGTERM"
compose stop app
# 143 is SIGTERM. A process that ignores it is killed and exits with 137.
expect "app exit code" "$(inspect app '{{.State.ExitCode}}')" 143

step "A failing migration keeps the app from starting"
compose down
compose up --detach --wait db
# Without their records, the migrations run again and fail on the existing tables.
psql "delete from drizzle.__drizzle_migrations" >/dev/null
if compose up --detach; then fail "up succeeded although the migration cannot"; fi
[ "$(inspect migrate '{{.State.ExitCode}}')" != 0 ] || fail "the migration did not fail"
expect "app state" "$(inspect app '{{.State.Status}}')" created
if port_in_use "$port"; then fail "something listens on the app port"; fi

echo "All Compose checks passed."
