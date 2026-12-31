// The dates that a rule leads to, for the form. It only reads.
import { today } from "../../lib/due-date";
import { nextDueDate } from "../../lib/recurrence/expand";
import { getDb, type Database } from "../db/client";

import { readTimeZone } from "./user-settings";

/** How many dates the form shows. */
const previewed = 3;

/**
 * The dates that would follow an occurrence with `dueDate`, if it were completed
 * now. Fewer than asked for if the series ends.
 */
export async function previewDates(
  series: { rule: string; start: string; dueDate: string },
  db: Database = getDb(),
): Promise<string[]> {
  const day = today(new Date(), await readTimeZone(db));
  const dates: string[] = [];
  let { dueDate } = series;
  while (dates.length < previewed) {
    const next = nextDueDate({ ...series, dueDate, today: day });
    if (!next) break;
    dates.push(next);
    dueDate = next;
  }
  return dates;
}
