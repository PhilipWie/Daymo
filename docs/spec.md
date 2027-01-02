# Daymo specification

Reference for planning and building features. The working rules are in [CLAUDE.md](../CLAUDE.md).

## Requirements (MoSCoW)

### Must have (version 1)

**Tasks**

- `M-TASK-01` Create, edit, complete, reopen and delete tasks with title, notes, priority, due date and optional due time.
- `M-TASK-02` Organise tasks with projects, tags and one level of subtasks. Tasks without a project go to an Inbox.
- `M-TASK-03` Repeat tasks daily, weekly, monthly or on a custom rule. Completing one occurrence creates the next exactly once.
- `M-TASK-04` Quick add with natural language in German and English. "Zahnarzt morgen 14 Uhr" becomes a task titled "Zahnarzt", due tomorrow at 14:00. The parsed result is visible before saving.
- `M-TASK-05` Search tasks, and filter and sort them by project, tag, priority, status and due date.

**Calendar**

- `M-CAL-01` Day, week and month views, and on phones also three days from the chosen one; there a swipe goes to the next or previous days or month, as does one with two fingers on the touch pad of a computer, and the month shows the entries of each day as far as they fit. The hours of day and week can be zoomed in fixed steps, which a gesture moves between without jumps, and each device remembers its size. The calendar keeps the days that it has read in the memory of the page only, reads those before and after in advance, so that a step to them shows at once, and reads the shown days again every minute while it is visible, as Today and the task lists do.
- `M-CAL-02` Create, edit and delete events, including all-day, multi-day and recurring events. Recurring events can be changed for one occurrence or the whole series. An event, or one occurrence of a repeating one, can be completed and opened again. In the calendar a task with a due time stands at that time, as long as its estimate says, else 30 minutes, and one without a time is above the axis; one that goes past midnight is shown on both days of a view that holds its due date; a task with a time block on its due day is only shown as that block. Every entry in the day, three days, week and month has a check box, but not where it would be too small to hit (the month on phones, a quarter of an hour, narrow columns), where its form completes it.
- `M-CAL-03` Drag a task into the calendar to plan it as a time block. Move and resize blocks, events and due tasks by dragging, with a non-drag alternative for keyboard and touch. Dragging a due task changes its date and time, also to and from the row without a time, and its lower edge the estimate; this can be undone and does not restart a series. A new entry in the calendar and on the day plan has one short form without a choice between event and task: title, project, subtasks, and "More" for the rest, with the day, start and end or no time. It is stored as a task with due date, due time and estimate (no time block), also past midnight by its end time; a task with a time needs a length. It is stored as an event, without project, priority, tags and subtasks, if it repeats or a later last day is chosen. Every form of an entry, new or existing, also of a task beside a list, has this order. "More" is closed when a form opens, and a line beside it names what is set there; an error in it opens it. Dragging over free time in the day, three days or week marks it in steps of 15 minutes and opens the form with it; on touch after a long press.
- `M-CAL-04` Standalone calendar. The data model is ready for later sync, but no sync is built in version 1.

**Focus**

- `M-FOCUS-01` Pomodoro timer with configurable focus, short break and long break lengths.
- `M-FOCUS-02` Start, pause, resume, finish or cancel a session, optionally linked to a task. The running timer can fill the window, and the screen where the browser allows it.
- `M-FOCUS-03` The timer survives a page reload and shows the same state on every device. Only one session can be active at a time.
- `M-FOCUS-04` Record actual focus time per session and show the total on the task.

The focus page shows where the time went, for this or the last week or month (the focus part of `S-02`): the focus time and its difference to the period before (up to the same point if the period is not over), the time of each day, project and weekday and hour, the number of sessions, their average and how many ended early, and all sessions of the period. The sums are calculated when they are read; nothing new is stored. Only completed focus sessions count, without their pauses. Of the pauses only their sum is stored, so the time is spread evenly from the start to the end of a session, and split at midnight and at the hours of the user's time zone.

**Today**

