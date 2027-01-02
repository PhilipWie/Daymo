// The dates that a rule leads to, for the form. It only reads.
import { today } from "../../lib/due-date";
import { nextDueDate } from "../../lib/recurrence/expand";
import { getDb, type Database } from "../db/client";

import type { Author } from "./actor";
import { readTimeZone } from "./user-settings";

/** How many dates the form shows. */
const previewed = 3;

export type Preview = { dates: string[] };

/**
 * The dates that would follow an occurrence with `dueDate`, if it were completed
 * now. Fewer than asked for if the series ends.
 */
export async function previewDates(
  by: Author,
  series: { rule: string; start: string; dueDate: string; taskId?: string },
  db: Database = getDb(),
): Promise<Preview> {
  const day = today(new Date(), await readTimeZone(by, db));
  const dates: string[] = [];
  let { dueDate } = series;
  while (dates.length < previewed) {
    const next = nextDueDate({ ...series, dueDate, today: day });
    if (!next) break;
    dates.push(next);
    dueDate = next;
  }
  return { dates };
}
