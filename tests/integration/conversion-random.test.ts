// Random old data with a fixed seed: after the conversion the calendar shows what
// the listings of events and time blocks showed before, but for the differences
// named at `compare`.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";

import { today } from "@/lib/due-date";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { occurrencesBetween } from "@/lib/recurrence/expand";
import type { Database } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import { listCalendarTasks } from "@/server/services/calendar";

import { ui, userId } from "./support/authors";
import { createTestDatabase, withClient } from "./support/database";
import { oldListing, type Shown } from "./support/old-listing";
import { value } from "./support/services";

const USER_ZONE = "Europe/Berlin";
const zones = [
  USER_ZONE,
  USER_ZONE,
  USER_ZONE,
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "Asia/Tokyo",
  "Pacific/Auckland",
];

/** A small generator with a seed, so that a failure can be repeated. */
function random(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  const pick = <T>(list: readonly T[]) => list[int(0, list.length - 1)]!;
  const chance = (p: number) => next() < p;
  return { int, pick, chance };
}

const id = (n: number) => `0198a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const now = new Date();
const day = today(now, USER_ZONE);
const shift = (days: number) => addDays(day, days)!;
const text = (v: unknown) =>
  v === null || v === undefined ? "null" : typeof v === "string" ? `'${v}'` : String(v);
const insert = (table: string, values: Record<string, unknown>) =>
  `insert into ${table} (${Object.keys(values).join(", ")})
   values (${Object.values(values).map(text).join(", ")})`;

// No clock of the zones changes between 05:00 and 23:00.
const hourAt = (r: ReturnType<typeof random>) =>
  `${String(r.int(5, 22)).padStart(2, "0")}:${r.pick(["00", "15", "30"])}`;

function ruleOf(r: ReturnType<typeof random>, first: string) {
  const parts = [`FREQ=${r.pick(["DAILY", "WEEKLY", "WEEKLY", "MONTHLY", "YEARLY"])}`];
  const interval = r.pick([1, 1, 1, 2, 3]);
  if (interval > 1) parts.push(`INTERVAL=${interval}`);
  if (parts[0] === "FREQ=WEEKLY" && r.chance(0.6)) {
    const days = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"].filter(() => r.chance(0.3));
    if (days.length) parts.push(`BYDAY=${days.join(",")}`);
  }
  if (parts[0] === "FREQ=MONTHLY" && r.chance(0.5)) parts.push(`BYMONTHDAY=${r.int(1, 31)}`);
  if (r.chance(0.2)) parts.push(`COUNT=${r.int(1, 40)}`);
  // A series cannot end before it starts.
  else if (r.chance(0.2)) parts.push(`UNTIL=${addDays(first, r.int(0, 400))!.replaceAll("-", "")}`);
  return parts.join(";");
}

/** What the listings say of each event or series, to name the differences. */
type Source = { otherZone: boolean; series: boolean };

function generate(seed: number) {
  const r = random(seed);
  const statements = [
    `insert into users (id, username, password_hash, timezone, locale)
     values ('${userId}', 'demo', 'x', '${USER_ZONE}', 'en')`,
  ];
  const sources = new Map<string, Source>();
  let n = 0;

  for (let index = 0; index < 220; index++) {
    const eventId = id(++n);
    const title = `E${index}`;
    const zone = r.pick(zones);
    const allDay = r.chance(0.25);
    const series = r.chance(0.5);
    const first = shift(series ? r.int(-400, 150) : r.int(-200, 200));
    const span = r.chance(0.15) ? r.int(1, 4) : 0;
    const start = hourAt(r);
    const minutes = r.pick([0, 15, 45, 60, 90, 600]);
    const rule = series ? ruleOf(r, first) : null;
    const deleted = r.chance(0.08) ? now.toISOString() : null;
    sources.set(title, { otherZone: !allDay && zone !== USER_ZONE, series });
    const times = (date: string) =>
      allDay
        ? `true, null, null, null, '${date}', '${addDays(date, span)}'`
        : `false, '${date} ${start}'::timestamp at time zone '${zone}',
           ('${date} ${start}'::timestamp + interval '${minutes} minutes')
             at time zone '${zone}', '${zone}', null, null`;
    statements.push(
      `insert into events (id, calendar_id, title, all_day, starts_at, ends_at, timezone,
         start_date, end_date, recurrence_rule, deleted_at)
       select '${eventId}', id, '${title}', ${times(first)}, ${text(rule)}, ${text(deleted)}
       from calendars limit 1`,
    );
    if (!rule) continue;
    const dates = occurrencesBetween(rule, first, first, shift(200)).slice(-60);
    for (const date of dates) {
      if (r.chance(0.06)) {
        statements.push(
          insert("event_exceptions", {
            event_id: eventId,
            occurrence_date: date,
            cancelled: true,
          }),
        );
      } else if (r.chance(0.04)) {
        sources.set(`${title} moved`, { otherZone: false, series: false });
        const to = addDays(date, r.int(-2, 2))!;
        statements.push(
          `insert into event_exceptions (event_id, occurrence_date, title, all_day, starts_at,
             ends_at, timezone, start_date, end_date)
           values ('${eventId}', '${date}', '${title} moved', ${times(to)})`,
        );
      } else if (r.chance(0.04)) {
        sources.set(`${title} renamed`, { otherZone: !allDay && zone !== USER_ZONE, series: false });
        statements.push(
          insert("event_exceptions", {
            event_id: eventId,
            occurrence_date: date,
            title: `${title} renamed`,
          }),
        );
      } else if (r.chance(0.06)) {
        statements.push(
          insert("event_completions", {
            event_id: eventId,
            occurrence_date: date,
            completed_at: now.toISOString(),
          }),
        );
      }
    }
  }

  /** The own day and time of a task with blocks, which the listing of blocks has not. */
  const own = new Set<string>();
  const parents: string[] = [];
  for (let index = 0; index < 90; index++) {
    const taskId = id(++n);
    const title = `B${index}`;
    const parent = parents.length && r.chance(0.2) ? r.pick(parents) : null;
    const repeats = !parent && r.chance(0.15);
    const completed = !repeats && r.chance(0.2);
    const due = repeats || r.chance(0.3) ? shift(r.int(-100, 100)) : null;
    const time = due && r.chance(0.5) ? hourAt(r) : null;
    if (!parent) parents.push(taskId);
    if (due) own.add(`${title}|${due}|${time}`);
    statements.push(
      insert("tasks", {
        id: taskId,
        title,
        position: index,
        parent_id: parent,
        due_date: due,
        due_time: time,
        status: completed ? "completed" : "open",
        completed_at: completed ? now.toISOString() : null,
        recurrence_rule: repeats ? "FREQ=WEEKLY" : null,
        recurrence_start: repeats ? due : null,
        deleted_at: r.chance(0.08) ? now.toISOString() : null,
      }),
    );
    for (let block = r.int(1, 4); block > 0; block--) {
      const from = `'${shift(r.int(-200, 200))} ${hourAt(r)}'::timestamp at time zone '${USER_ZONE}'`;
      statements.push(
        `insert into time_blocks (id, task_id, starts_at, ends_at)
         values ('${id(++n)}', '${taskId}', ${from},
           ${from} + interval '${r.pick([15, 30, 60, 600, 1440])} minutes')`,
      );
    }
  }
  return { statements, sources, own };
}

async function oldDatabase() {
  const database = await createTestDatabase();
  const before = mkdtempSync(join(tmpdir(), "daymo-migrations-"));
  try {
    cpSync("drizzle", before, { recursive: true });
    const journal = join(before, "meta", "_journal.json");
    const content = JSON.parse(readFileSync(journal, "utf8")) as { entries: { tag: string }[] };
    const at = content.entries.findIndex((entry) => entry.tag === "0019_one_kind");
    content.entries = content.entries.slice(0, at);
    writeFileSync(journal, JSON.stringify(content));
    await withClient(database.url, async (client) => {
      await migrate(drizzle(client), { migrationsFolder: before });
    });
  } finally {
    rmSync(before, { recursive: true });
  }
  return database;
}

const from = shift(-182);
const to = shift(182);
// A listing takes at most 100 days.
const ranges = [0, 1, 2, 3].map((part) => ({
  from: addDays(from, part * 92)!,
  to: part === 3 ? to : addDays(from, part * 92 + 91)!,
}));
// An entry at an edge may be a day off on one side.
const inner = (entry: Shown) => entry.date >= shift(-178) && entry.date <= shift(178);

async function newListing(db: Database, own: Set<string>) {
  const found = new Map<string, Shown>();
  for (const range of ranges) {
    for (const task of value(await listCalendarTasks(ui, range, db))) {
      const time = task.dueTime?.slice(0, 5) ?? null;
      // Not of a time block: a repeating task, which is on all its dates now.
      if (task.title.startsWith("B") && task.repeats) continue;
      const length = time
        ? task.estimateMinutes
        : task.lastDate
          ? daysBetween(task.date, task.lastDate)
          : 0;
      found.set(`${task.id} ${task.date}`, { title: task.title, date: task.date, time, length });
    }
  }
  return [...found.values()].filter(
    (entry) => inner(entry) && !(entry.length === null && own.has(key(entry))),
  );
}

const key = ({ title, date, time }: Shown) => `${title}|${date}|${time}`;
const full = (entry: Shown) => `${entry.date}|${entry.time}|${entry.title}|${entry.length}`;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/**
 * Whether two entries of a series of another zone are the same date: at about the
 * same point in time, or `off` days apart at about the same time.
 */
const near = (off: number) => (a: Shown, b: Shown) => {
  const at = ({ date, time }: Shown) =>
    daysBetween(day, date) * 1440 + (time ? minutesOf(time) : 0);
  const length = Math.abs((a.length ?? 0) - (b.length ?? 0));
  return Math.abs(Math.abs(at(a) - at(b)) - off * 1440) <= 120 && length <= 60;
};

/**
 * For a series whose rule cannot say the shifted days, and which therefore keeps
 * the days of its zone.
 */
const sameNamedDay = (a: Shown, b: Shown) => {
  const minutes = a.time && b.time ? Math.abs(minutesOf(a.time) - minutesOf(b.time)) : 0;
  const length = Math.abs((a.length ?? 0) - (b.length ?? 0));
  return a.named === b.date && Math.min(minutes, 1440 - minutes) <= 120 && length <= 60;
};

/** Pairs two lists in their order, and returns what has no partner. */
function unpaired(
  before: Shown[],
  after: Shown[],
  same: (a: Shown, b: Shown) => boolean,
): [Shown[], Shown[]] {
  const order = (a: Shown, b: Shown) => (full(a) < full(b) ? -1 : 1);
  const [a, b] = [[...before].sort(order), [...after].sort(order)];
  const missing: Shown[] = [];
  const extra: Shown[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (same(a[i]!, b[j]!)) {
      i += 1;
      j += 1;
    } else if (order(a[i]!, b[j]!) < 0) missing.push(a[i++]!);
    else extra.push(b[j++]!);
  }
  return [missing.concat(a.slice(i)), extra.concat(b.slice(j))];
}

/**
 * What only one side has. The differences that are meant:
 * - A series of another zone has one time for all dates, that of its next one,
 *   so others can be an hour or two off where the clocks change. Its dates can
 *   be a day off then, and all of them where the rule cannot say the shifted
 *   days (the end of a month, or days of every second week on both sides of a
 *   Monday).
 * - The own date of a task with time blocks is shown too, now that the calendar
 *   has tasks; a repeating one on all its dates.
 * - An occurrence over the night of a clock change has the length of the others.
 */
function compare(
  before: Shown[],
  after: Shown[],
  sources: Map<string, Source>,
  own: Set<string>,
  kept: Set<string>,
) {
  const titles = new Set([...before, ...after].map((entry) => entry.title));
  // At the edges the counterpart that is a day off is not in the range.
  const within = ({ date }: Shown) => date > shift(-177) && date < shift(177);
  const result = { missing: [] as string[], extra: [] as string[] };
  for (const title of titles) {
    const source = sources.get(title);
    const of = (list: Shown[]) => list.filter((entry) => entry.title === title);
    const exact = (a: Shown, b: Shown) => full(a) === full(b);
    // An occurrence over the night of a clock change has another length.
    const night = (a: Shown, b: Shown) =>
      key(a) === key(b) && Math.abs((a.length ?? 0) - (b.length ?? 0)) === 60;
    const passes = kept.has(title)
      ? [sameNamedDay, exact]
      : !source?.series
        ? [exact]
        : // First those at about the same point in time, then those a day apart.
          source.otherZone
          ? [exact, near(0), near(1)]
          : [exact, night];
    let [missing, extra] = [of(before), of(after)];
    for (const same of passes) [missing, extra] = unpaired(missing, extra, same);
    result.missing.push(...missing.filter(within).map(full));
    result.extra.push(...extra.filter((e) => within(e) && !own.has(key(e))).map(full));
  }
  return result;
}

describe("the conversion of random data", () => {
  // Seeds that found differences, and a few more.
  const seeds = [1, 2, 3, 11, 20, 21, 56, 89];

  it.each(seeds)("shows what was shown before (seed %i)", { timeout: 60_000 }, async (seed) => {
    const { statements, sources, own } = generate(seed);
    const database = await oldDatabase();
    const pool = new Pool({ connectionString: database.url });
    pool.on("error", () => {});
    const db: Database = drizzle(pool, { schema, casing: "snake_case" });
    try {
      await withClient(database.url, async (client) => {
        for (const statement of statements) await client.query(statement);
      });
      const before = (await oldListing(pool, USER_ZONE, from, to)).filter(inner);
      expect(before.length).toBeGreaterThan(500);

      await migrateDatabase(database.url);

      // The series that keep the days of their zone, as their start says.
      const kept = await pool.query(
        `select e.title from events e join tasks t on t.id = e.id
         where not e.all_day and e.recurrence_rule is not null and e.timezone <> '${USER_ZONE}'
           and t.recurrence_start = (e.starts_at at time zone e.timezone)::date`,
      );
      const names = new Set<string>(kept.rows.flatMap((row) => [row.title, `${row.title} renamed`]));
      const after = await newListing(db, own);
      // Their dates that are tasks of their own are on their real days.
      const alone = await pool.query<Shown>(
        `select t.title, t.due_date::text as date, to_char(t.due_time, 'HH24:MI') as time,
           t.estimate_minutes as length
         from tasks t join events e on e.id = t.series_id join tasks s on s.id = e.id
         where not e.all_day and e.timezone <> '${USER_ZONE}' and t.deleted_at is null
           and s.recurrence_start = (e.starts_at at time zone e.timezone)::date`,
      );
      for (const entry of alone.rows.filter(inner)) {
        for (const list of [before, after]) {
          const at = list.findIndex((one) => full(one) === full(entry));
          expect(at, full(entry)).toBeGreaterThanOrEqual(0);
          list.splice(at, 1);
        }
      }
      expect(compare(before, after, sources, own, names)).toEqual({
        missing: [],
        extra: [],
      });
    } finally {
      await pool.end();
      await database.drop();
    }
  });
});