- `M-TODAY-01` One view with today's events, time blocks, due and overdue tasks, and focus time so far. A time block of today that has ended keeps an open task or subtask in this view only if it has no due date after today and no later block. A click or tap on a free place of the day plan creates an entry at that half hour, and dragging over free time one of that length. The "New entry" button above it does so for the next full hour, as in the calendar. Events, like tasks, can be ticked off in the list and in the day plan, and a task at a due time stands in the day plan at that time. All widths have one list of tasks and events without those that are over: overdue tasks, then all-day events and tasks without a time, then the rest by the time of the block of today, else the due time. A subtask of a listed task has a line of its own there if it would keep a task in this view by itself, also among the done ones when it was completed today. Its quick add makes a task without a date due today. The day plan is a vertical schedule of the day beside or below the list, which phones do not have.
- `M-TODAY-02` Complete a task, reschedule it or start a focus session directly from this view. Rescheduling is "Tomorrow": it moves the due date of a task that is due today or overdue, and the blocks of today that have not ended, to tomorrow at the same wall time, also a block that began yesterday, in one change that one undo takes back. For a task that is only planned and whose blocks of today are over, the last one moves.

**MCP**

- `M-MCP-01` MCP endpoint at `/mcp` with the tools listed under [MCP tools](#mcp-tools).
- `M-MCP-02` Bearer token authentication. Tokens can be created, named and revoked in settings, need the current password when they are created, are shown once, and are stored only as hashes.
- `M-MCP-03` Tokens have a `read` or `read_write` scope, enforced on the server.

**Safety and history**

- `M-SAFE-01` Trash with restore for tasks, projects and events. MCP can never delete permanently.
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

- `S-01` Push reminders for events, due tasks and finished focus sessions.
- `S-02` Statistics: focus time by day, week, project and tag, and completed tasks. Partly done: the focus page has day, week, month, project and time of day; tags and completed tasks are open.
- `S-03` Guided weekly review: overdue tasks, unfinished work, the coming week.
- `S-04` Habits with flexible schedules and streaks, shown in the Today view.
- `S-05` Command palette and keyboard shortcuts.
- `S-06` Import and export: ICS for events, JSON for all data.
- `S-07` MCP tools for each Should feature that is added.

### Could have

- `C-01` Markdown notes linked to tasks, events and projects.
- `C-02` Calendar sync with CalDAV (Nextcloud, iCloud) or Google Calendar.
- `C-03` Kanban board for projects.
- `C-04` Task and project templates.
- `C-05` Offline mode with a queue for changes.
- `C-06` File attachments.
- `C-07` Automatic time-block suggestions based on free slots, priority and estimates.

### Won't have (for now)

- `W-01` Multiple users, teams or sharing. Several users are planned later, as a milestone of their own: every item gets an owner and everyone sees only their own data, without sharing.
- `W-02` Access from the public internet, including Tailscale Funnel.
- `W-03` Native iOS or Android apps.
- `W-04` A built-in AI chat or LLM calls. The agent connects from outside through MCP.
- `W-05` Email client or project management for teams.

## Data model

This is a starting point. Adjust it where the implementation calls for it.

| Table | Purpose and key fields |
|---|---|
| `users`, `sessions` | Login, password hash, timezone, locale, focus settings |
| `api_tokens` | `user_id`, `name`, `token_hash`, `scope`, `last_used_at`, `revoked_at` |
| `projects` | `name`, `color`, `position`, `archived_at`, `version` |
| `tasks` | `title`, `notes`, `status`, `priority`, `due_date`, `due_time`, `project_id`, `parent_id`, `recurrence_rule`, `recurrence_start`, `previous_id`, `estimate_minutes`, `position`, `completed_at`, `trashed_with`, `search_text`, `version` |
| `tags`, `task_tags` | Tags (`name`, `version`) and their assignment |
| `calendars` | `name`, `color`, `provider` (default `local`) |
| `events` | `calendar_id`, `title`, `notes`, `all_day`, `starts_at` and `ends_at` with `timezone`, or `start_date` and `end_date` (the last day), `version`, `recurrence_rule`, `recurrence_last_day`, `completed_at` (of a single event), `external_id`, `external_etag` |
| `event_exceptions` | Changed or cancelled occurrences of a recurring event: `event_id`, `occurrence_date`, `cancelled`, and what differs in `title`, `notes` or the times |
| `event_completions` | Completed occurrences of a recurring event: `event_id`, `occurrence_date`, `completed_at` |
| `time_blocks` | `task_id`, `starts_at`, `ends_at`, `version` |
| `focus_sessions` | `task_id` (optional), `kind` (`focus`, `short_break`, `long_break`), `status` (`running`, `paused`, `completed`, `cancelled`), `planned_seconds`, `started_at`, `paused_at`, `paused_ms`, `ended_at`, `version` |
| `audit_log` | `seq`, `change_id`, `undo_of`, `actor`, `token_id`, `action`, `entity_type`, `entity_id`, `before`, `after`, `created_at` |

Once a day the app sets `before` and `after` of all changes older than 6 months to null, each change as a whole. The rows keep their facts, as those of items that were deleted for good, so that repeating tasks and repeated requests still know what happened. The history does not list these changes and they cannot be undone. The items themselves, also in the trash, are not touched. If the next occurrence of a repeating task was deleted and the task edited afterwards, both more than 6 months ago, completing it creates a next occurrence again, because the history no longer says whether the edit began a new series.

A recurring event is stored once. Its rule counts from its start date in its own time zone, and an occurrence is named by its date there. A series created at a local time that is skipped there counts from the time that it was moved to. Occurrences are calculated when a range is read. An event has at most 500 changed or cancelled ones, whose titles and notes together have at most 200,000 characters, and an occurrence of a series ends at most 31 days after it starts. A series has at most 5,000 completed occurrences. A change of the series keeps the completions and drops those of dates that it no longer has, which undo brings back. A single event that becomes a series passes its completion to the first occurrence, and a series that becomes single takes that of the occurrence on its start date. Cancelling an occurrence drops its completion. A change of the series keeps the changed occurrences by date. One whose date the series no longer has is removed only if the caller says so. A stored time zone that the server does not know is read as that of the user.

A time block belongs to one task, ends after it starts and is at most 24 hours long. A task can have several. Removing one deletes the row, and undo brings it back with the same ID. The blocks of a task in the trash are hidden and come back with it; deleting the task for good removes them and their content in the audit log. The next occurrence of a repeating task starts without blocks. Undoing the creation or completion of a task is refused if the task that would go was planned since. The suggested length is the estimate of the task, otherwise 30 minutes.

At most one focus session is running or paused. A running one whose time is up is completed at its planned end by the next read or write, as a change of `system`. A finished session counts with its time without pauses, a cancelled one not at all. Only removing a session that is over can be undone. A session stays without its task when the task is deleted for good. After a completed focus session a short break is suggested, after every fourth of a day without a long break a long one. For this a session counts for the day, in the user's time zone, on which it ended, and in the first hour of a day also those of the last hour count, while the list of a day holds those that started on it. The lengths are settings of the user.

The conventions for it are in [CLAUDE.md](../CLAUDE.md#data-conventions).

## MCP tools

| Tool | Purpose | Scope |
|---|---|---|
| `get_day_overview` | Events, time blocks, due and overdue tasks, focus time for a date | read |
| `search_tasks` | Search and filter tasks | read |
| `get_task` | One task with its full notes, subtasks and recurrence rule | read |
| `list_projects` | Projects and tags | read |
| `list_events` | Events and time blocks in a date range | read |
| `find_free_slots` | Free slots of a given minimum length within a date range and working hours | read |
| `get_event` | One event with its full notes, recurrence rule and changed occurrences | read |
| `get_focus_status` | Current session and remaining time | read |
| `create_task`, `update_task`, `complete_task` | Manage tasks | read_write |
| `create_event`, `update_event` | Manage events: a single one, one occurrence or a series | read_write |
| `complete_event` | Complete or reopen an event or one occurrence | read_write |
| `schedule_task` | Plan a task as a time block, or move one | read_write |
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
- Task and event text is user data. Never interpret it as instructions on the server.

**Hermes configuration** (`~/.hermes/config.yaml`, token in `~/.hermes/.env`)

```yaml
mcp_servers:
  daymo:
    url: "https://<machine>.<tailnet>.ts.net/mcp"
    headers:
      Authorization: "Bearer ${DAYMO_MCP_TOKEN}"
```
