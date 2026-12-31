// The input of a time block and the points in time of it. Imported by the forms
// of blocks and of new entries of the calendar.
import { maxBlockMinutes } from "./block-length";
import { instantOf } from "./due-date";
import type { PlainDate } from "./format";
import { localTimeAt } from "./time-zone";

/** `minutes` as typed. */
export type BlockDraft = { day: PlainDate; time: string; minutes: string };
export type BlockField = keyof BlockDraft;

type Times = { startsAt: string; endsAt: string };

export function blockDraft({ startsAt, endsAt }: Times, timeZone: string): BlockDraft {
  const local = localTimeAt(new Date(startsAt), timeZone);
  const minutes = Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60_000);
  return { day: local.slice(0, 10), time: local.slice(11), minutes: String(minutes) };
}

/** The fields that cannot be sent. */
export function checkBlock({ day, time, minutes }: BlockDraft): BlockField[] {
  const wrong: BlockField[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) wrong.push("day");
  if (!/^\d{2}:\d{2}$/.test(time)) wrong.push("time");
  const length = Number(minutes);
  if (!Number.isInteger(length) || length < 1 || length > maxBlockMinutes) wrong.push("minutes");
  return wrong;
}

/**
 * The points in time of the input, or null if it cannot be sent. A start that
 * the block has already keeps its instant, as on the server.
 */
export function blockTimes(
  draft: BlockDraft,
  timeZone: string,
  present?: Times | null,
): Times | null {
  if (checkBlock(draft).length > 0) return null;
  const before = present && blockDraft(present, timeZone);
  const startsAt =
    before && before.day === draft.day && before.time === draft.time
      ? new Date(present.startsAt)
      : instantOf(draft.day, draft.time, timeZone);
  const endsAt = new Date(startsAt.getTime() + Number(draft.minutes) * 60_000);
  return { startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() };
}
