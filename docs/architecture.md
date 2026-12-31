# Architecture

A short overview of how Daymo is built. The rules for changing it are in [CLAUDE.md](../CLAUDE.md), and the requirements in [spec.md](spec.md).

## Overview

Daymo is one web application with one database. Both run with Docker Compose on one machine.

```mermaid
flowchart LR
  browser["Browser or installed app"] --> serve["tailscale serve<br>HTTPS, private network"]
  agent["AI agent"] --> serve
  serve --> app["app<br>Next.js"]
  app --> db[("db<br>PostgreSQL")]
  migrate["migrate<br>runs once per start"] --> db
  backup["backup<br>runs daily"] --> db
```

| Service | Task |
|---|---|
| `db` | Stores all data in a Docker volume. Has no published port. |
| `migrate` | Updates the tables and creates the user on the first start, then exits. |
| `app` | Serves the UI and contains all logic. Starts after `migrate` succeeded, and is published on `127.0.0.1` only. |
| `backup` | Writes a checked dump of the database to a directory of the host every day, see [Backups](deployment.md#backups). |

## Layers

```mermaid
flowchart TD
  ui["UI<br>src/features, src/components"] --> adapters["Pages, API routes, server actions<br>mostly src/app"]
  mcp["MCP tools<br>src/server/mcp"] --> services
  adapters --> services["Services<br>src/server/services"]
  services --> database[("PostgreSQL<br>through Drizzle, src/server/db")]
```

- **UI:** shows data and sends changes. Many changes show at once and are taken back if the server refuses them.
- **Adapters:** check the session and the shape of the input, call a service and format the answer. They contain no business logic and never query the database.
- **Services:** contain all business logic. They are told who acts (`ui`, `mcp` or `system`) and for which user, so the UI and an AI agent follow the same rules.
- **`src/lib`:** schemas and helpers shared by browser and server, such as input validation, quick add and recurrence rules.

A lint rule keeps imports pointing one way: `src/components`, `src/lib` and `src/server` import no feature, and a feature uses of another one only what that one offers, listed in `eslint.config.mjs`. Tasks, quick add and search are one area and import each other freely; `src/app` may import everything.

## Example: completing a task

1. The browser shows the task as completed and sends the change to `/api/tasks`.
2. The route checks the session and the input, and calls the service.
3. In one transaction, the service checks the version of the task, completes it with its subtasks, creates the next occurrence of a repeating task, and writes the audit log.
4. If the task was changed elsewhere in the meantime, the service reports a conflict. The browser then completes the current version. After an edit, it asks the user instead.
5. The answer contains the current lists, which replace what the browser assumed.

## Where things are

| Area | UI | Services |
|---|---|---|
| Tasks, projects, tags | `src/features/tasks` | `tasks.ts`, `projects.ts`, `tags.ts` |
| Repeating tasks | `src/features/tasks` | `occurrences.ts`, rules in `src/lib/recurrence` |
| Quick add | `src/features/quick-add` | none of its own, parser in `src/lib/quick-add` |
| Search | `src/features/search` | `task-search.ts` |
| Calendar | `src/features/calendar` | `events.ts` with `series.ts` for repeating events, due tasks in `tasks.ts`, time blocks in `time-blocks.ts` |
| Trash | `src/features/trash` | `trash.ts` |
| History and undo | `src/features/history` | `history.ts`, `undo.ts` |
| Messages, undo and sending changes | `src/components/changes`, shared by the features | none of its own |
| Login and settings | `src/app/login`, `src/app/(app)/settings` | `auth.ts`, `user-settings.ts`, `api-tokens.ts` |
| MCP | none, the endpoint is `src/app/mcp` | tools and what comes before them in `src/server/mcp` |

The calendar in the browser gets the occurrences of a range with their date, and what belongs to each series once. It does not expand rules itself: a change of one occurrence is shown at once, a change of a whole series is marked as pending until the server has answered with the new range.

Focus sessions live on the server (`focus.ts`, the calculation in `src/lib/focus.ts`, the route `/api/focus`); their pages follow. No job runs in the background: every read or write first completes a running session whose time is up, at its planned end by the database clock.

`/mcp` speaks MCP over Streamable HTTP with the official SDK and keeps no sessions: each request brings its token and gets a server of its own, also with protocol revisions before 2026-07-28. A tool is declared with `defineTool`, with the scope that it needs, in the file of its area, and listed in `src/server/mcp/tools.ts`. A token that may only read does not get the writing tools at all. Tools call services, as the other adapters do. `limit.ts` keeps in memory how many requests of a user are worked on, waiting and counted per minute, and the token is checked again directly before a call runs.

Planning a task is a feature of its own, `src/features/planning`: the form of a time block and its changes on their way, for the task dialog, the task rows and the calendar. It is mounted around the tasks and the calendar and knows neither. They join it, as they join undoing: each says what its answer should bring, and takes its part. The calendar shows a block as a timed event of its own kind, so that it has one layout for both. A new task from the calendar is created together with its block by one service call, `createTaskWithBlock`, in one change, so that one undo takes back both; the task lists show it from the pending block change.

The hours of day and week have fixed sizes, set by `data-zoom` on the grid, because the policy allows no inline style. Each device keeps its size in a cookie, which `/api/calendar/zoom` writes, so that the server renders it at once; the shortest piece that is drawn depends on the size.

Dragging in the calendar is a second way to the same changes as the forms, never the only one. `src/lib/pointer-drag.ts` follows the pointer for the order of the tasks and for the calendar: a mouse or pen drags from a few pixels on, a finger in the calendar after a long press, so that it can still scroll. `features/calendar/drag-math.ts` calculates where something lands, without the DOM. What is sent are local dates and times, as from the forms, and it goes through the queues of the forms. An occurrence of a series first asks for one or all; the form of the series opens first if the drag alone does not say what the series should become: on another day, where the rule may have to change, or from an occurrence with its own times. Safari on iOS only lets a touch gesture be kept from scrolling if a `touchmove` listener that is not passive was there before the touch began, so the calendar page has an empty one.

## Decisions that shape the code

- **One place for writes:** only `services/change.ts` writes tasks, projects, tags, events, time blocks and the audit log. It records the state before and after each change, which the history and undo are built on. Of the changed dates of a repeating event, a change stores only those that it touched, so an audit row alone is not the full state of the event. A lint rule and tests enforce this.
- **One description per kind of item:** `services/kinds` says for tasks, projects, tags, events and time blocks how to read, name, restore and delete them. A time block has no name and no trash: it is named after its task and deleted for good with it. The history, undo and the trash work from these descriptions, so a new kind is described there and not added to each of them. Only for the trash is there more to do: counting, restoring and the route of the trash are added separately, and the compiler asks for the count.
- **One change at a time:** changes run one after the other. Edits carry the version they are based on, so that they do not silently overwrite an edit from another device.
- **Trash first:** deleting tasks and projects only marks them. Only the user can delete them for good.
- **Dates and times:** due dates are plain dates, points in time are exact instants, shown in the time zone of the user.

## Security

- **Network:** the app is meant to be reachable only inside a private Tailscale network, and the database only from the other containers.
- **Login:** everything checks the session on the server, except a short public list: the login, the health check, the offline page and the files for installing the app. A test fails if something new neither checks it nor is on the list.
- **Agents:** `/mcp` is on that list, as agents have no session. It accepts an API token only, and checks a sent `Origin` and the token before it reads anything. The token alone decides for which user and with which scope a request acts. Errors that a tool did not foresee reach the agent and the log without details.
- **Secrets:** passwords are hashed with Argon2id, and session and API tokens are stored only as hashes.
- **Browser:** all responses of the app carry security headers, including a strict content security policy. The few redirects that Next.js sends itself are the exception.
- **Containers:** `app` and `migrate` run without root rights and with a read-only file system. `backup` has a read-only file system too, but runs as root with two capabilities only, to hand the files to the owner of their directory.
