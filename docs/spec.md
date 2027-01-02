# Daymo specification

Reference for planning and building features. The working rules are in [CLAUDE.md](../CLAUDE.md).

## Requirements (MoSCoW)

### Must have (version 1)

**Tasks**

- `M-TASK-01` Create, edit, complete, reopen and delete tasks with title, notes, priority, and one time: a day, optionally with a time and a length, or whole days up to a last day. There is no other kind of entry: an appointment is a task.
- `M-TASK-02` Organise tasks with projects, tags and one level of subtasks. Tasks without a project go to an Inbox.
- `M-TASK-03` Repeat tasks daily, weekly, monthly or on a custom rule. A repeating task is one task, whose dates can each be completed, moved, changed or left out. A date that something happens to alone becomes a task of its own.
- `M-TASK-04` Quick add with natural language in German and English. "Zahnarzt morgen 14 Uhr" becomes a task titled "Zahnarzt", due tomorrow at 14:00. The parsed result is visible before saving.
- `M-TASK-05` Search tasks, and filter and sort them by project, tag, priority, status and due date.

**Calendar**

- `M-CAL-01` Day, week and month views, and on phones also three days from the chosen one; there a swipe goes to the next or previous days or month, as does one with two fingers on the touch pad of a computer, and the month shows the entries of each day as far as they fit. The hours of day and week can be zoomed in fixed steps, which a gesture moves between without jumps, and each device remembers its size. The calendar keeps the days that it has read in the memory of the page only, reads those before and after in advance, so that a step to them shows at once, and reads the shown days again every minute while it is visible, as Today and the task lists do.
- `M-CAL-02` The calendar shows every task with a day: at its time, as long as its estimate says, else 30 minutes, above the axis without a time, and over several days up to its last day. A repeating task is on all its dates. Every entry has a project, tags, priority and subtasks, and has a check box where it is large enough to hit.
- `M-CAL-03` Drag a task into the calendar to give it a time. Move and resize entries by dragging, with a non-drag alternative for keyboard and touch. Dragging over free time marks it in steps of 15 minutes and opens the form of a new task with it; on touch after a long press. Every form of an entry has the same order.
- `M-CAL-04` Standalone calendar. The data model is ready for later sync, but no sync is built in version 1.

**Focus**

- `M-FOCUS-01` Pomodoro timer with configurable focus, short break and long break lengths.
- `M-FOCUS-02` Start, pause, resume, finish or cancel a session, optionally linked to a task. The running timer can fill the window, and the screen where the browser allows it.
- `M-FOCUS-03` The timer survives a page reload and shows the same state on every device. Only one session can be active at a time.
- `M-FOCUS-04` Record actual focus time per session and show the total on the task.

The focus page shows where the time went, for this or the last week or month (the focus part of `S-02`): the focus time and its difference to the period before (up to the same point if the period is not over), the time of each day, project and weekday and hour, the number of sessions, their average and how many ended early, and all sessions of the period. The sums are calculated when they are read; nothing new is stored. Only completed focus sessions count, without their pauses. Of the pauses only their sum is stored, so the time is spread evenly from the start to the end of a session, and split at midnight and at the hours of the user's time zone.

**Today**

