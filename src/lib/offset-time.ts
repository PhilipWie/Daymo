// A time with an offset, as answers give it, as the local time that the services
// take. Without database access.
import { instantOf } from "./due-date";
import { eventYears } from "./event-input";
import { localTimeAt } from "./time-zone";

const withOffset = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::(\d\d)(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

export type LocalTime =
  | { value: string; problem?: never }
  /**
   * `seconds`: it is not on a full minute. `repeated`: the clock of the zone shows
   * this time twice, and the local time would mean the first one.
   */
  | { problem: "seconds" | "repeated" };

/**
 * `YYYY-MM-DDTHH:MM` in `timeZone` of a time with an offset. Anything else comes
 * back as it is, for the schema of the service to judge.
 */
export function localTimeOf(text: string, timeZone: string): LocalTime {
  const [, wall, seconds = "00", fraction = "", offset] = withOffset.exec(text) ?? [];
  if (!wall) return { value: text };
  // The schema refuses it by name, and the calculation below is not made for it.
  const year = Number(wall.slice(0, 4));
  if (year < eventYears.first || year > eventYears.last) return { value: text };
  const instant = new Date(`${wall}:00${offset}`);
  // `Date` rolls a day such as 30 February over into the next month.
  const written = new Date(`${wall}:00Z`);
  if (Number.isNaN(instant.getTime()) || Number.isNaN(written.getTime())) return { value: text };
  if (written.toISOString().slice(0, 16) !== wall) return { value: text };
  if (seconds !== "00" || Number(fraction) !== 0) return { problem: "seconds" };
  const local = localTimeAt(instant, timeZone);
  const back = instantOf(local.slice(0, 10), local.slice(11), timeZone);
  return back.getTime() === instant.getTime() ? { value: local } : { problem: "repeated" };
}
