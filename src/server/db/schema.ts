import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// Relative, because drizzle-kit does not resolve path aliases.
import { apiTokenNameMaxLength, apiTokenScopes } from "../../lib/api-token.ts";
import { focusKinds, focusStatuses } from "../../lib/focus.ts";
import { defaultLocale, locales } from "../../lib/locale.ts";
import {
  auditActions,
  auditedEntities,
  calendarProviders,
  taskPriorities,
  taskStatuses,
} from "../../lib/task-values.ts";
import { defaultTimeZone } from "../../lib/time-zone.ts";
import { actors } from "../services/actor.ts";

const id = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);

// Values as SQL string literals. Check constraints take no parameters.
const literals = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(", "));
const localeList = literals(locales);

const timestamptz = () => timestamp({ withTimezone: true });

// A database trigger sets `updated_at` on every update, see `drizzle/`. Add the
// trigger in a custom migration for each new table that uses these columns.
const timestamps = {
  createdAt: timestamptz().notNull().defaultNow(),
  updatedAt: timestamptz().notNull().defaultNow(),
};

export const users = pgTable(
  "users",
  {
    id: id(),
    // Daymo has one user. The unique constraint and the check below allow only one row.
    singleton: boolean().notNull().default(true).unique(),
    username: text().notNull(),
    passwordHash: text().notNull(),
    timezone: text().notNull().default(defaultTimeZone),
    locale: text({ enum: locales }).notNull().default(defaultLocale),
    focusMinutes: integer().notNull().default(25),
    shortBreakMinutes: integer().notNull().default(5),
    longBreakMinutes: integer().notNull().default(15),
    ...timestamps,
  },
  (table) => [
    check("users_singleton_check", sql`${table.singleton}`),
    check("users_username_check", sql`length(btrim(${table.username})) > 0`),
    check("users_timezone_check", sql`length(btrim(${table.timezone})) > 0`),
    check("users_locale_check", sql`${table.locale} in (${localeList})`),
    check("users_focus_minutes_check", sql`${table.focusMinutes} between 1 and 180`),
    check("users_short_break_minutes_check", sql`${table.shortBreakMinutes} between 1 and 60`),
    check("users_long_break_minutes_check", sql`${table.longBreakMinutes} between 1 and 120`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Only ever a hash of the session token. Never store the token itself.
    tokenHash: text().notNull().unique("sessions_token_hash_unique"),
    expiresAt: timestamptz().notNull(),
    lastUsedAt: timestamptz().notNull().defaultNow(),
    ...timestamps,
  },
  (table) => [
    index("sessions_user_id_index").on(table.userId),
    index("sessions_expires_at_index").on(table.expiresAt),
  ],
);

// Failed logins and password checks of the last minutes, for the rate limit.
// Rows are never updated.
export const loginFailures = pgTable(
  "login_failures",
  {
    id: id(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (table) => [index("login_failures_created_at_index").on(table.createdAt)],
);

// The settings of the built-in chat. A table of its own, so that no read of the
// user brings the encrypted key with it.
export const assistantSettings = pgTable(
  "assistant_settings",
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Encrypted, see `server/assistant/secret-box.ts`. */
    encryptedKey: text(),
    keyLast4: text(),
    model: text(),
    ...timestamps,
  },
  (table) => [
    check(
      "assistant_settings_key_check",
      sql`(${table.encryptedKey} is null) = (${table.keyLast4} is null)`,
    ),
  ],
);

// The access of agents. A revoked token stays, so that the history can name it.
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    // Only ever a hash of the token. Never store the token itself.
    tokenHash: text().notNull().unique("api_tokens_token_hash_unique"),
    scope: text({ enum: apiTokenScopes }).notNull(),
    lastUsedAt: timestamptz(),
    revokedAt: timestamptz(),
    ...timestamps,
  },
  (table) => [
    check(
      "api_tokens_name_check",
      sql`length(btrim(${table.name})) > 0 and length(${table.name}) <= ${sql.raw(String(apiTokenNameMaxLength))}`,
    ),
    check("api_tokens_scope_check", sql`${table.scope} in (${literals(apiTokenScopes)})`),
    index("api_tokens_user_id_index").on(table.userId),
  ],
);

// Projects, tasks, tags and their history. Only `services/change.ts` writes to
// these tables, so that every change is recorded.

/** The trigger that sets `updated_at` also counts `version` up. */
const version = () => integer().notNull().default(1);

