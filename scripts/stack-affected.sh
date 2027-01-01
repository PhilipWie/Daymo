#!/usr/bin/env bash
# For CI: says whether a change can affect the Compose stack, and so needs
# scripts/test-compose.sh.
#
#   scripts/stack-affected.sh <target branch> <commit before the change>
#
# Prints `affected=false` only for a change to develop that consists of the files
# below, and `affected=true` for all else, also if it cannot find out. Names the
# files that decided it on standard error.
set -uo pipefail

# The user interface, translations, tests, documentation and the linter. Pages
# run on the server too, but only read through the services. The linter keeps them
# from writing to the log, which the check of the stack looks at.
harmless='^(src/(features|components|messages)/|src/app/.*\.(tsx|css)$|tests/|docs/|design/|[^/]+\.md$|eslint\.config\.mjs$)'
# Of these, what answers requests or loads data on the server.
server='^src/.*/(route|snapshot|actions)\.tsx?$'

affected=true
# Without renames, a moved file counts with both of its names.
if [ "${1:-}" = develop ] && before=$(git rev-parse --verify --quiet "${2:-}^{commit}") &&
  files=$(git diff --name-only --no-renames "$before" HEAD --) && [ -n "$files" ]; then
  # 1 means that nothing was found, and more that grep failed.
  grep --invert-match --extended-regexp "$harmless" <<<"$files" >&2
  others=$?
  grep --extended-regexp "$server" <<<"$files" >&2
  on_server=$?
  if [ "$others" = 1 ] && [ "$on_server" = 1 ]; then affected=false; fi
fi
echo "affected=$affected"
