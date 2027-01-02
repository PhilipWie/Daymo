// Where the focus time of a week or a month went. Sums only, calculated from the
// timestamps of the completed focus sessions. Of the pauses only their sum is
// stored, so the time that counts is spread evenly from the start to the end.
import { instantOf, today } from "./due-date";
import { elapsedSeconds, type FocusClock, type FocusKind, type ListedSessionView } from "./focus";
import type { PlainDate } from "./format";
import { addDays, daysBetween, isoWeekday } from "./recurrence/dates";
import { localTimeAt } from "./time-zone";

export const focusPeriods = ["this_week", "last_week", "this_month", "last_month"] as const;
export type FocusPeriod = (typeof focusPeriods)[number];

/** A session as the calculation needs it. Only completed focus sessions count. */
export type StatSession = FocusClock & {
  kind: FocusKind;
  /** Null without a task, and for a task in the trash. */
  projectId: string | null;
  projectName: string | null;
  projectColor: string | null;
};

export type ProjectSum = {
  id: string | null;
  name: string | null;
  color: string | null;
  seconds: number;
};

export type FocusSums = {
  total: number;
  /** Every day of the period. */
  days: { date: PlainDate; seconds: number }[];
  /** The longest first. */
  projects: ProjectSum[];
  /** Seconds by weekday, Monday first, and by hour of the day. */
  hours: number[][];
  sessions: number;
  average: number;
  endedEarly: number;
  /** The period before, up to the same point if this one is not over. */
  previous: number;
};

export type FocusStats = FocusSums & {
  period: FocusPeriod;
  /** The period is not over. */
  running: boolean;
  /** The last day of the period before that is counted. */
  comparedTo: PlainDate;
};

/** As `/api/focus` answers, with the sessions of the period by start. */
export type FocusStatsView = FocusStats & { list: ListedSessionView[] };

const monthStart = (date: PlainDate) => `${date.slice(0, 7)}-01`;

/** The days of a week from Monday, or of a month, that `date` is in. */
function daysAround(date: PlainDate, month: boolean) {
  const from = month ? monthStart(date) : addDays(date, 1 - isoWeekday(date))!;
  const to = month ? addDays(monthStart(addDays(from, 31)!), -1)! : addDays(from, 6)!;
  return { from, to };
}

/** The days of a period and of the one before, and where both are cut. */
export function periodRange(period: FocusPeriod, now: Date, timeZone: string) {
  const month = period.endsWith("month");
  const running = period.startsWith("this");
  const local = today(now, timeZone);
  const present = daysAround(local, month);
  const shown = running ? present : daysAround(addDays(present.from, -1)!, month);
  const before = daysAround(addDays(shown.from, -1)!, month);
  const startOf = (date: PlainDate) => instantOf(date, "00:00", timeZone).getTime();
  const endOf = (date: PlainDate) => startOf(addDays(date, 1)!);

  let comparedTo = before.to;
  let cut = endOf(before.to);
  if (running) {
    // The same weekday, or the same day of the month if that one is long enough.
    const same = addDays(before.from, daysBetween(shown.from, local))!;
    if (same <= before.to) {
      comparedTo = same;
      cut = instantOf(same, localTimeAt(now, timeZone).slice(11), timeZone).getTime();
    }
  }
  return {
    ...shown,
    running,
    comparedTo,
    start: startOf(shown.from),
    end: endOf(shown.to),
    previousStart: startOf(before.from),
    previousEnd: cut,
  };
}

/** Every zone is a whole number of these away from UTC, so hours start on them. */
const STEP = 15 * 60_000;

/** The seconds of a session that lie before an instant, in whole seconds. */
function secondsBefore(session: StatSession) {
  const start = new Date(session.startedAt).getTime();
  const end = new Date(session.endedAt!).getTime();
  const net = elapsedSeconds(session, session.endedAt!);
  // Rounded down from the start on, so that the parts always add up to the whole.
  const before = (instant: number) =>
    end > start
      ? Math.floor((net * Math.min(Math.max(instant - start, 0), end - start)) / (end - start))
      : 0;
  return { start, end, net, before };
}

export function sumFocus(
  sessions: StatSession[],
  period: FocusPeriod,
  now: Date,
  timeZone: string,
): FocusStats {
  const range = periodRange(period, now, timeZone);
  const days = new Map<PlainDate, number>();
  for (let date = range.from; date <= range.to; date = addDays(date, 1)!) days.set(date, 0);
  const hours = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  const projects = new Map<string | null, ProjectSum>();
  let total = 0;
  let previous = 0;
  let count = 0;
  let endedEarly = 0;

  for (const session of sessions) {
    if (session.kind !== "focus" || session.status !== "completed") continue;
    const { start, end, net, before } = secondsBefore(session);
    previous += before(range.previousEnd) - before(range.previousStart);
    if (start >= range.end || Math.max(end, start + 1) <= range.start) continue;
    count++;
    // A second is left for the clock, which the session was planned by.
    if (net < session.plannedSeconds - 1) endedEarly++;

    const id = session.projectId;
    const project = projects.get(id) ?? {
      id,
      name: session.projectName,
      color: session.projectColor,
      seconds: 0,
    };
    const stop = Math.min(end, range.end);
    for (let from = Math.max(start, range.start); from < stop; ) {
      const to = Math.min((Math.floor(from / STEP) + 1) * STEP, stop);
      const seconds = before(to) - before(from);
      const local = localTimeAt(new Date(from), timeZone);
      const date = local.slice(0, 10);
      days.set(date, days.get(date)! + seconds);
      hours[isoWeekday(date) - 1]![Number(local.slice(11, 13))]! += seconds;
      project.seconds += seconds;
      total += seconds;
      from = to;
    }
    if (project.seconds > 0) projects.set(id, project);
  }

  return {
    period,
    running: range.running,
    comparedTo: range.comparedTo,
    total,
    days: [...days].map(([date, seconds]) => ({ date, seconds })),
    projects: [...projects.values()].sort((a, b) => b.seconds - a.seconds),
    hours,
    sessions: count,
    average: count ? Math.floor(total / count) : 0,
    endedEarly,
    previous,
  };
}

/** The hours that the grid shows: all used ones, at least from 8 to 20. */
export function shownHours(hours: number[][]): number[] {
  const used = [...Array(24).keys()].filter((hour) => hours.some((day) => day[hour]! > 0));
  const first = Math.min(8, ...used);
  const last = Math.max(20, ...used);
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

/** The two neighbouring hours with the most time. Null without any. */
export function busiestHours(hours: number[][]): { from: number; to: number } | null {
  const sums = Array.from({ length: 24 }, (_, hour) =>
    hours.reduce((sum, day) => sum + day[hour]!, 0),
  );
  let best = 0;
  for (let hour = 1; hour < 23; hour++) {
    const more = sums[hour]! + sums[hour + 1]! - sums[best]! - sums[best + 1]!;
    // Of two equal pairs the one that begins with more.
    if (more > 0 || (more === 0 && sums[hour]! > sums[best]!)) best = hour;
  }
  return sums[best]! + sums[best + 1]! > 0 ? { from: best, to: best + 2 } : null;
}
