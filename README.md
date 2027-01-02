# Daymo

A self-hosted productivity app for one person. It connects tasks, a calendar and a focus timer, and offers the same features to an AI agent through MCP.

**Status:** early development. Tasks, the calendar, the focus timer and the Today view can be used, and an AI agent can connect through MCP. The database is backed up daily, on the same machine only, so keep a [copy of the backups](docs/deployment.md#copying-backups-to-another-machine) elsewhere.

![Open tasks on the desktop in light mode, grouped into today and upcoming, with the quick add field at the top and projects and tags in the sidebar](docs/screenshots/tasks-light.png)

<details>
<summary>More images: dark mode, history and phone</summary>

![The same tasks in dark mode](docs/screenshots/tasks-dark.png)

![The history on the desktop: changes with their time, who made it, and a button to undo each](docs/screenshots/history-light.png)

<img src="docs/screenshots/tasks-phone.png" width="300" alt="The tasks on a phone, with a header, a floating button to add a task and a tab bar at the bottom">

</details>

## What works

- Tasks with projects, tags, subtasks and repetition
- Quick add in German and English, such as "Zahnarzt morgen 14 Uhr"
- Search with filters and sorting
- A Today view as the start page, with the day, what is due or planned, and the focus timer
- A calendar for tasks with a day, a time and a length, also over several days and repeating
- A focus timer that shows the same state on every device
- An MCP endpoint for AI agents, see [Connecting an AI agent](docs/mcp.md)
- An optional chat on Today with your own OpenRouter key, see [what it sends](docs/deployment.md#the-built-in-chat)
- Trash, history and undo
- Login, light and dark mode, German and English, installable as an app

Daymo runs with Docker Compose and is meant to be reachable only inside a private Tailscale network.

## Deployment

[docs/deployment.md](docs/deployment.md) leads step by step from an empty Linux server to a running Daymo: Tailscale, the login, backups, restoring, updating and going back, and common problems.

Daymo needs Docker Engine 28.0 or later and Docker Compose 2.24 or later. To start it:

```bash
cp .env.example .env
# Set POSTGRES_PASSWORD in .env, for example to the output of `openssl rand -hex 32`,
# and DAYMO_INITIAL_PASSWORD to the password for your login (12 to 128 characters).
mkdir -m 700 backups
docker compose up -d
```

The app is then on `127.0.0.1:3000`, reachable only from the same machine. Afterwards, [remove the password from `.env`](docs/deployment.md#5-https-and-the-first-login).

With [published images](docs/deployment.md#published-images), `scripts/update.sh` updates in one command. Else, to update, [make a backup](docs/deployment.md#updating), get the new code and run:

```bash
docker compose pull db
docker compose build --pull
docker compose up -d
```

### Backups

The database is backed up daily into `./backups`; at once with `docker compose exec backup sh /scripts/backup.sh now`. See [Backups](docs/deployment.md#backups).

### Restoring

`scripts/restore.sh` lists the backups and restores one of them. Read [Restoring](docs/deployment.md#restoring) first.

### Trash

Deleted tasks and projects stay in the trash, reachable from the settings, until you delete them for good. Nothing is deleted automatically. Deleting for good removes the text from Daymo, also from its history, but PostgreSQL keeps old row versions on disk until it cleans them up, and backups keep them longer.

### History and undo

The history, also reached from the settings, lists every change of the last 6 months with its time, who made it and the old and new values. Older values are removed from the history once a day, though backups keep them longer. Each listed change can be undone as a whole, and an undo can be redone; some actions also offer "Undo" in their notification. Undoing never overwrites a later change: it shows the conflict and leaves everything as it is. Undoing a creation moves the item to the trash, and nothing that was deleted for good can be brought back. The page shows at most the newest 3,000 changes.

### Repeating tasks

A task with a due date can repeat daily, weekly, monthly, yearly or on a rule of your own, with or without an end. Completing it creates the next occurrence: the first date of the rule after its due date and not before today in your time zone. Months without the chosen day are skipped, and 29 February only comes in leap years.

### Install as an app

Open Daymo over HTTPS and choose "Install" in desktop Chrome or Android Chrome, or "Add to Home Screen" in the share menu of Safari on iOS. Without a connection, Daymo only shows a page that says so: nothing about your data is stored on the device for offline use.

## Development

[docs/architecture.md](docs/architecture.md) shows how Daymo is built. The rules, workflow and milestones are in [CLAUDE.md](CLAUDE.md), and the requirements, data model and MCP tools in [docs/spec.md](docs/spec.md). `develop` contains finished issues, and `main` contains accepted milestones and urgent fixes.

### Setup

You need Node.js 24 (24.19 or later) and Docker with Compose. Corepack, which ships with Node.js 24, provides the pinned pnpm version.

```bash
corepack enable
pnpm install
cp .env.example .env
# For development only: set DAYMO_INITIAL_PASSWORD=daymo-dev-password in .env.
docker compose --env-file .env -f docker/compose.dev.yaml up -d --wait
pnpm db:migrate
pnpm dev
```

The app is then at <http://127.0.0.1:3000>. It does not start without a valid `DATABASE_URL`. `pnpm db:migrate` also creates the user, `daymo` with the password above. In development the session cookie is not `Secure`, so plain HTTP works.

`docker/compose.dev.yaml` only runs PostgreSQL for development and tests, on `127.0.0.1:5433`. If that port is taken, change `DEV_DB_PORT` and both database URLs in `.env`.

`bash scripts/test-compose.sh` builds and checks the deployment stack as a separate throwaway project. Afterwards it removes its containers, volumes, networks and images, but keeps the base images and the BuildKit cache.

`pnpm test` includes integration tests. They need the database to be running, and they create and drop their own temporary databases on the server in `TEST_DATABASE_URL`.

After changing `src/server/db/schema.ts`, run `pnpm db:generate` and commit the new files in `drizzle/`.

Before the first end-to-end run, install the browser with `pnpm exec playwright install chromium`. `pnpm test:e2e` builds the app, creates a temporary database on the server in `TEST_DATABASE_URL` and serves the app on port 3100; set `E2E_PORT` to use another port. The scripts turn Next.js telemetry off.

The icons come from `public/icons/icon.svg`. After changing it, run `node scripts/generate-icons.mjs`.

To report a vulnerability, see [SECURITY.md](.github/SECURITY.md).

## License

[MIT](LICENSE)
