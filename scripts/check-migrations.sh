#!/usr/bin/env bash
# Fails when `src/server/db/schema.ts` and the committed migrations differ.
# It compares against drizzle-kit's snapshots. An integration test compares the SQL.
set -euo pipefail

fail() {
  echo "$1 Run \`pnpm db:generate\` and commit the result." >&2
  exit 1
}

output=$(pnpm db:generate 2>&1) || { echo "$output"; fail "drizzle-kit failed."; }
echo "$output"

# drizzle-kit exits with 0 even when it cannot ask whether a column was renamed,
# and then writes nothing. So require its confirmation, not only an unchanged tree.
grep -q "No schema changes" <<<"$output" || fail "drizzle-kit did not confirm that the schema is migrated."

changes=$(git status --porcelain --untracked-files=all -- drizzle)
[ -z "$changes" ] || { echo "$changes"; fail "The migrations are not committed."; }
