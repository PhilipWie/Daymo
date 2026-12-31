# Architecture

A short overview of how Daymo is built. The rules for changing it are in [CLAUDE.md](../CLAUDE.md), and the requirements in [spec.md](spec.md).

## Overview

Daymo is one web application with one database. Both run with Docker Compose on one machine.

```mermaid
flowchart LR
  browser["Browser or installed app"] --> serve["tailscale serve<br>HTTPS, private network"]
  agent["AI agent<br>(planned)"] -.-> serve
  serve --> app["app<br>Next.js"]
  app --> db[("db<br>PostgreSQL")]
  migrate["migrate<br>runs once per start"] --> db
  backup["backup<br>(planned)"] -.-> db
```

| Service | Task |
|---|---|
| `db` | Stores all data in a Docker volume. Has no published port. |
| `migrate` | Updates the tables and creates the user on the first start, then exits. |
| `app` | Serves the UI and contains all logic. Starts after `migrate` succeeded, and listens on `127.0.0.1` only. |

## Layers

```mermaid
flowchart TD
  ui["UI<br>src/features, src/components"] --> adapters["Pages, API routes, server actions<br>src/app"]
  mcp["MCP tools<br>(planned)"] -.-> services
  adapters --> services["Services<br>src/server/services"]
  services --> database[("PostgreSQL<br>through Drizzle, src/server/db")]
```

- **UI:** shows data and sends changes. Many changes show at once and are taken back if the server refuses them.
- **Adapters:** check the session and the shape of the input, call a service and format the answer. They contain no business logic and never query the database.
- **Services:** contain all business logic. They are told who acts (`ui`, `mcp` or `system`), so the UI and later the AI agent follow the same rules.
- **`src/lib`:** schemas and helpers shared by browser and server, such as input validation, quick add and recurrence rules.

## Example: completing a task

1. The browser shows the task as completed and sends the change to `/api/tasks`.
2. The route checks the session and the input, and calls the service.
3. The service checks the version of the task. If it was changed elsewhere in the meantime, it reports a conflict instead of overwriting it.
4. In one transaction, it completes the task and its subtasks, creates the next occurrence of a repeating task, and writes the audit log.
5. The answer contains the current lists, which replace what the browser assumed.

## Where things are

| Area | UI | Services |
|---|---|---|
| Tasks, projects, tags | `src/features/tasks` | `tasks.ts`, `projects.ts`, `tags.ts` |
| Repeating tasks | `src/features/tasks` | `occurrences.ts`, rules in `src/lib/recurrence` |
| Quick add | `src/features/quick-add` | none of its own, parser in `src/lib/quick-add` |
| Search | `src/features/search` | `task-search.ts` |
| Trash | `src/features/trash` | `trash.ts` |
| History and undo | `src/features/history` | `history.ts`, `undo.ts` |
| Login and settings | `src/app/login`, `src/app/(app)/settings` | `auth.ts`, `user-settings.ts` |

Calendar, focus timer, Today view and MCP follow in later milestones.

## Decisions that shape the code

- **One place for writes:** only `services/change.ts` writes tasks, projects, tags and the audit log. It records the state before and after each change, which the history and undo are built on. A lint rule and tests enforce this.
- **Versions instead of locks:** items carry a version, so that two devices cannot silently overwrite each other.
- **Trash first:** deleting tasks and projects only marks them. Only the user can delete them for good.
- **Dates and times:** due dates are plain dates, points in time carry a time zone.

## Security

- **Network:** the app is meant to be reachable only inside a private Tailscale network, and the database only from the other containers.
- **Login:** every page, action and route checks the session on the server. A test fails if a new one does not.
- **Secrets:** passwords are hashed with Argon2id, and session tokens are stored only as hashes.
- **Browser:** all responses of the app carry security headers, including a strict content security policy. The few redirects that Next.js sends itself are the exception.
- **Containers:** `app` and `migrate` run without root rights and with a read-only file system.
