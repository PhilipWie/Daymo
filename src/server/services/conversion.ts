// The history from before events, time blocks and chains of repeating tasks
// became tasks (`db/convert.ts`) can be seen, but not all of it undone.
import { eq } from "drizzle-orm";

import { conversionName } from "../db/convert";
import { dataConversions } from "../db/schema";

import type { Reader } from "./queries";
import type { ChangedItem, Snapshot } from "./snapshot";

/** The last row of the history from before the conversion, 0 without one. */
export async function readConversionSeq(read: Reader): Promise<number> {
  const [marker] = await read
    .select({ lastSeq: dataConversions.lastSeq })
    .from(dataConversions)
    .where(eq(dataConversions.name, conversionName));
  return marker?.lastSeq ?? 0;
}

const repeats = (state: Snapshot | null | undefined) => !!state?.recurrenceRule;

/**
 * Whether the conversion stands against undoing these rows of one change: they
 * are of an event or a time block, or of a task that repeats or did.
 */
export const convertedSince = (
  rows: ChangedItem[],
  seq: number,
  lastSeq: number,
  current: ReadonlyMap<string, Snapshot>,
) =>
  seq <= lastSeq &&
  rows.some(({ kind, id, before, after }) => {
    if (kind === "event" || kind === "time_block") return true;
    if (kind !== "task") return false;
    const now = current.get(id);
    return repeats(before) || repeats(after) || repeats(now) || !!now?.seriesId;
  });