export const projects = pgTable(
  "projects",
  {
    id: id(),
    name: text().notNull(),
    color: text().notNull(),
    // Exact, so that there is always room between two neighbours.
    position: numeric().notNull(),
    archivedAt: timestamptz(),
    deletedAt: timestamptz(),
    version: version(),
    ...timestamps,
  },
  (table) => [
    check("projects_name_check", sql`length(btrim(${table.name})) > 0`),
    check("projects_color_check", sql`${table.color} ~ '^#[0-9a-f]{6}$'`),
    index("projects_position_index").on(table.position),
  ],
);

/**
 * Text as the search compares it: without case and in one Unicode form, so that
 * "STRASSE" finds "Straße". The built-in collation gives the same result on every
 * operating system. The column `search_text` uses it, and so must what is searched.
 */
export const searchable = (value: SQLWrapper) =>
  // Folding can take a letter apart, so it is normalised again.
  sql`normalize(casefold(normalize(${value}, NFC) collate "pg_unicode_fast"), NFC)`;

/** An enum, so that sorting follows the order of the values. */
export const taskPriority = pgEnum("task_priority", taskPriorities);

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    title: text().notNull(),
    notes: text().notNull().default(""),
    status: text({ enum: taskStatuses }).notNull().default("open"),
    priority: taskPriority().notNull().default("none"),
    dueDate: date(),
    dueTime: time(),
    projectId: uuid().references(() => projects.id),
    parentId: uuid(),
    estimateMinutes: integer(),
    position: numeric().notNull(),
    completedAt: timestamptz(),
    // The rule of a repeating task, in the form of `lib/recurrence/rule.ts`, and
    // the date that it counts from, like DTSTART.
    recurrenceRule: text(),
    recurrenceStart: date(),
    // From before a series was one row. Not written any more.
    previousId: uuid(),
    // The last day of a task that takes whole days, only without a time.
    lastDate: date(),
    // A series is one row: its dates that are no part of it any more, and the
    // day before which all count as completed.
    skippedDates: date().array().notNull().default(sql`'{}'`),
    doneBefore: date(),
    // Of a task that was one date of a series. The service clears both before the
    // series is deleted for good, so that the history has it.
    seriesId: uuid(),
    occurrenceDate: date(),
    deletedAt: timestamptz(),
    // The project or parent task that took this task into the trash with it.
    trashedWith: uuid(),
    version: version(),
    ...timestamps,
    // These two limit subtasks to one level: the foreign key below only accepts
    // a parent that is not a subtask itself. The database checks this also for
    // parallel writes.
    isSubtask: boolean()
      .notNull()
      .generatedAlwaysAs(sql`parent_id is not null`),
    parentIsSubtask: boolean()
      .notNull()
      .generatedAlwaysAs(sql`false`),
    // Title and notes, folded once when they are written. Folding them in every
    // search takes several times longer than the search may.
    searchText: text()
      .notNull()
      .generatedAlwaysAs((): SQL => searchable(sql`title || ' ' || notes`)),
  },
  (table) => [
    unique("tasks_id_is_subtask_unique").on(table.id, table.isSubtask),
    foreignKey({
      name: "tasks_parent_fk",
      columns: [table.parentId, table.parentIsSubtask],
      foreignColumns: [table.id, table.isSubtask],
    }),
    foreignKey({
      name: "tasks_previous_fk",
      columns: [table.previousId],
      foreignColumns: [table.id],
    }).onDelete("set null"),
    unique("tasks_previous_id_unique").on(table.previousId),
    check("tasks_previous_id_check", sql`${table.previousId} <> ${table.id}`),
    foreignKey({
      name: "tasks_series_fk",
      columns: [table.seriesId],
      foreignColumns: [table.id],
    }),
    check("tasks_series_id_check", sql`${table.seriesId} <> ${table.id}`),
    check(
      "tasks_occurrence_date_check",
      sql`(${table.occurrenceDate} is null) = (${table.seriesId} is null)`,
    ),
    // `coalesce`, because a comparison with null passes a check.
    check(
      "tasks_last_date_check",
      sql`${table.lastDate} is null or (${table.dueTime} is null and coalesce(${table.lastDate} >= ${table.dueDate}, false))`,
    ),
    check(
      "tasks_series_dates_check",
      sql`${table.recurrenceRule} is not null or (${table.doneBefore} is null and ${table.skippedDates} = '{}')`,
    ),
    check(
      "tasks_recurrence_start_check",
      sql`(${table.recurrenceRule} is null) = (${table.recurrenceStart} is null)`,
    ),
    check(
      "tasks_recurrence_due_date_check",
      sql`${table.recurrenceRule} is null or ${table.dueDate} is not null`,
    ),
    check(
      "tasks_recurrence_top_level_check",
      sql`${table.recurrenceRule} is null or ${table.parentId} is null`,
    ),
    check("tasks_title_check", sql`length(btrim(${table.title})) > 0`),
    check("tasks_status_check", sql`${table.status} in (${literals(taskStatuses)})`),
    check(
      "tasks_completed_at_check",
      sql`(${table.status} = 'completed') = (${table.completedAt} is not null)`,
    ),
    check("tasks_due_time_check", sql`${table.dueTime} is null or ${table.dueDate} is not null`),
    check("tasks_estimate_minutes_check", sql`${table.estimateMinutes} > 0`),
    check(
      "tasks_trashed_with_check",
      sql`${table.trashedWith} is null or ${table.deletedAt} is not null`,
    ),
    index("tasks_project_id_position_index").on(table.projectId, table.position),
    index("tasks_parent_id_position_index").on(table.parentId, table.position),
    index("tasks_trashed_with_index").on(table.trashedWith),
    // For reading a range: single tasks by their last day, and all series.
    index("tasks_day_range_index")
      .on(sql`coalesce(${table.lastDate}, ${table.dueDate})`, table.dueDate)
      .where(
        sql`${table.dueDate} is not null and ${table.recurrenceRule} is null and ${table.deletedAt} is null`,
      ),
    index("tasks_series_index")
      .on(table.recurrenceStart)
      .where(sql`${table.recurrenceRule} is not null and ${table.deletedAt} is null`),
    index("tasks_series_id_index")
      .on(table.seriesId, table.occurrenceDate)
      .where(sql`${table.seriesId} is not null`),
  ],
);

