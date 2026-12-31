// Which due dates and times have passed, as ranges of the wall clock, so that the
// database can compare them without knowing about time zones. The rule is that of
// the task list: a task with a due time is overdue once that instant has passed,
// one without a time after its day. A time that occurs twice is the first one, a
// skipped time moves forward by the length of the gap, as RFC 5545 reads it.
// PostgreSQL would take the second one.

const DAY = 86_400_000;

export type OverdueRange = {
  /** The date of today. A task without a time is overdue if its date is before. */
  today: string;
  /**
   * A task with a time is overdue if its date and time are in one of these:
   * at or after `from` and before `before`, both as `YYYY-MM-DDTHH:MM:SS.sss`.
   */
  times: { from?: string; before: string }[];
};

const iso = (wall: number) => new Date(wall).toISOString().slice(0, 23);

/** Or `null` for a time zone that this runtime does not know. */
export function overdueRange(now: Date, timeZone: string): OverdueRange | null {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    return null;
  }

  // How far the wall clock is ahead of UTC at a whole second.
  const offset = (second: number) => {
    const parts = new Map(format.formatToParts(second).map((part) => [part.type, part.value]));
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.get(type));
    const date = Date.UTC(part("year"), part("month") - 1, part("day"));
    return date + ((part("hour") * 60 + part("minute")) * 60 + part("second")) * 1000 - second;
  };

  const instant = now.getTime();
  const second = Math.floor(instant / 1000) * 1000;
  const today = iso(instant + offset(second)).slice(0, 10);

  // Only a change of the offset near now matters, and there is at most one.
  let low = second - 2 * DAY;
  let high = second + 2 * DAY;
  const before = offset(low);
  const after = offset(high);
  if (before === after) return { today, times: [{ before: iso(instant + before) }] };

  while (high - low > 1000) {
    const middle = low + Math.floor((high - low) / 2000) * 1000;
    if (offset(middle) === before) low = middle;
    else high = middle;
  }
  // `high` is the change. Wall times below `split` are read with the offset from
  // before it, which covers both the repeated and the skipped ones.
  const split = high + Math.max(before, after);
  const times: OverdueRange["times"] = [{ before: iso(Math.min(split, instant + before)) }];
  if (split < instant + after) times.push({ from: iso(split), before: iso(instant + after) });
  return { today, times };
}
