#!/usr/bin/env bash
# For CI: says whether a change can affect the Compose stack, and so needs
# scripts/test-compose.sh.
#
#   scripts/stack-affected.sh <target branch> <commit before the change>
#
# Prints `affected=false` only for a change to develop that consists of the files
# below, and `affected=true` for all else, also if it cannot find out.
set -uo pipefail

# The user interface, translations, tests, documentation and the linter. What
# the server, the images or the scripts are made of does not belong here.
harmless='^(src/(features|components|messages)/|src/app/.*\.(tsx|css)$|tests/|docs/|design/|[^/]+\.md$|eslint\.config\.mjs$)'

affected=true
# Without renames, a moved file counts with both of its names.
if [ "${1:-}" = develop ] && before=$(git rev-parse --verify --quiet "${2:-}^{commit}") &&
  files=$(git diff --name-only --no-renames "$before" HEAD --) && [ -n "$files" ]; then
  others=$(grep --invert-match --extended-regexp "$harmless" <<<"$files")
  # 1 means that nothing else was found, and more that grep failed.
  if [ $? = 1 ]; then affected=false; fi
  [ -z "$others" ] || printf 'Can affect the stack: %s\n' "$others" >&2
fi
echo "affected=$affected"
