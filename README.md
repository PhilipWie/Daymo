# Daymo

A self-hosted productivity app for one person. It connects tasks, a calendar and a focus timer, and offers the same features to an AI agent through MCP.

**Status:** early development. Tasks, the calendar, the focus timer and the Today view can be used, and an AI agent can connect through MCP. The database is backed up daily, on the same machine only, so keep a copy of the [backups](#backups) elsewhere.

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
- A calendar in which tasks can be planned as time blocks
- A focus timer that shows the same state on every device
- An MCP endpoint for AI agents, see [Connecting an AI agent](docs/mcp.md)
- Trash, history and undo
- Login, light and dark mode, German and English, installable as an app

Daymo runs with Docker Compose and is meant to be reachable only inside a private Tailscale network.

## Deployment

A full guide with updates, backups and Tailscale follows in milestone 6.

Daymo needs Docker Engine 28.0 or later and Docker Compose 2.24 or later. Engine 28 keeps the database closed to the host and loopback ports closed to the local network. Engines before 27 ignore the database isolation without any message.

To start it:

```bash
cp .env.example .env
# Set POSTGRES_PASSWORD in .env, for example to the output of `openssl rand -hex 32`,
# and DAYMO_INITIAL_PASSWORD to the password for your login (12 to 128 characters).
mkdir -m 700 backups
docker compose up -d
```

This builds the images, which downloads packages and two fonts, applies the migrations and starts the app on `127.0.0.1:3000`, reachable only from the same machine. Set `DAYMO_PORT` in `.env` to use another port. The database publishes no port.

To update, get the new code and then run these three commands:

```bash
docker compose pull db
docker compose build --pull
docker compose up -d
```

The image tags only name the major versions of PostgreSQL and Node.js, so without the first two commands Docker keeps using its local copies, with old patches. Run all of them from time to time, even if the code has not changed. PostgreSQL restarts when its image changed. This never changes its major version.

Do not combine them into `up -d --build`: Compose 2.37.1 to 2.38.2 then keep the old version running without any message. The running app is removed before the migrations run, so if one fails, Daymo stays down, with its data unchanged, until you fix the cause or check out the previous version and run these commands again.

Make a [backup](#backups) before an update, with `docker compose exec backup sh /scripts/backup.sh now`. If the running version has no `backup` service yet, use `(umask 077; mkdir -p backups; docker compose exec -T db pg_dump -U daymo -Fc daymo > backups/daymo-$(date -u +%Y%m%dT%H%M%SZ).dump)`, with your backup directory in place of `backups`. Migrations are not reversed, and an older version cannot read everything that a newer one has written, such as the history of focus sessions. So once a new version has been used, go back only together with the backup from before the update.

Once the new version works, this frees the disk space of the old one:

```bash
docker image prune --force --filter label=org.opencontainers.image.title=daymo
```

It removes the untagged images of Daymo that no container uses, the previous version among them, so going back then needs a new build. Other projects are left alone. Replaced PostgreSQL and Node.js images stay, as do images built before Daymo labelled them; `docker image prune` without the filter removes these, together with the untagged images of all other projects. With the classic builder, which Docker uses without the Buildx plugin, the command above also removes the build stages, so the next build starts from the base image again. With BuildKit, the build stages are not images but build cache: `docker buildx du` shows it. `docker builder prune` clears it, but for every project on the machine. With Colima, `colima ssh -- sudo fstrim -v /var/lib/docker` gives freed space back to macOS.

### Login

On the first start, the migration step creates the only user from `DAYMO_USERNAME` and `DAYMO_INITIAL_PASSWORD`. Without them it fails and the app does not start. Afterwards, remove the password from `.env` and run `docker compose up -d` again. Until then, the stopped `migrate` container still holds the value, visible with `docker inspect`. Both variables are ignored once the user exists. Change the password in the settings. There is no way to reset a forgotten password yet.

The session cookie is `Secure`. Use Daymo over HTTPS, which `tailscale serve` provides. On `http://127.0.0.1`, Safari may not accept the cookie, so the login seems to do nothing.

After 5 failed attempts within 15 minutes, further attempts are rejected until the time shown. The limit counts for everybody who can reach the app.

Rejected logins, password changes and token creations (which ask for the password) show up in `docker compose logs app`, with the time and `invalid` or `limited`, and nothing about who tried. Blocked attempts and unusable input, such as a missing field, add at most one line each in 15 minutes. The app sends its own security headers, including a content security policy, so a proxy in front of it does not need to add any.

The data lives in the volume `daymo_db-data`. `docker compose down` keeps it, `docker compose down -v` deletes it.

### Backups

The `backup` service writes a copy of the database to `./backups` when it starts, unless the last one is less than a day old, and then every day. `DAYMO_BACKUP_DIR` in `.env` names another directory. The files are called `daymo-YYYYMMDDTHHMMSSZ.dump`, with the time in UTC, and are removed after 14 days, or as many as `DAYMO_BACKUP_DAYS` says, but the newest three always stay. For a backup at once:

```bash
docker compose exec backup sh /scripts/backup.sh now
```

Only the owner of the directory can read the files. Create it yourself with `mkdir -m 700 backups` before the service first starts, also on an existing installation: if Docker creates it, it and the backups belong to root. Keep the files private, as they hold everything, including the hashes of your password and tokens. A copy on the same machine does not protect against losing it, so copy them to another one too.

`docker compose ps` shows the service as unhealthy when the last backup is older than 26 hours, and `docker compose logs backup` says why. Nothing else reports it.

Before you go back to a version of Daymo without this service, remove its container with `docker compose rm --stop --force backup`. The backups stay.

### Restoring

```bash
scripts/restore.sh                                      # list the backups
scripts/restore.sh daymo-20270101T030000Z.dump          # restore one of them
```

Run it on the machine of Daymo, in its directory, with the name of a file in the backup directory. It needs Bash. It checks the file, says what will happen and waits for `yes`; `--yes` skips the question. It restores into a new database while Daymo keeps running, then stops Daymo, saves the present state as a backup and puts the new database in its place. If a step before that fails, your data stays as it was. A backup of an older version is migrated. For one of a newer version, update Daymo first.

Restore only files that you trust: a crafted one can run commands in the database container. The database needs room for a second copy of itself meanwhile. Do not start Daymo by hand until the script has ended. After a hard interruption, such as a restart of the machine or `kill -9`, run `docker compose up -d`, look at your data, and run the restore again if it was not done.

Afterwards:

- Everything is as it was at the time of the backup. A focus session that was running then is running again.
- All devices are signed out, and all tokens of agents are revoked, so that no access returns that you had taken away. Create new [tokens](docs/mcp.md) for your agents.
- The password is the one of that time.
- The script names the backup of the state from before. Restoring that one takes you back.

If the present database is too broken to be saved, the script stops and names `--without-backup`. The old database is then kept as `daymo_replaced`, and the script tells you how to remove it. A later restore does not start while such a database may hold the only copy of its data.

On a new machine, get the code, create `.env` with a new `POSTGRES_PASSWORD` (no `DAYMO_INITIAL_PASSWORD` is needed), create the backup directory with `mkdir -m 700 backups`, put your backup file into it and run `scripts/restore.sh` with its name. It builds the images and starts Daymo.

### Trash

Deleted tasks and projects stay in the trash, reachable from the settings, until you delete them for good. Nothing is deleted automatically. Deleting for good removes the text from Daymo, also from its history, but PostgreSQL keeps old row versions on disk until it cleans them up, and backups keep them longer.

### History and undo

The history, also reached from the settings, lists every change with its time, who made it and the old and new values. Each change can be undone as a whole, and an undo can be redone; some actions also offer "Undo" in their notification. Undoing never overwrites a later change: it shows the conflict and leaves everything as it is. Undoing a creation moves the item to the trash, and nothing that was deleted for good can be brought back. The page shows at most the newest 3,000 changes.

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
