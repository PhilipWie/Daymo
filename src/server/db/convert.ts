// Turns events, time blocks and chains of repeating tasks into tasks, once. The
// old tables are only read and stay as a safety copy.
//
// Run by the migration program after the SQL migrations, under its lock, and also
// part of its image: imports are relative and with `.ts`. It writes no history
// and no content to the log.
import type { Client } from "pg";

import { instantOf, today } from "../../lib/due-date.ts";
import type { PlainDate } from "../../lib/format";
import { addDays, daysBetween } from "../../lib/recurrence/dates.ts";
import { occurrencesBetween } from "../../lib/recurrence/expand.ts";
import { formatRule, parseRule } from "../../lib/recurrence/rule.ts";
import {
  isDateOfSeries,
  latestDate,
  nextDate,
  runningFrom,
  type Series,
} from "../../lib/series.ts";
import { defaultTimeZone, knownZone, localTimeAt, parseTimeZone } from "../../lib/time-zone.ts";

export const conversionName = "one_kind";
// The lock of `services/change.ts`: nothing else writes while this runs.
const CHANGE_LOCK_ID = 3_270_003;
// As `maxEstimateMinutes` of the input of a task.
const maxMinutes = 10_000;

const words = {
  de: {
    zone: (zone: string) => `Zeitzone des Termins: ${zone}`,
    off: (zone: string, when: string) =>
      `Tag und Uhrzeit können abweichen: Die Serie ist in der Zeitzone ${zone} gemeint, ` +
      `nächster Termin dort: ${when}`,
    due: (when: string) => `Fällig war: ${when}`,
    estimate: (minutes: number) => `Geschätzter Aufwand war: ${minutes} Minuten`,
    ended: (when: string) => `Der Termin endete: ${when}`,
  },
  en: {
    zone: (zone: string) => `Time zone of the event: ${zone}`,
    off: (zone: string, when: string) =>
      `Day and time can be off: the series is meant in the time zone ${zone}, ` +
      `next date there: ${when}`,
    due: (when: string) => `Was due: ${when}`,
    estimate: (minutes: number) => `Estimated time was: ${minutes} minutes`,
    ended: (when: string) => `The event ended: ${when}`,
  },
};

type Context = {
  client: Client;
  now: Date;
  today: PlainDate;
  zone: string;
  say: (typeof words)["de"];
  date: (day: PlainDate) => string;
  /** The last position of each list, as far as read. */
  positions: Map<string, number>;
};

/** Never cuts what is there, also beyond the limit of the input. */
const withLines = (notes: string, lines: string[]) =>
  [notes, lines.join("\n")].filter(Boolean).join("\n\n");

const minutesBetween = (from: Date, to: Date) =>
  Math.round((to.getTime() - from.getTime()) / 60_000);

const local = (instant: Date, zone: string) => {
  const [date, time] = localTimeAt(instant, zone).split("T") as [string, string];
  return { date, time };
};

async function rows<T>(client: Client, text: string, values: unknown[] = []) {
  return (await client.query(text, values)).rows as T[];
}

async function nextPosition(context: Context, parentId: string | null, projectId: string | null) {
  const key = parentId ?? `project ${projectId}`;
  let last = context.positions.get(key);
  if (last === undefined) {
    const [row] = await rows<{ last: string }>(
      context.client,
      parentId
        ? "select coalesce(max(position), 0)::text as last from tasks where parent_id = $1"
        : `select coalesce(max(position), 0)::text as last from tasks
           where parent_id is null and project_id is not distinct from $1`,
      [parentId ?? projectId],
    );
    last = Math.ceil(Number(row!.last));
  }
  context.positions.set(key, last + 1);
  return last + 1;
}

async function insert(context: Context, values: Record<string, unknown>) {
  const all: Record<string, unknown> = {
    position: await nextPosition(
      context,
      (values.parent_id as string | null) ?? null,
      (values.project_id as string | null) ?? null,
    ),
    ...values,
  };
  const names = Object.keys(all);
  const [row] = await rows<{ id: string }>(
    context.client,
    `insert into tasks (${names.join(", ")})
     values (${names.map((_, at) => `$${at + 1}`).join(", ")}) returning id`,
    Object.values(all),
  );
  return row!.id;
}