export const tags = pgTable(
  "tags",
  {
    id: id(),
    name: text().notNull(),
    version: version(),
    ...timestamps,
  },
  () => [
    check("tags_name_check", sql`length(btrim(name)) > 0`),
    // One tag per name, whatever its case or Unicode form. The built-in
    // collation gives the same result on every operating system.
    uniqueIndex("tags_name_unique").on(
      // Folding can take a letter apart, so it is normalised again.
      sql`normalize(casefold(normalize(name, NFC) collate "pg_unicode_fast"), NFC)`,
    ),
  ],
);

export const taskTags = pgTable(
  "task_tags",
  {
    taskId: uuid()
      .notNull()
      .references(() => tasks.id),
    tagId: uuid()
      .notNull()
      .references(() => tags.id),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.tagId] }),
    index("task_tags_tag_id_index").on(table.tagId),
  ],
);

export const calendars = pgTable(
  "calendars",
  {
    id: id(),
    name: text().notNull(),
    color: text().notNull(),
    provider: text({ enum: calendarProviders }).notNull().default("local"),
    ...timestamps,
  },
  (table) => [
    check("calendars_name_check", sql`length(btrim(${table.name})) > 0`),
    check("calendars_color_check", sql`${table.color} ~ '^#[0-9a-f]{6}$'`),
    check("calendars_provider_check", sql`${table.provider} in (${literals(calendarProviders)})`),
  ],
);

/**
 * An event is either timed, with two points in time and the zone in which they
 * are meant, or all-day, with its first and its last day.
 */
export const events = pgTable(
  "events",
  {
    id: id(),
    calendarId: uuid()
      .notNull()
      .references(() => calendars.id),
    title: text().notNull(),
    notes: text().notNull().default(""),
    allDay: boolean().notNull(),
    startsAt: timestamptz(),
    endsAt: timestamptz(),
    timezone: text(),
    startDate: date(),
    /** The last day, inclusive. */
    endDate: date(),
    /** A rule of `parseRule`. The series counts from the start in `timezone`. */
    recurrenceRule: text(),
    /**
     * The last day that the occurrences of a series reach by its rule, so that
     * ended series are not expanded. Null without an end. Written by `change.ts`.
     */
    recurrenceLastDay: date(),
    // For a later sync. Empty for now.
    externalId: text(),
    externalEtag: text(),
    /**
     * When a single event was completed. A series has its completions per
     * occurrence, in `eventCompletions`, and no meaning here. No check: a
     * version of the app from before this column may turn a completed event
     * into a series.
     */
    completedAt: timestamptz(),
    deletedAt: timestamptz(),
    version: version(),
    ...timestamps,
  },
  (table) => [
    check("events_title_check", sql`length(btrim(${table.title})) > 0`),
    check(
      "events_form_check",
      sql`case when ${table.allDay}
        then num_nulls(${table.startsAt}, ${table.endsAt}, ${table.timezone}) = 3
          and num_nonnulls(${table.startDate}, ${table.endDate}) = 2
        else num_nonnulls(${table.startsAt}, ${table.endsAt}, ${table.timezone}) = 3
          and num_nulls(${table.startDate}, ${table.endDate}) = 2
        end`,
    ),
    check("events_ends_at_check", sql`${table.endsAt} >= ${table.startsAt}`),
    check("events_end_date_check", sql`${table.endDate} >= ${table.startDate}`),
    // For reading a range. The end first: most events are over by then.
    index("events_timed_range_index")
      .on(table.endsAt, table.startsAt)
      .where(sql`${table.deletedAt} is null`),
    index("events_day_range_index")
      .on(table.endDate, table.startDate)
      .where(sql`${table.deletedAt} is null`),
    index("events_series_index")
      .on(table.recurrenceLastDay)
      .where(sql`${table.recurrenceRule} is not null and ${table.deletedAt} is null`),
  ],
);

