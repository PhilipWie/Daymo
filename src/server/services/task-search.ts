// Search, filters and sorting of tasks. It only reads. The UI and the MCP tool
// `search_tasks` use it.
import { and, asc, count, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { overdueRange, type OverdueRange } from "../../lib/overdue-range";
import {
  inbox,
  recheckIdsSchema,
  searchTasksSchema,
  type TaskSearch,
  withKnownIds,
} from "../../lib/task-search";
import type { TaskPriority, TaskStatus } from "../../lib/task-values";
import { getDb, type Database } from "../db/client";
import { projects, searchable, tags, tasks, taskTags } from "../db/schema";

import type { Author } from "./actor";
import { withoutQueryDetails } from "./query-error";
import { isAnyOf, notTrashed, tagIds, type Reader } from "./records";
import { invalid, ok, parse, type ReadResult } from "./results";
import { listDates } from "./series-tasks";
import { readTimeZone } from "./user-settings";

/** A found task, without its notes. `getTask` returns all of it. */
export type TaskHit = {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  /** `HH:MM:SS` */
  dueTime: string | null;
  /** Of a repeating task, and the date that the rule counts from. */
  recurrenceRule: string | null;
  recurrenceStart: string | null;
  /** The last day of a task that takes whole days. */
  lastDate: string | null;
  /** Of a task that was one date of a series. */
  seriesId: string | null;
  occurrenceDate: string | null;
  /** Of a series: the one date to show, its last missed one, else the next. */
  shownDate?: string;
  /** What is shown once that one is completed, null if the series ends with it. */
  nextShownDate?: string | null;
  /** `null` for the Inbox. */
  projectId: string | null;
  /** The task that this is a subtask of. */
  parent: { id: string; title: string } | null;
  tagIds: string[];
  /** Open and past its due date or time. */
  overdue: boolean;
  version: number;
  /** The start of the notes, only if `ReadOptions.notesLength` asked for it. */
  notes?: { text: string; truncated: boolean };
};

export type TaskSearchPage = {
  items: TaskHit[];
  /** All matching tasks, not only those on this page. */
  total: number;
  /** The `offset` of the next page, or `null` after the last one. */
  nextOffset: number | null;
  /** In which "today" and "overdue" are meant. */
  timeZone: string;
  /** See `ReadOptions.dropUnknown`. */
  dropped: Dropped;
};

/** How many projects and tags of a search do not exist. */
export type Dropped = { projects: number; tags: number };

export type ReadOptions = {
  /**
   * Leave out projects and tags that do not exist, and say how many, instead of
   * refusing the search. For a search from an old address.
   */
  dropUnknown?: boolean;
  /** Give each hit this many characters of its notes. */
  notesLength?: number;
};

const parents = alias(tasks, "parent");

const dueAt = sql`(${tasks.dueDate} + ${tasks.dueTime})`;
const wallTime = (value: string) => sql`${value}::timestamp`;

/** Every word must occur somewhere in the title or the notes. */
function containsAll(words: string[]): SQL | undefined {
  if (!words.length) return undefined;
  // `strpos`, not `like`: no character of a word has a special meaning.
  const found = words.map((word) => sql`strpos(once.doc, ${searchable(sql`${word}::text`)}) > 0`);
  // Each use of a long stored value unpacks it again. `|| ''` in a subquery that
  // PostgreSQL must not merge (`offset 0`) does that once for all words, which is
  // several times faster for ten of them.
  return sql`exists (select from (select ${tasks.searchText} || '' as doc offset 0) as once
    where ${and(...found)})`;
}

/** Open and past due. Without a known time zone nothing is, as in the list. */
function isOverdue(range: OverdueRange | null): SQL {
  if (!range) return sql`false`;
  const timed = range.times.map(({ from, before }) =>
    and(
      from ? sql`${dueAt} >= ${wallTime(from)}` : undefined,
      sql`${dueAt} < ${wallTime(before)}`,
    ),
  );
  // `coalesce`, because a task without a date or a time compares as unknown.
  return sql`coalesce(${and(
    eq(tasks.status, "open"),
    or(and(isNull(tasks.dueTime), sql`${tasks.dueDate} < ${range.today}`), ...timed),
  )}, false)`;
}

function conditions(search: TaskSearch, range: OverdueRange | null) {
  const { text, priorities, status, due, dueFrom, dueTo } = search;
  const words = text ? text.split(" ") : [];
  const projectIds = search.projects.filter((id) => id !== inbox);
  const dueFilter = {
    overdue: () => isOverdue(range),
    today: () => (range ? eq(tasks.dueDate, range.today) : sql`false`),
    none: () => isNull(tasks.dueDate),
  };
  return and(
    notTrashed(tasks),
    // True for the Inbox too, where the join finds no project.
    notTrashed(projects),
    containsAll(words),
    search.projects.length
      ? or(
          search.projects.includes(inbox) ? isNull(tasks.projectId) : undefined,
          projectIds.length ? isAnyOf(tasks.projectId, projectIds) : undefined,
        )
      : undefined,
    // All of the tags: each task has a tag only once.
    search.tags.length
      ? sql`${tasks.id} in (select ${taskTags.taskId} from ${taskTags}
          where ${isAnyOf(taskTags.tagId, search.tags)}
          group by ${taskTags.taskId} having count(*) = ${search.tags.length})`
      : undefined,
    priorities.length ? inArray(tasks.priority, priorities) : undefined,
    status === "all" ? undefined : eq(tasks.status, status),
    due ? dueFilter[due]() : undefined,
    dueFrom ? sql`${tasks.dueDate} >= ${dueFrom}` : undefined,
    dueTo ? sql`${tasks.dueDate} <= ${dueTo}` : undefined,
  );
}

/** Ends with the ID, so that the order is complete and pages do not overlap. */
function ordering({ sort, order }: TaskSearch): SQL[] {
  const direction = order === "asc" ? asc : desc;
  const title = sql`${tasks.title} collate "natural_text"`;
  // Tasks without a date are last in both directions. Within a day, one without
  // a time is due at its end, so it is last ascending and first descending,
  // which is how PostgreSQL sorts nulls by default.
  const byDate =
    order === "asc" || sort !== "due"
      ? [asc(tasks.dueDate), asc(tasks.dueTime)]
      : [sql`${tasks.dueDate} desc nulls last`, desc(tasks.dueTime)];
  const keys = {
    due: [...byDate, desc(tasks.priority), asc(title)],
    priority: [direction(tasks.priority), ...byDate, asc(title)],
    title: [direction(title)],
    created: [direction(tasks.createdAt)],
  }[sort];
  return [...keys, sort === "due" || sort === "priority" ? asc(tasks.id) : direction(tasks.id)];
}

/** The search with the projects and tags that exist, or why it is refused. */
async function resolve(read: Reader, search: TaskSearch, { dropUnknown }: ReadOptions) {
  const projectIds = search.projects.filter((id) => id !== inbox);
  const foundProjects = projectIds.length
    ? await read
        .select({ id: projects.id })
        .from(projects)
        .where(and(isAnyOf(projects.id, projectIds), notTrashed(projects)))
    : [];
  const foundTags = search.tags.length
    ? await read.select({ id: tags.id }).from(tags).where(isAnyOf(tags.id, search.tags))
    : [];
  const dropped = {
    projects: projectIds.length - foundProjects.length,
    tags: search.tags.length - foundTags.length,
  };
  if (!dropUnknown && dropped.projects) {
    return { refused: invalid("project_not_found", { fields: ["projects"] }) };
  }
  if (!dropUnknown && dropped.tags) {
    return { refused: invalid("tag_not_found", { fields: ["tags"] }) };
  }
  return {
    search: withKnownIds(search, {
      projectIds: foundProjects.map((row) => row.id),
      tagIds: foundTags.map((row) => row.id),
    }),
    dropped,
  };
}

/** The hits with these IDs, in the order of the search. */
async function selectHits(
  read: Reader,
  range: OverdueRange | null,
  search: TaskSearch,
  ids: string[],
  { notesLength }: ReadOptions,
): Promise<TaskHit[]> {
  // One more than asked for shows whether something is left.
  const start =
    notesLength === undefined
      ? sql<null>`null`
      : sql<string>`left(${tasks.notes}, ${notesLength + 1}::int)`;
  const rows = await read
    .select({
      start,
      id: tasks.id,
      title: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      dueDate: tasks.dueDate,
      dueTime: tasks.dueTime,
      recurrenceRule: tasks.recurrenceRule,
      recurrenceStart: tasks.recurrenceStart,
      lastDate: tasks.lastDate,
      seriesId: tasks.seriesId,
      occurrenceDate: tasks.occurrenceDate,
      skippedDates: tasks.skippedDates,
      doneBefore: tasks.doneBefore,
      projectId: tasks.projectId,
      parent: { id: parents.id, title: parents.title },
      tagIds,
      overdue: isOverdue(range).mapWith(Boolean),
      version: tasks.version,
    })
    .from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .leftJoin(parents, eq(parents.id, tasks.parentId))
    .where(and(isAnyOf(tasks.id, ids), notTrashed(tasks), notTrashed(projects)))
    .orderBy(...ordering(search));
  return rows.map(({ start, skippedDates, doneBefore, ...found }) => {
    const hit: TaskHit = range
      ? { ...found, ...listDates({ ...found, skippedDates, doneBefore }, range.today) }
      : found;
    if (start === null) return hit;
    // By characters, as the database counts them.
    const characters = [...start];
    const truncated = characters.length > notesLength!;
    const text = characters.slice(0, notesLength).join("");
    return { ...hit, notes: { text, truncated } };
  });
}

/** The user's time zone, and what is overdue in it. */
async function clock(by: Author, read: Reader, now: Date) {
  const timeZone = await readTimeZone(by, read);
  return { timeZone, range: overdueRange(now, timeZone) };
}

/** One snapshot, so that the answers of the queries fit each other. */
const snapshot = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

/**
 * One page of the tasks that match, with their number. See `searchTasksSchema`
 * for the input. Tasks in the trash and of trashed projects never match, those
 * of archived projects do.
 *
 * Pages are by offset. A task that is added, changed or removed before the next
 * page is fetched can move others between pages, so that one of them shows up
 * twice or not at all. Passing the IDs that are there as `exclude`, without an
 * offset, avoids that.
 */
export async function searchTasks(
  by: Author,
  input: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
  options: ReadOptions = {},
): Promise<ReadResult<TaskSearchPage>> {
  const { data, failure } = parse(searchTasksSchema, input);
  if (failure) return failure;
  const { limit, offset, exclude, ...asked } = data;

  return withoutQueryDetails(() =>
    db.transaction(
      async (read) => {
        const { search, dropped, refused } = await resolve(read, asked, options);
        if (refused) return refused;

        const { timeZone, range } = await clock(by, read, now);
        const where = conditions(search, range);
        const rest = exclude.length
          ? and(where, sql`not (${isAnyOf(tasks.id, exclude)})`)
          : where;

        // The text search reads the notes of every task, so the same query finds
        // the IDs of the page and counts them.
        const matching = (condition: SQL | undefined) =>
          read
            .select({ id: tasks.id, total: sql`count(*) over ()`.mapWith(Number) })
            .from(tasks)
            .leftJoin(projects, eq(projects.id, tasks.projectId))
            .where(condition);
        const page = await matching(rest)
          .orderBy(...ordering(search))
          .limit(limit)
          .offset(offset);
        // A page after the last one has no row that could carry the number.
        const [first] = page.length || !offset ? page : await matching(rest).limit(1);
        const remaining = first?.total ?? 0;
        // All matches, also those that are left out.
        const [all] = exclude.length ? await matching(where).limit(1) : [{ total: remaining }];
        const total = all?.total ?? 0;

        const items = await selectHits(
          read,
          range,
          search,
          page.map((row) => row.id),
          options,
        );

        const end = offset + items.length;
        const nextOffset = end < remaining ? end : null;
        return ok({ items, total, nextOffset, timeZone, dropped });
      },
      snapshot,
    ),
  );
}

/** How tasks that are on screen stand now. */
export type TaskRecheck = {
  /** Those that are not in the trash. */
  items: TaskHit[];
  /** The IDs of those that the search finds. */
  matching: string[];
  /** All matching tasks. */
  total: number;
  dropped: Dropped;
};

/**
 * Looks at single tasks again after a change, without running the search anew,
 * so that a list on screen can keep its rows and say which no longer match.
 */
export async function recheckTasks(
  by: Author,
  input: unknown,
  ids: unknown,
  db: Database = getDb(),
  now: Date = new Date(),
  options: ReadOptions = {},
): Promise<ReadResult<TaskRecheck>> {
  const { data, failure } = parse(searchTasksSchema, input);
  if (failure) return failure;
  const asked = parse(recheckIdsSchema, ids);
  if (asked.failure) return asked.failure;

  return withoutQueryDetails(() =>
    db.transaction(async (read) => {
      const { search, dropped, refused } = await resolve(read, data, options);
      if (refused) return refused;

      const { range } = await clock(by, read, now);
      const where = conditions(search, range);
      const matching = await read
        .select({ id: tasks.id })
        .from(tasks)
        .leftJoin(projects, eq(projects.id, tasks.projectId))
        .where(and(where, isAnyOf(tasks.id, asked.data)));
      const [counted] = await read
        .select({ total: count() })
        .from(tasks)
        .leftJoin(projects, eq(projects.id, tasks.projectId))
        .where(where);
      return ok({
        items: await selectHits(read, range, search, asked.data, options),
        matching: matching.map((row) => row.id),
        total: counted!.total,
        dropped,
      });
    }, snapshot),
  );
}