async function set(client: Client, id: string, values: Record<string, unknown>) {
  const names = Object.keys(values);
  await client.query(
    `update tasks set ${names.map((name, at) => `${name} = $${at + 2}`).join(", ")} where id = $1`,
    [id, ...Object.values(values)],
  );
}

/** `completed_at` and `status` belong together. */
const done = (at: Date | null) => ({ status: at ? "completed" : "open", completed_at: at });

// Repeating tasks: the open one is the series, those before it its dates.

type Repeating = {
  id: string;
  status: "open" | "completed";
  previous_id: string | null;
  recurrence_rule: string | null;
  recurrence_start: PlainDate | null;
  due_date: PlainDate | null;
  deleted_at: Date | null;
  trashed_with: string | null;
};

/** What of a series is before its first open date is left out. */
function leftOut(rule: string, start: PlainDate, due: PlainDate) {
  const parsed = parseRule(rule);
  if (!("rule" in parsed) || start >= due) return { start, skipped: [] as PlainDate[] };
  const before = addDays(due, -1)!;
  // A count is counted from the start, which therefore stays.
  if (parsed.rule.count !== null) {
    return { start, skipped: occurrencesBetween(rule, start, start, before) };
  }
  // The latest date of the rule keeps the rhythm, and nothing before it is left.
  const series = { rule, start, dueDate: start, skippedDates: [], doneBefore: null };
  const latest = latestDate(series, start, due) ?? start;
  return { start: latest, skipped: latest < due ? [latest] : [] };
}

async function convertChains(context: Context) {
  const { client } = context;
  const found = await rows<Repeating>(
    client,
    `select id, status, previous_id, recurrence_rule, recurrence_start::text, due_date::text,
       deleted_at, trashed_with
     from tasks where recurrence_rule is not null or previous_id is not null
       or id in (select previous_id from tasks)
     order by id`,
  );
  // Reopening the previous one took it back: a task in the trash, and no series.
  const withdrawn = (task: Repeating) =>
    !!task.trashed_with && task.trashed_with === task.previous_id;
  const byId = new Map(found.map((task) => [task.id, task]));
  const following = new Map(
    found.flatMap((task) =>
      task.previous_id && !withdrawn(task) ? [[task.previous_id, task] as const] : [],
    ),
  );
  for (const task of found) {
    if (withdrawn(task) && task.recurrence_rule) await set(client, task.id, ruleless);
  }
  const singled: string[] = [];
  for (const first of found) {
    const before = first.previous_id ? byId.get(first.previous_id) : undefined;
    // Also what follows a taken back one begins a chain of its own.
    if (withdrawn(first) || (before && !withdrawn(before))) continue;
    const chain = [first];
    for (let at = following.get(first.id); at && !chain.includes(at); at = following.get(at.id)) {
      chain.push(at);
    }
    singled.push(...(await convertChain(context, chain)));
  }
  return singled;
}

const ruleless = { recurrence_rule: null, recurrence_start: null };

/**
 * One chain, oldest first. An open repeating task outside the trash stays a
 * series, whatever else the chain has. Without one, the last task is it.
 * Returns the open ones that became single tasks: a later one has their rule.
 */