// What differs from its series in one occurrence, which is named by its date in
// the series. A null field is as in the series. The times are all of one form.
export const eventExceptions = pgTable(
  "event_exceptions",
  {
    id: id(),
    eventId: uuid()
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    occurrenceDate: date().notNull(),
    cancelled: boolean().notNull().default(false),
    title: text(),
    notes: text(),
    allDay: boolean(),
    startsAt: timestamptz(),
    endsAt: timestamptz(),
    timezone: text(),
    startDate: date(),
    endDate: date(),
    ...timestamps,
  },
  (table) => [
    unique("event_exceptions_occurrence_unique").on(table.eventId, table.occurrenceDate),
    check("event_exceptions_title_check", sql`length(btrim(${table.title})) > 0`),
    check(
      "event_exceptions_content_check",
      sql`case when ${table.cancelled}
        then num_nonnulls(${table.title}, ${table.notes}, ${table.allDay}) = 0
        else num_nonnulls(${table.title}, ${table.notes}, ${table.allDay}) > 0
        end`,
    ),
    check(
      "event_exceptions_form_check",
      sql`case
        when ${table.allDay} is null
        then num_nonnulls(${table.startsAt}, ${table.endsAt}, ${table.timezone},
          ${table.startDate}, ${table.endDate}) = 0
        when ${table.allDay}
        then num_nulls(${table.startsAt}, ${table.endsAt}, ${table.timezone}) = 3
          and num_nonnulls(${table.startDate}, ${table.endDate}) = 2
        else num_nonnulls(${table.startsAt}, ${table.endsAt}, ${table.timezone}) = 3
          and num_nulls(${table.startDate}, ${table.endDate}) = 2
        end`,
    ),
    check("event_exceptions_ends_at_check", sql`${table.endsAt} >= ${table.startsAt}`),
    check("event_exceptions_end_date_check", sql`${table.endDate} >= ${table.startDate}`),
  ],
);

// The completed occurrences of series, named as in `eventExceptions`.
export const eventCompletions = pgTable(
  "event_completions",
  {
    eventId: uuid()
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    occurrenceDate: date().notNull(),
    completedAt: timestamptz().notNull(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.occurrenceDate] })],
);

// Time that is planned for a task. It has no content of its own, and it goes
// when the task is deleted for good. `change.ts` removes it before that, so that
// the history learns of it.
export const timeBlocks = pgTable(
  "time_blocks",
  {
    id: id(),
    taskId: uuid()
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    startsAt: timestamptz().notNull(),
    endsAt: timestamptz().notNull(),
    version: version(),
    ...timestamps,
  },
  (table) => [
    check("time_blocks_ends_at_check", sql`${table.endsAt} > ${table.startsAt}`),
    check(
      "time_blocks_length_check",
      sql`${table.endsAt} - ${table.startsAt} <= interval '24 hours'`,
    ),
    // For reading a range, the end first as for events.
    index("time_blocks_range_index").on(table.endsAt, table.startsAt),
    index("time_blocks_task_index").on(table.taskId, table.endsAt),
  ],
);

