// What the listings of events and time blocks showed before one kind of entry,
// for a comparison with the conversion. It is the part of those listings that the
// random data needs: no unknown zones, archived projects or limits.
import type { Pool } from "pg";

import { instantOf } from "@/lib/due-date";
import { addDays, daysBetween } from "@/lib/recurrence/dates";
import { occurrencesBetween } from "@/lib/recurrence/expand";
import { localTimeAt } from "@/lib/time-zone";

/** `length` is the minutes of one with a time, else the days after the first one. */
export type Shown = {
  title: string;
  date: string;
  time: string | null;
  length: number | null;
  /** Of a date of a series: its date in the series. */
  named?: string | null;
};

type Times = {
  all_day: boolean | null;
  starts_at: Date | null;
  ends_at: Date | null;
  timezone: string | null;
  start_date: string | null;
  end_date: string | null;
};
type Event = Times & { id: string; title: string; recurrence_rule: string | null };
type Exception = Times & {
  event_id: string;
  date: string;
  cancelled: boolean;
  title: string | null;
};

const columns = "all_day, starts_at, ends_at, timezone, start_date::text, end_date::text";

const local = (at: Date, zone: string) => localTimeAt(at, zone).split("T") as [string, string];

/** The times on a date of a series: the same local times as the first one. */
function occurrence(event: Event, date: string): Times {
  if (event.all_day) {
    const span = daysBetween(event.start_date!, event.end_date!);
    return { ...event, start_date: date, end_date: addDays(date, span)! };
  }
  const zone = event.timezone!;
  const [first, from] = local(event.starts_at!, zone);
  const [last, to] = local(event.ends_at!, zone);
  if (date === first) return event;
  return {
    ...event,
    starts_at: instantOf(date, from, zone),
    ends_at: instantOf(addDays(date, daysBetween(first, last))!, to, zone),
  };
}

function shown(title: string, times: Times, zone: string): Shown {
  if (times.all_day) {
    const length = daysBetween(times.start_date!, times.end_date!);
    return { title, date: times.start_date!, time: null, length };
  }
  const [date, time] = local(times.starts_at!, zone);
  const minutes = (times.ends_at!.getTime() - times.starts_at!.getTime()) / 60_000;
  return { title, date, time, length: minutes || null };
}

/** Every event, occurrence and block of about the days from `from` to `to`. */
export async function oldListing(
  pool: Pool,
  zone: string,
  from: string,
  to: string,
): Promise<Shown[]> {
  const events = await pool.query<Event>(
    `select id, title, recurrence_rule, ${columns} from events where deleted_at is null`,
  );
  const exceptions = await pool.query<Exception>(
    `select event_id, occurrence_date::text as date, cancelled, title, ${columns}
     from event_exceptions`,
  );
  const blocks = await pool.query<{ title: string; starts_at: Date; ends_at: Date }>(
    `select t.title, b.starts_at, b.ends_at from time_blocks b
     join tasks t on t.id = b.task_id where t.deleted_at is null`,
  );

  const found = events.rows.flatMap((event): Shown[] => {
    if (!event.recurrence_rule) return [shown(event.title, event, zone)];
    const own = new Map(
      exceptions.rows.filter((x) => x.event_id === event.id).map((x) => [x.date, x]),
    );
    const start = event.all_day ? event.start_date! : local(event.starts_at!, event.timezone!)[0];
    const dates = new Set(
      occurrencesBetween(event.recurrence_rule, start, addDays(from, -10)!, addDays(to, 10)!),
    );
    // A date may have been moved into the range from anywhere.
    for (const [date, x] of own) if (x.all_day !== null) dates.add(date);
    return [...dates].flatMap((date) => {
      const x = own.get(date);
      if (x?.cancelled) return [];
      const times = x && x.all_day !== null ? x : occurrence(event, date);
      return [{ ...shown(x?.title ?? event.title, times, zone), named: date }];
    });
  });
  for (const block of blocks.rows) {
    const [date, time] = local(block.starts_at, zone);
    const length = (block.ends_at.getTime() - block.starts_at.getTime()) / 60_000;
    found.push({ title: block.title, date, time, length });
  }
  return found;
}