async function convertChain(context: Context, chain: Repeating[]) {
  const { client } = context;
  const open = chain.filter(
    (task) => task.status === "open" && !task.deleted_at && task.recurrence_rule && task.due_date,
  );
  // Two open ones with one rule would run side by side for good.
  const earlier = open.filter((task, at) =>
    open.slice(at + 1).some((other) => other.recurrence_rule === task.recurrence_rule),
  );
  const series = open.filter((task) => !earlier.includes(task));
  const anchors = (series.length ? series : [chain.at(-1)!]).map((task) => {
    const { recurrence_rule: rule, recurrence_start: start, due_date: due } = task;
    const repeats = !!rule && !!start && !!due;
    const left = repeats ? leftOut(rule, start, due) : { start, skipped: [] as PlainDate[] };
    const skipped = new Set(left.skipped);
    return { task, at: chain.indexOf(task), repeats, from: left.start, skipped };
  });
  /** Takes the date of another task out of the series, if it is one of its dates. */
  const skip = (anchor: (typeof anchors)[number], date: PlainDate) => {
    const { recurrence_rule: rule, due_date: due } = anchor.task;
    const probe = { rule: rule!, start: anchor.from!, dueDate: due!, skippedDates: [] };
    if (date !== due && isDateOfSeries({ ...probe, doneBefore: null }, date)) {
      anchor.skipped.add(date);
    }
  };

  for (const [at, member] of chain.entries()) {
    if (anchors.some((anchor) => anchor.task === member)) continue;
    const single = earlier.includes(member);
    const anchor =
      anchors.find(
        (one) => one.at > at && (!single || one.task.recurrence_rule === member.recurrence_rule),
      ) ?? anchors.at(-1)!;
    // One that was trashed after the series is a plain task in the trash.
    const plain = !!member.deleted_at && at > anchors.at(-1)!.at;
    // An open one on the very date of the series is not that date.
    const linked =
      !plain &&
      anchor.repeats &&
      member.due_date &&
      !(single && member.due_date === anchor.task.due_date);
    if (!member.recurrence_rule && !linked) continue;
    await set(client, member.id, {
      ...ruleless,
      ...(linked && { series_id: anchor.task.id, occurrence_date: member.due_date }),
    });
    if (linked) skip(anchor, member.due_date!);
  }
  for (const [index, anchor] of anchors.entries()) {
    if (!anchor.repeats) continue;
    // Two open ones of a chain: a date of both is that of the later one.
    for (const other of anchors.slice(index + 1)) skip(anchor, other.task.due_date!);
    if (anchor.from !== anchor.task.recurrence_start || anchor.skipped.size > 0) {
      await set(client, anchor.task.id, {
        recurrence_start: anchor.from,
        skipped_dates: [...anchor.skipped].sort(),
      });
    }
  }
  return earlier.map((task) => task.id);
}

// Time blocks: the next one of an open task is its time, every other one a task.

type Block = {
  id: string;
  task_id: string;
  starts_at: Date;
  ends_at: Date;
};

type Planned = {
  id: string;
  title: string;
  notes: string;
  status: "open" | "completed";
  priority: string;
  due_date: PlainDate | null;
  due_time: string | null;
  estimate_minutes: number | null;
  project_id: string | null;
  parent_id: string | null;
  recurrence_rule: string | null;
  completed_at: Date | null;
  deleted_at: Date | null;
  trashed_with: string | null;
  parent_status: "open" | "completed" | null;
  parent_completed_at: Date | null;
  parent_rule: string | null;
};

const copyTags = (client: Client, from: string, to: string) =>
  client.query(
    "insert into task_tags (task_id, tag_id) select $2, tag_id from task_tags where task_id = $1",
    [from, to],
  );

