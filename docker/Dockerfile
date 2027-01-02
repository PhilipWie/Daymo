# Targets: `app` (the web server) and `migrate` (applies migrations once).
# Build from the repository root, see `compose.yaml`. Never pass secrets as
# build arguments.

FROM node:24-alpine AS base
# On every stage, so that `docker image prune` can be limited to Daymo, see
# docs/deployment.md.
LABEL org.opencontainers.image.title=daymo
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# All dependencies, with the pnpm version from `packageManager` in package.json.
FROM base AS deps
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# `public/` is optional in Next.js, but the copy below needs the directory.
RUN DAYMO_STANDALONE=1 pnpm build && mkdir -p public

# Only the packages that the migration script imports, and their dependencies.
FROM deps AS migrate-modules
COPY docker/collect-modules.mjs docker/
RUN node docker/collect-modules.mjs /migrate/node_modules drizzle-orm pg zod rrule-temporal

FROM base AS migrate
ENV NODE_ENV=production
COPY --from=migrate-modules /migrate/node_modules ./node_modules
COPY package.json ./
COPY scripts/migrate.ts scripts/
COPY src/lib/credentials.ts src/lib/due-date.ts src/lib/series.ts src/lib/time-zone.ts src/lib/
COPY src/lib/recurrence/dates.ts src/lib/recurrence/expand.ts src/lib/recurrence/rule.ts src/lib/recurrence/
COPY src/server/env.ts src/server/
COPY src/server/auth/password.ts src/server/auth/
COPY src/server/db/migrate.ts src/server/db/convert.ts src/server/db/
COPY src/server/services/initial-user.ts src/server/services/
COPY drizzle ./drizzle
USER node
CMD ["node", "scripts/migrate.ts"]

# Last, so that a build without `--target` produces the app.
FROM base AS app
# Listen on all interfaces of the container. Compose publishes only on loopback.
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
# Owned by root, so the server cannot change its own files.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