// Focus sessions and breaks. The time that counts follows from the timestamps.
// A session stays when its task is deleted for good, so that the time of the day
// stays right.
export const focusSessions = pgTable(
  "focus_sessions",
  {
    id: id(),
    taskId: uuid().references(() => tasks.id, { onDelete: "set null" }),
    kind: text({ enum: focusKinds }).notNull(),
    status: text({ enum: focusStatuses }).notNull(),
    plannedSeconds: integer().notNull(),
    startedAt: timestamptz().notNull(),
    /** Only while paused. */
    pausedAt: timestamptz(),
    /** The pauses that are over, in milliseconds. */
    pausedMs: bigint({ mode: "number" }).notNull().default(0),
    /** Only when completed or cancelled. */
    endedAt: timestamptz(),
    version: version(),
    ...timestamps,
  },
  (table) => [
    check("focus_sessions_kind_check", sql`${table.kind} in (${literals(focusKinds)})`),
    check("focus_sessions_status_check", sql`${table.status} in (${literals(focusStatuses)})`),
    check("focus_sessions_task_check", sql`${table.kind} = 'focus' or ${table.taskId} is null`),
    check(
      "focus_sessions_planned_check",
      sql`${table.plannedSeconds} between 1 and 10800`,
    ),
    check("focus_sessions_paused_ms_check", sql`${table.pausedMs} >= 0`),
    check(
      "focus_sessions_paused_at_check",
      sql`(${table.status} = 'paused') = (${table.pausedAt} is not null)`,
    ),
    check(
      "focus_sessions_ended_at_check",
      sql`(${table.status} in ('completed', 'cancelled')) = (${table.endedAt} is not null)`,
    ),
    // Neither a pause nor the end is before the start, and the pauses fit between.
    check(
      "focus_sessions_times_check",
      sql`coalesce(${table.endedAt}, ${table.pausedAt}) - ${table.startedAt} >= ${table.pausedMs} * interval '1 millisecond'`,
    ),
    // One row at most is running or paused, in the whole table.
    uniqueIndex("focus_sessions_active_unique")
      .on(sql`(true)`)
      .where(sql`${table.status} in ('running', 'paused')`),
    index("focus_sessions_started_at_index").on(table.startedAt),
    index("focus_sessions_task_index").on(table.taskId),
  ],
);

// The conversions of data that have run, see `convert.ts`. One row each.
export const dataConversions = pgTable("data_conversions", {
  name: text().primaryKey(),
  convertedAt: timestamptz().notNull().defaultNow(),
  // The last row of the history from before it.
  lastSeq: bigint({ mode: "number" }).notNull(),
});

// Which date of which event a task of the conversion was. Deleting the task for
// good deletes the copy in `event_exceptions` by this. Nothing else reads it.
export const convertedDates = pgTable("converted_dates", {
  taskId: uuid().primaryKey(),
  eventId: uuid().notNull(),
  occurrenceDate: date({ mode: "string" }).notNull(),
});

// One row for each changed item. Content of items is only in `before` and
// `after`. Rows are never updated, with two exceptions. Deleting an item for good
// sets both to null in all its rows, and clears `taskId` in the rows of focus
// sessions of a task that goes. A change older than 6 months gets both set to
// null too. A row without content is exactly one where both are null, any other
// row has at least one of them.
export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    // The order of the history. It does not depend on the clock: actions take
    // turns, and each row gets the next number.
    seq: bigint({ mode: "number" }).generatedAlwaysAsIdentity().unique("audit_log_seq_unique"),
    // Shared by all rows of one action of a user, so they can be undone together.
    changeId: uuid().notNull(),
    actor: text({ enum: actors }).notNull(),
    // The API token of an MCP change. No foreign key to `api_tokens`.
    tokenId: uuid(),
    action: text({ enum: auditActions }).notNull(),
    entityType: text({ enum: auditedEntities }).notNull(),
    entityId: uuid().notNull(),
    // On the rows of an undo: the `changeId` of the change that it took back.
    undoOf: uuid(),
    before: jsonb().$type<Record<string, unknown>>(),
    after: jsonb().$type<Record<string, unknown>>(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (table) => [
    check("audit_log_actor_check", sql`${table.actor} in (${literals(actors)})`),
    check("audit_log_action_check", sql`${table.action} in (${literals(auditActions)})`),
    check(
      "audit_log_entity_type_check",
      sql`${table.entityType} in (${literals(auditedEntities)})`,
    ),
    index("audit_log_change_id_index").on(table.changeId),
    index("audit_log_undo_of_index")
      .on(table.undoOf)
      .where(sql`${table.undoOf} is not null`),
    index("audit_log_entity_index").on(table.entityType, table.entityId),
    index("audit_log_created_at_index").on(table.createdAt),
  ],
);