/** Returns the task that each block became. */
async function convertBlocks(context: Context) {
  const { client, now, zone, say } = context;
  const blocks = await rows<Block>(
    client,
    "select id, task_id, starts_at, ends_at from time_blocks order by task_id, starts_at, id",
  );
  const byTask = new Map<string, Block[]>();
  for (const block of blocks) {
    byTask.set(block.task_id, [...(byTask.get(block.task_id) ?? []), block]);
  }
  const became: [block: string, task: string][] = [];

  for (const [taskId, own] of byTask) {
    const [task] = await rows<Planned>(
      client,
      `select t.id, t.title, t.notes, t.status, t.priority, t.due_date::text, t.due_time::text,
         t.estimate_minutes, t.project_id, t.parent_id, t.recurrence_rule, t.completed_at,
         t.deleted_at, t.trashed_with, p.status as parent_status,
         p.completed_at as parent_completed_at, p.recurrence_rule as parent_rule
       from tasks t left join tasks p on p.id = t.parent_id where t.id = $1`,
      [taskId],
    );
    const repeats = !!task!.recurrence_rule;
    const next =
      !repeats && task!.status === "open" ? own.find((block) => block.ends_at > now) : undefined;

    for (const block of own) {
      const start = local(block.starts_at, zone);
      const minutes = Math.max(1, minutesBetween(block.starts_at, block.ends_at));
      const times = { due_date: start.date, due_time: start.time, estimate_minutes: minutes };
      if (block === next) {
        const { due_date: due, due_time: time, estimate_minutes: estimate } = task!;
        const lines = [];
        if (due && (due !== start.date || (time && time.slice(0, 5) !== start.time))) {
          lines.push(say.due([context.date(due), time?.slice(0, 5)].filter(Boolean).join(", ")));
        }
        if (estimate && estimate !== minutes) lines.push(say.estimate(estimate));
        await set(client, taskId, {
          ...times,
          ...(lines.length && { notes: withLines(task!.notes, lines) }),
        });
        became.push([block.id, taskId]);
        continue;
      }
      // A block of a series, also of a subtask of one, stands on its own: a
      // subtask of a series comes back with each of its dates.
      const alone = repeats || !!task!.parent_rule;
      const parentId = alone ? null : (task!.parent_id ?? task!.id);
      const closed = task!.parent_id ? task!.parent_status : task!.status;
      const closedAt = task!.parent_id ? task!.parent_completed_at : task!.completed_at;
      let completedAt = block.ends_at <= now ? block.ends_at : null;
      // A completed task leaves nothing open, and has no open subtask.
      if (task!.status === "completed") completedAt ??= task!.completed_at;
      if (!alone && closed === "completed") completedAt ??= closedAt;
      // What is in the trash stays there, and comes back with what took it.
      const own = task!.trashed_with ?? (alone || task!.parent_id ? null : task!.id);
      const cause = !task!.deleted_at || (alone && own === task!.parent_id) ? null : own;
      const id = await insert(context, {
        title: task!.title,
        priority: task!.priority,
        project_id: task!.project_id,
        parent_id: parentId,
        deleted_at: task!.deleted_at,
        trashed_with: cause,
        ...times,
        ...done(completedAt),
      });
      await copyTags(client, taskId, id);
      became.push([block.id, id]);
    }
  }
  return became;
}

// Events: a task with the same ID.

type Times = {
  all_day: boolean;
  starts_at: Date | null;
  ends_at: Date | null;
  timezone: string | null;
  start_date: PlainDate | null;
  end_date: PlainDate | null;
};

type Event = Times & {
  id: string;
  title: string;
  notes: string;
  recurrence_rule: string | null;
  completed_at: Date | null;
  deleted_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
};

type Exception = Omit<Times, "all_day"> & {
  occurrence_date: PlainDate;
  cancelled: boolean;
  title: string | null;
  notes: string | null;
  all_day: boolean | null;
};

/** The columns of a task for these times, the lines for its notes and its end. */
function taskTimes(context: Context, times: Times) {
  const { zone, say } = context;
  if (times.all_day) {
    const end = instantOf(addDays(times.end_date!, 1) ?? times.end_date!, "00:00", zone);
    const last = times.end_date! > times.start_date! ? times.end_date : null;
    const columns = {
      due_date: times.start_date!,
      last_date: last,
      due_time: null,
      estimate_minutes: null,
    };
    return { columns, lines: [] as string[], end };
  }
  const start = local(times.starts_at!, zone);
  const minutes = minutesBetween(times.starts_at!, times.ends_at!);
  const lines = times.timezone === zone ? [] : [say.zone(times.timezone!)];
  if (minutes > maxMinutes) {
    const end = local(times.ends_at!, zone);
    lines.push(say.ended(`${context.date(end.date)}, ${end.time}`));
  }
  const columns = {
    due_date: start.date,
    last_date: null,
    due_time: start.time,
    estimate_minutes: minutes > 0 ? Math.min(minutes, maxMinutes) : null,
  };
  return { columns, lines, end: times.ends_at! };
}

/** When a past one is completed: at its end, else nothing. */
const endedAt = (context: Context, end: Date, allDay: boolean) =>
  (allDay ? end <= instantOf(context.today, "00:00", context.zone) : end <= context.now)
    ? end
    : null;