- `M-TODAY-01` One view with today's tasks, overdue ones and focus time so far. Of a repeating task it shows the last missed date and that of today. A click or tap on a free place of the day plan creates a task at that half hour, and dragging over free time one of that length. The day plan is a vertical schedule of the day beside or below the list, which phones do not have.
- `M-TODAY-02` Complete a task, reschedule it or start a focus session directly from this view. Rescheduling is "Tomorrow": it moves a task that is due today or overdue to tomorrow at the same time, of a repeating task only that date, in one change that one undo takes back.
- `M-TODAY-03` With an OpenRouter API key, Today is a chat with an assistant that has the same tools as an agent over MCP. Its changes are in the history, marked as made by the assistant, and can be undone. Nothing of a chat is stored. Without a key, Today stays as it is and nothing leaves the tailnet. See [Assistant](#assistant).

**MCP**

- `M-MCP-01` MCP endpoint at `/mcp` with the tools listed under [MCP tools](#mcp-tools).
- `M-MCP-02` Bearer token authentication. Tokens can be created, named and revoked in settings, need the current password when they are created, are shown once, and are stored only as hashes.
- `M-MCP-03` Tokens have a `read` or `read_write` scope, enforced on the server.

**Safety and history**

- `M-SAFE-01` Trash with restore for tasks and projects. MCP can never delete permanently.
- `M-SAFE-02` Audit log with time, actor, action, entity, and the state before and after. The state is kept for 6 months, and the history shows the changes of that time.
- `M-SAFE-03` Undo a single change of the last 6 months from the audit log. If the item has changed since, show the conflict instead of overwriting it.

**Platform**

- `M-PLAT-01` `docker compose up -d` starts everything on a fresh machine once `.env` is filled in. Migrations run before the app starts.
- `M-PLAT-02` Data survives restarts, rebuilds and upgrades.
- `M-PLAT-03` Daily database backup with configurable retention, plus a documented and tested restore.
- `M-PLAT-04` Single-user login for the web UI.
- `M-PLAT-05` Responsive UI for phone and desktop, installable as a PWA, with light and dark mode and a choice of the accent colour, both kept per device.
- `M-PLAT-06` UI in German (default) and English. No hard-coded UI text.

### Should have

- `S-01` Push reminders for appointments, due tasks and finished focus sessions.
- `S-02` Statistics: focus time by day, week, project and tag, and completed tasks. Partly done: the focus page has day, week, month, project and time of day; tags and completed tasks are open.
- `S-03` Guided weekly review: overdue tasks, unfinished work, the coming week.
- `S-04` Habits with flexible schedules and streaks, shown in the Today view.
- `S-05` Command palette and keyboard shortcuts.
- `S-06` Import and export: ICS for tasks with a time, JSON for all data.
- `S-07` MCP tools for each Should feature that is added.

### Could have

- `C-01` Markdown notes linked to tasks and projects.
- `C-02` Calendar sync with CalDAV (Nextcloud, iCloud) or Google Calendar.
- `C-03` Kanban board for projects.
- `C-04` Task and project templates.
- `C-05` Offline mode with a queue for changes.
- `C-06` File attachments.
- `C-07` Automatic time suggestions based on free slots, priority and estimates.

### Won't have (for now)

- `W-01` Multiple users, teams or sharing. Several users are planned later, as a milestone of their own: every item gets an owner and everyone sees only their own data, without sharing.
- `W-02` Access from the public internet, including Tailscale Funnel.
- `W-03` Native iOS or Android apps.
- `W-04` Other AI providers than OpenRouter, and voice, pictures or files in the chat. This ruled out a built-in chat before; the owner decided on one (`M-TODAY-03`). Agents still connect from outside through MCP.
- `W-05` Email client or project management for teams.

## Data model

This is a starting point. Adjust it where the implementation calls for it.

| Table | Purpose and key fields |
|---|---|
| `users`, `sessions` | Login, password hash, timezone, locale, focus settings |
| `api_tokens` | `user_id`, `name`, `token_hash`, `scope`, `last_used_at`, `revoked_at` |
| `assistant_settings` | `user_id`, `encrypted_key`, `key_last4`, `model`. Settings, so not in the history |
| `projects` | `name`, `color`, `position`, `archived_at`, `version` |
| `tasks` | `title`, `notes`, `status`, `priority`, `due_date`, `due_time`, `last_date`, `estimate_minutes`, `project_id`, `parent_id`, `recurrence_rule`, `recurrence_start`, `skipped_dates`, `done_before`, `series_id`, `occurrence_date`, `position`, `completed_at`, `trashed_with`, `search_text`, `version` |
| `tags`, `task_tags` | Tags (`name`, `version`) and their assignment |
| `calendars`, `events`, `event_exceptions`, `event_completions`, `time_blocks` | From before there was one kind of entry. No longer written once the conversion ran; kept for a while as a safety copy. `previous_id` of `tasks` is from then too |
| `data_conversions` | Which conversions of old data ran, when, and the last history row of then |
| `focus_sessions` | `task_id` (optional), `kind` (`focus`, `short_break`, `long_break`), `status` (`running`, `paused`, `completed`, `cancelled`), `planned_seconds`, `started_at`, `paused_at`, `paused_ms`, `ended_at`, `version` |
| `audit_log` | `seq`, `change_id`, `undo_of`, `actor`, `token_id`, `action`, `entity_type`, `entity_id`, `before`, `after`, `created_at` |

Once a day the app sets `before` and `after` of all changes older than 6 months to null, each change as a whole. The rows keep their facts, as those of items that were deleted for good, so that repeating tasks and repeated requests still know what happened. The history does not list these changes and they cannot be undone. The items themselves, also in the trash, are not touched. If the next occurrence of a repeating task was deleted and the task edited afterwards, both more than 6 months ago, completing it creates a next occurrence again, because the history no longer says whether the edit began a new series.

**Time of a task.** A task has at most one: `due_date` with optionally `due_time` and `estimate_minutes` (its length), or `due_date` up to `last_date` without a time. Dates and times are local to the user.

**Repeating tasks.** A series is one row that stays. `recurrence_rule` counts from `recurrence_start`, `due_date` is its first open date, and what lies before it is over. `skipped_dates` are dates that are no longer part of it: left out, or turned into a task of their own, which has `series_id` and `occurrence_date`. `done_before` marks dates before that day as completed; only the conversion sets it. Dates are calculated when they are read.

- Completing a date creates a completed task with copies of the subtasks. If the date is the first open one, or a later one that is not after today, `due_date` moves on to the next date, and the subtasks of the series are open again. A date to come is only skipped. A series without an open date left is completed.
- Moving, changing or trashing one date creates its task in the same way. Leaving out only adds the date.
- A new date or rule of the whole series starts it again there; a change of only `UNTIL`, or removing the end, does not, as long as the first open date stays one. A new or changed `COUNT` counts from the first open date. Dates that `done_before` counts as completed stay, as a completed series of their own that ends before the new start. Left out dates that the new series still has stay left out, and tasks of their own stay.
- A date of several whole days is missed, or counted by `done_before`, only after its last day.
- One undo takes back all of a change, and a date is never shown twice.
- The focused time of a series includes that of its dates that are tasks of their own.

**Conversion.** The migration program turns events, time blocks and chains of repeating tasks into tasks once, in one transaction, and checks that each event, block, changed date and open repeating task has its counterpart. An open repeating task outside the trash keeps its rule, unless a later open one of the same chain has the same rule: then it becomes a single open task of that series. A series of another time zone gets the day and time of its next date; where its rule cannot say the shifted days, it keeps the days of its zone, the notes say that day and time can be off and name that zone, and its changed and completed dates and its next date are tasks of their own on their real days. An event becomes a task with its ID. The next block of an open task becomes its time, every other one a subtask with its time, and a block of a repeating task a task of its own. The history of before can be seen; changes of events, time blocks and repeating tasks cannot be undone.

At most one focus session is running or paused. A running one whose time is up is completed at its planned end by the next read or write, as a change of `system`. A finished session counts with its time without pauses, a cancelled one not at all. Only removing a session that is over can be undone. A session stays without its task when the task is deleted for good. After a completed focus session a short break is suggested, after every fourth of a day without a long break a long one. For this a session counts for the day, in the user's time zone, on which it ended, and in the first hour of a day also those of the last hour count, while the list of a day holds those that started on it. The lengths are settings of the user.

The conventions for it are in [CLAUDE.md](../CLAUDE.md#data-conventions).

## Assistant

- **Key:** encrypted with AES-256-GCM. The encryption key is derived (HKDF-SHA-256) from the database password, as the database client takes it: from `DATABASE_URL`, else from `PGPASSWORD`, which Compose uses. A dump of the database alone does not reveal the key, unless that password is weak enough to guess. After a change of the password the key has to be entered again. It is never sent to the browser again; only its last four characters are shown.
- **Requests:** only to `https://openrouter.ai`, only with a stored key: the check of a new key, the list of models when it is opened, and the messages of the chat. The chat asks for providers that do not collect the data (`provider.data_collection: "deny"`). Nothing that names the user or the tailnet is sent; the instructions for the model name the app. Only a model of the list can be chosen.
- **Tools:** exactly those of a `read_write` token, with the same schemas and checks. The actor is `assistant`. Nothing can be deleted for good.
- **Limits:** 12 requests to the model and 8 tool calls per request for one message, 20 calls that change something, 600,000 characters sent to the model, 3 minutes, and limits for the chat sent, the answer and the results of tools. One message at a time. The session and the key are checked again before each further step and each change; removing or replacing the key ends a running message.
- **Undo:** every change is named on a card with its changes in the order made, also if the call failed afterwards. The history undoes them as all changes, so not the start and stop of the timer.
- **Nothing of a chat is stored** or logged. Failures are logged by their kind and status.

## MCP tools

| Tool | Purpose | Scope |
|---|---|---|
| `get_day_overview` | The tasks of a day, what is due, and the focus time | read |
| `search_tasks` | Search and filter tasks | read |
| `get_task` | One task with its full notes, subtasks and recurrence rule | read |
| `list_projects` | Projects and tags | read |
| `list_calendar` | Every task with a day in a date range, a repeating one on each date | read |
| `find_free_slots` | Free slots of a given minimum length within a date range and working hours. Every task with a time is busy | read |
| `get_focus_status` | Current session and remaining time | read |
| `create_task`, `update_task`, `complete_task` | Manage tasks, also one date of a repeating one | read_write |
| `start_focus`, `stop_focus` | Control the focus timer | read_write |
| `move_to_trash`, `restore_from_trash` | Reversible deletion | read_write |

**Tool design**

- A token belongs to one user, and it alone decides for whom a request acts. No tool takes a user.
- Write descriptions for a model that knows nothing about the app: what the tool does, when to use it, and the expected formats.
- Accept and return ISO 8601 dates. Results include the user's timezone.
- Return compact structured results with IDs. Limit and paginate lists.
- Return errors the agent can act on, such as "Project not found. Call list_projects for valid IDs."
- Set the MCP annotations for read-only and destructive tools.
- Creating tools accept an optional idempotency key so a retry does not create duplicates.
- Task text is user data. Never interpret it as instructions on the server.

**Hermes configuration** (`~/.hermes/config.yaml`, token in `~/.hermes/.env`)

```yaml
mcp_servers:
  daymo:
    url: "https://<machine>.<tailnet>.ts.net/mcp"
    headers:
      Authorization: "Bearer ${DAYMO_MCP_TOKEN}"
```
