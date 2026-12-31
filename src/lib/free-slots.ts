// The free time between what is busy, within the working hours of some days.
// Pure. All points in time are instants, so the lengths are real minutes, also on
// days with a clock change.
import { instantOf } from "./due-date";
import type { PlainDate } from "./format";
import { addDays, lastDate } from "./recurrence/dates";
import { localTimeAt } from "./time-zone";

export type Interval = { start: Date; end: Date };
export type Slot = Interval & { minutes: number };

// A slot of today starts on one of these.
const STEP = 5 * 60_000;

/**
 * As `instantOf`, but a time that the day skips is the moment of the change, so
 * that no slot reaches beyond the working hours.
 */
function boundAt(date: PlainDate, time: string, timeZone: string): number {
  const wanted = `${date}T${time}`;
  let instant = instantOf(date, time, timeZone).getTime();
  while (localTimeAt(new Date(instant - 60_000), timeZone) > wanted) instant -= 60_000;
  return instant;
}

/** `workEnd` may be `24:00`, the end of the day. */
export function freeSlots({
  days,
  timeZone,
  workStart,
  workEnd,
  minMinutes,
  busy,
  now,
}: {
  days: PlainDate[];
  timeZone: string;
  workStart: string;
  workEnd: string;
  minMinutes: number;
  busy: Interval[];
  now: Date;
}): Slot[] {
  const earliest = Math.ceil(now.getTime() / STEP) * STEP;
  // What overlaps needs no merging: the cursor below only moves forward.
  const taken = busy
    .map(({ start, end }) => ({ start: start.getTime(), end: end.getTime() }))
    // Without a length it takes no time.
    .filter(({ start, end }) => end > start)
    .sort((a, b) => a.start - b.start);
  const at = (day: PlainDate, time: string) =>
    time === "24:00"
      ? boundAt(addDays(day, 1) ?? lastDate, "00:00", timeZone)
      : boundAt(day, time, timeZone);

  return days.flatMap((day) => {
    const slots: Slot[] = [];
    const last = at(day, workEnd);
    let free = Math.max(at(day, workStart), earliest);
    const until = (end: number) => {
      const minutes = Math.floor((end - free) / 60_000);
      if (minutes >= minMinutes) {
        slots.push({ start: new Date(free), end: new Date(end), minutes });
      }
    };
    for (const { start, end } of taken) {
      if (start >= last) break;
      if (end <= free) continue;
      until(start);
      free = end;
    }
    until(last);
    return slots;
  });
}