/** Whether this server can say the dates of the rule. */
function canExpand(rule: string, start: PlainDate) {
  try {
    occurrencesBetween(rule, start, start, start);
    return true;
  } catch {
    return false;
  }
}

/**
 * The rule as counted in dates that are `offset` days later than those from
 * `first`. Null if it cannot say them: no date is then added or lost by keeping
 * the days of the rule.
 */
function shifted(rule: string, first: PlainDate, offset: number): string | null {
  const parsed = parseRule(rule);
  if (!offset) return rule;
  if (!("rule" in parsed)) return null;
  const { frequency, interval, weekdays, monthDay, until } = parsed.rule;
  const moved = addDays(first, offset);
  if (!moved) return null;
  const later = until && (addDays(until, offset) ?? until);
  const next = { ...parsed.rule, until: later };
  if (frequency === "WEEKLY" && weekdays.length > 0) {
    const weekday = ((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const wraps = new Set([weekday, ...weekdays].map((one) => Math.floor((one - 1 + offset) / 7)));
    // Every second week or less often: all days have to stay in one week.
    if (interval > 1 && wraps.size > 1) return null;
    next.weekdays = weekdays.map((one) => ((one - 1 + offset + 7) % 7) + 1).sort((a, b) => a - b);
  }
  if (frequency === "MONTHLY") {
    // Not every month has the days after the 28th.
    const day = Number(first.slice(8));
    const days = [day, monthDay ?? day];
    if (days.some((one) => one > 28 || one + offset < 1 || one + offset > 28)) return null;
    if (monthDay !== null) next.monthDay = monthDay + offset;
  }
  if (frequency === "YEARLY") {
    // Around the end of February the day depends on the year.
    const near = (date: PlainDate) => date.slice(5) >= "02-28" && date.slice(5) <= "03-01";
    if (near(first) || near(moved)) return null;
  }
  return formatRule(next);
}

/**
 * The dates of a series of events. The day and time as a task are those of its
 * next open date in the zone of the user, or else of its last one: they can
 * differ between the dates where only one of the zones changes its clocks.
 */
function seriesOf(context: Context, event: Event, done: ReadonlySet<PlainDate>) {
  const zone = event.all_day ? context.zone : knownZone(event.timezone!, context.zone);
  const from = event.all_day ? null : local(event.starts_at!, zone);
  const to = event.all_day ? null : local(event.ends_at!, zone);
  const first = from?.date ?? event.start_date!;
  const span = daysBetween(first, to?.date ?? event.end_date!);

  /** The times of the occurrence on a date in the zone of the event. */
  const on = (date: PlainDate): Times => {
    const end = addDays(date, span) ?? date;
    if (event.all_day) return { ...event, start_date: date, end_date: end };
    // The first one as it is: it may be in the second of a doubled hour.
    if (date === first) return event;
    const starts = instantOf(date, from!.time, zone);
    let ends = instantOf(end, to!.time, zone);
    if (ends < starts) {
      ends = new Date(starts.getTime() + (event.ends_at!.getTime() - event.starts_at!.getTime()));
    }
    return { ...event, starts_at: starts, ends_at: ends };
  };

  const rule = event.recurrence_rule!;
  const probe: Series = { rule, start: first, dueDate: first, skippedDates: [...done], doneBefore: null };
  const day = event.all_day ? context.today : today(context.now, zone);
  const calculable = canExpand(rule, first);
  const next = calculable
    ? nextDate(probe, runningFrom({ ...probe, spanDays: span }, day))
    : null;
  const ahead =
    next ?? (calculable ? latestDate(probe, first, day, (date) => !done.has(date)) : null);
  const reference = on(ahead ?? first);
  const userDate = (date: PlainDate, times: Times) =>
    event.all_day ? date : local(times.starts_at!, context.zone).date;
  let offset = daysBetween(ahead ?? first, userDate(ahead ?? first, reference));
  let moved = shifted(rule, first, offset);
  // Keeps the days of its zone.
  const kept = moved === null;
  if (moved === null) {
    offset = 0;
    moved = rule;
  }
  const start = addDays(first, offset) ?? first;
  const there = `${context.date(ahead ?? first)}${from ? `, ${from.time}` : ""}`;
  const warning = kept ? [context.say.off(zone, there)] : [];
  return { first, start, offset, on, reference, kept, next, warning, rule: moved };
}

/** What the check expects beside the dates of the exceptions and completions. */
type Made = {
  id: string;
  /** Dates of those that are no task of their own, and those that are no date of the series. */
  noTask: number;
  noSkip: number;
  /** Dates that became a task without being named by the event. */
  extra: number;
};

async function convertEvent(
  context: Context,
  event: Event,
  exceptions: Exception[],
  completions: Map<PlainDate, Date>,
): Promise<Made | undefined> {
  const common = {
    deleted_at: event.deleted_at,
    created_at: event.created_at,
    updated_at: event.updated_at,
  };
  const own = { id: event.id, title: event.title, version: event.version, ...common };

  if (!event.recurrence_rule) {
    const { columns, lines, end } = taskTimes(context, event);
    const ended = endedAt(context, end, event.all_day);
    await insert(context, {
      ...own,
      notes: lines.length ? withLines(event.notes, lines) : event.notes,
      ...columns,
      ...done(event.completed_at ?? ended),
    });
    return;
  }

  const changed = new Map(exceptions.map((one) => [one.occurrence_date, one]));
  const named = [...new Set([...changed.keys(), ...completions.keys()])].sort();
  const series = seriesOf(context, event, new Set(named));
  const { start, offset, on, kept, next, warning, rule } = series;
  const moved = (date: PlainDate) => addDays(date, offset) ?? date;
  const calculable = canExpand(rule, start);
  // The times of the series, as one of its dates says them.
  const usual = taskTimes(context, series.reference);
  const probe: Series = {
    rule,
    start,
    dueDate: start,
    skippedDates: [],
    doneBefore: null,
  };

  const made: Made = { id: event.id, noTask: 0, noSkip: 0, extra: 0 };
  const skipped = new Set<PlainDate>();
  // Dates that become tasks of their own, once the series is there.
  const detached: { date: PlainDate; values: Record<string, unknown> }[] = [];
  for (const date of named) {
    const exception = changed.get(date);
    const isDate = !calculable || isDateOfSeries(probe, moved(date));
    if (isDate) skipped.add(moved(date));
    else made.noSkip += 1;
    if (exception?.cancelled) continue;
    // One that was moved is shown, also if the series no longer has its date.
    if (!isDate && (exception?.all_day ?? null) === null) {
      made.noTask += 1;
      continue;
    }
    const times: Times =
      exception && exception.all_day !== null
        ? { ...(exception as Times), all_day: exception.all_day }
        : on(date);
    const { columns, lines, end } = taskTimes(context, times);
    const notes = exception?.notes ?? event.notes;
    const values = {
      ...common,
      title: exception?.title ?? event.title,
      notes: lines.length ? withLines(notes, lines) : notes,
      ...columns,
      ...done(completions.get(date) ?? endedAt(context, end, times.all_day)),
      series_id: event.id,
      occurrence_date: moved(date),
      // It comes back with the series.
      trashed_with: event.deleted_at ? event.id : null,
    };
    detached.push({ date, values });
  }

  // The series cannot say the real day of its dates: at least the next one that
  // is not over is right, as a task of its own.
  const rest = { ...probe, skippedDates: named };
  let upcoming = kept ? next : null;
  while (upcoming && on(upcoming).ends_at && on(upcoming).ends_at! <= context.now) {
    upcoming = nextDate(rest, addDays(upcoming, 1));
  }
  if (upcoming && !event.deleted_at) {
    const { columns, lines } = taskTimes(context, on(upcoming));
    const values = {
      ...common,
      title: event.title,
      notes: withLines(event.notes, [...lines, ...warning]),
      ...columns,
      ...done(null),
      series_id: event.id,
      occurrence_date: upcoming,
    };
    detached.push({ date: upcoming, values });
    skipped.add(upcoming);
    made.extra = 1;
  }

  const columns = usual.columns;
  const span = columns.last_date ? daysBetween(columns.due_date, columns.last_date) : 0;
  const planned: Series = { ...probe, skippedDates: [...skipped], spanDays: span };
  const running = runningFrom(planned, context.today);
  const open = calculable ? nextDate(planned, running > start ? running : start) : start;
  const yesterday = addDays(context.today, -1)!;
  const last = open ?? latestDate(planned, start, yesterday, (d) => !skipped.has(d)) ?? start;
  let completedAt: Date | null = null;
  if (!open) {
    const { end } = taskTimes(context, on(addDays(last, -offset)!));
    completedAt = end < context.now ? end : context.now;
  }
  await insert(context, {
    ...own,
    notes: usual.lines.length
      ? withLines(event.notes, [...usual.lines, ...warning])
      : event.notes,
    ...columns,
    due_date: last,
    last_date: span ? addDays(last, span) : null,
    recurrence_rule: rule,
    recurrence_start: start,
    skipped_dates: [...skipped].sort(),
    done_before: calculable ? context.today : null,
    ...done(completedAt),
  });
  for (const { date, values } of detached) {
    const id = await insert(context, values);
    await context.client.query(
      "insert into converted_dates (task_id, event_id, occurrence_date) values ($1, $2, $3)",
      [id, event.id, date],
    );
  }
  return made;
}

const eventTimes = `all_day, starts_at, ends_at, timezone, start_date::text, end_date::text`;

async function convertEvents(context: Context) {
  const { client } = context;
  const events = await rows<Event>(
    client,
    `select id, title, notes, ${eventTimes}, recurrence_rule, completed_at, deleted_at,
       version, created_at, updated_at from events order by created_at, id`,
  );
  const made: Made[] = [];
  for (const event of events) {
    const exceptions = await rows<Exception>(
      client,
      `select occurrence_date::text, cancelled, title, notes, ${eventTimes}
       from event_exceptions where event_id = $1 order by occurrence_date`,
      [event.id],
    );
    const completions = await rows<{ date: PlainDate; at: Date }>(
      client,
      `select occurrence_date::text as date, completed_at as at
       from event_completions where event_id = $1`,
      [event.id],
    );
    const series = await convertEvent(
      context,
      event,
      exceptions,
      new Map(completions.map(({ date, at }) => [date, at])),
    );
    if (series) made.push(series);
  }
  return made;
}

/** Its message has counts only. */
class CheckFailed extends Error {}

/** Open repeating tasks outside the trash. */
async function openSeries(client: Client) {
  const [row] = await rows<{ count: number }>(
    client,
    `select count(*)::int as count from tasks
     where recurrence_rule is not null and status = 'open' and deleted_at is null`,
  );
  return row!.count;
}

/**
 * Every event, time block, changed date of a series and repeating task has its
 * counterpart, or nothing is kept. `series` counts the open ones of the tasks.
 */
async function check(
  client: Client,
  became: [string, string][],
  made: Made[],
  series: { before: number; after: number },
) {
  const [missing] = await rows<{ events: number; blocks: number; series: number; dates: number }>(
    client,
    `select
       (select count(*)::int from events e
        where not exists (select 1 from tasks t where t.id = e.id)) as events,
       (select count(*)::int from time_blocks b
        where not exists (
          select 1 from unnest($1::uuid[], $2::uuid[]) as m(block_id, task_id)
          join tasks t on t.id = m.task_id and t.due_date is not null
          where m.block_id = b.id)) as blocks,
       (select count(*)::int from events e
        where e.recurrence_rule is not null and e.deleted_at is null
          and not exists (select 1 from tasks t where t.id = e.id
            and t.recurrence_rule is not null and t.deleted_at is null)) as series,
       (select count(*)::int
        from unnest($3::uuid[], $4::int[], $5::int[], $6::int[])
          as m(id, no_task, no_skip, extra)
        join tasks s on s.id = m.id
        where (select count(*) from tasks t where t.series_id = m.id) <> (
            select count(*) from (
              select occurrence_date from event_exceptions x
              where x.event_id = m.id and not x.cancelled
              union
              select occurrence_date from event_completions c where c.event_id = m.id
              except
              select occurrence_date from event_exceptions x
              where x.event_id = m.id and x.cancelled) d) - m.no_task + m.extra
          or cardinality(s.skipped_dates) <> (
            select count(*) from (
              select occurrence_date from event_exceptions x where x.event_id = m.id
              union
              select occurrence_date from event_completions c where c.event_id = m.id) d)
            - m.no_skip + m.extra) as dates`,
    [
      became.map(([block]) => block),
      became.map(([, task]) => task),
      made.map((one) => one.id),
      made.map((one) => one.noTask),
      made.map((one) => one.noSkip),
      made.map((one) => one.extra),
    ],
  );
  const repeating = Math.abs(series.before - series.after) + missing!.series;
  if (missing!.events || missing!.blocks || missing!.dates || repeating) {
    throw new CheckFailed(
      `Conversion check failed: ${missing!.events} events and ${missing!.blocks} time blocks ` +
        `have no task, ${missing!.dates} series have other dates and ${repeating} repeating ` +
        "tasks are missing. Nothing was changed.",
    );
  }
}

/**
 * The app before this one may still run. What it would write from now on, no one
 * would see, so it is refused. Deleting stays possible.
 */
async function closeOldTables(client: Client) {
  await client.query(`create function refuse_converted_write() returns trigger
    language plpgsql as $$ begin
      raise exception '% is not used any more: update the app to write here', tg_table_name
        using errcode = 'object_not_in_prerequisite_state';
    end $$`);
  for (const table of ["events", "event_exceptions", "event_completions", "time_blocks"]) {
    await client.query(`create trigger ${table}_converted before insert or update on ${table}
      for each row execute function refuse_converted_write()`);
  }
}

async function convert(client: Client) {
  const [marked] = await rows(client, "select 1 from data_conversions where name = $1", [
    conversionName,
  ]);
  if (marked) return;
  await client.query(
    "lock table tasks, events, event_exceptions, event_completions, time_blocks, audit_log in exclusive mode",
  );
  const [user] = await rows<{ timezone: string; locale: string }>(
    client,
    "select timezone, locale from users",
  );
  // The marker is part of the same transaction as the data.
  const [{ now }] = (await rows<{ now: Date }>(
    client,
    `insert into data_conversions (name, last_seq)
     select $1, coalesce(max(seq), 0) from audit_log returning converted_at as now`,
    [conversionName],
  )) as [{ now: Date }];
  const zone = parseTimeZone(user?.timezone) ?? defaultTimeZone;
  const locale = user?.locale === "en" ? "en" : "de";
  const format = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "de-DE", {
    dateStyle: "long",
    timeZone: "UTC",
  });
  const context: Context = {
    client,
    now,
    today: today(now, zone),
    zone,
    say: words[locale],
    date: (day) => format.format(new Date(`${day}T00:00:00Z`)),
    positions: new Map(),
  };
  const before = await openSeries(client);
  const singled = await convertChains(context);
  const became = await convertBlocks(context);
  const [single] = await rows<{ count: number }>(
    client,
    `select count(*)::int as count from tasks where id = any($1::uuid[]) and status = 'open'
     and deleted_at is null and recurrence_rule is null and due_date is not null`,
    [singled],
  );
  const series = { before, after: (await openSeries(client)) + single!.count };
  await check(client, became, await convertEvents(context), series);
  await closeOldTables(client);
}

/** In one transaction, exactly once. On an empty database it only sets the marker. */
export async function convertData(client: Client): Promise<void> {
  await client.query("begin");
  try {
    await client.query("select pg_advisory_xact_lock($1)", [CHANGE_LOCK_ID]);
    await convert(client);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    if (error instanceof CheckFailed) throw error;
    // Any other message can hold values, so only its kind is passed on.
    const { code, constraint, name } = error as Error & Record<string, string>;
    const kind = [code ?? name, constraint].filter(Boolean).join(" ");
    throw new Error(`Data conversion failed (${kind}).`);
  }
}
