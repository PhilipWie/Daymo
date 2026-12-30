# Daymo

A self-hosted productivity app for one person. It connects tasks, a calendar and a focus timer, and offers the same features to an AI agent through MCP.

**Status:** early development. There is no usable version yet.

![The Today view in light mode](docs/screenshots/today-light-desktop.png)

## Planned for version 1

- Tasks with projects, tags, recurrence and quick add in German and English
- A calendar in which tasks can be planned as time blocks
- A focus timer that shows the same state on every device
- A Today view that brings all of this together
- An MCP endpoint for AI agents
- Trash, audit log and undo

Daymo runs with Docker Compose and is meant to be reachable only inside a private Tailscale network.

## Development

Requirements, architecture, workflow and milestones are described in [CLAUDE.md](CLAUDE.md). `develop` contains finished issues, and `main` contains accepted milestones and urgent fixes.

### Setup

You need Node.js 24 (see `.nvmrc`) and Docker with Compose. Corepack, which ships with Node.js 24, provides the pinned pnpm version.

```bash
corepack enable
pnpm install
cp .env.example .env
docker compose -f compose.dev.yaml up -d --wait
pnpm db:migrate
pnpm dev
```

The app is then at <http://127.0.0.1:3000>. It does not start without a valid `DATABASE_URL`.

`compose.dev.yaml` only runs PostgreSQL for development and tests, on `127.0.0.1:5433`. If that port is taken, change `DEV_DB_PORT` and both database URLs in `.env`.

`pnpm test` includes integration tests. They need the database to be running, and they create and drop their own temporary databases on the server in `TEST_DATABASE_URL`.

After changing `src/server/db/schema.ts`, run `pnpm db:generate` and commit the new files in `drizzle/`.

Before the first end-to-end run, install the browser with `pnpm exec playwright install chromium`. `pnpm test:e2e` builds the app and serves it on port 3100; set `E2E_PORT` to use another port. The scripts turn Next.js telemetry off.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
