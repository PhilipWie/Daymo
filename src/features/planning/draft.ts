// The input of the form of a time block. Pure functions.
import { instantOf, today } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { suggestedBlockMinutes, maxBlockMinutes } from "@/lib/block-length";
import { addDays } from "@/lib/recurrence/dates";
import { localTimeAt } from "@/lib/time-zone";

/** `minutes` as typed. */
export type BlockDraft = { day: string; time: string; minutes: string };
export type BlockField = keyof BlockDraft;

/** Where the form was opened from: a day, and a minute of it. */
export type PlanAt = { day?: PlainDate; minute?: number };

type Times = { startsAt: string; endsAt: string };

const pad = (value: number) => String(value).padStart(2, "0");
const timeText = (minute: number) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

/** The next full half hour after now, maybe of the next day. */
function nextHalfHour(now: Date, timeZone: string): { day: PlainDate; time: string } {
  const local = localTimeAt(now, timeZone);
  const day = local.slice(0, 10);
  const minute = Number(local.slice(11, 13)) * 60 + Number(local.slice(14));
  const next = (Math.floor(minute / 30) + 1) * 30;
  if (next < 24 * 60) return { day, time: timeText(next) };
  return { day: addDays(day, 1) ?? day, time: "00:00" };
}

export function newBlockDraft(
  estimateMinutes: number | null | undefined,
  timeZone: string,
  at: PlanAt = {},
  now = new Date(),
): BlockDraft {
  const minutes = String(suggestedBlockMinutes(estimateMinutes));
  const next = nextHalfHour(now, timeZone);
  if (at.minute !== undefined) {
    return { day: at.day ?? next.day, time: timeText(at.minute), minutes };
  }
  if (!at.day || at.day === today(now, timeZone)) return { ...next, minutes };
  // Another day has no "now".
  return { day: at.day, time: "09:00", minutes };
}

export function blockDraft({ startsAt, endsAt }: Times, timeZone: string): BlockDraft {
  const local = localTimeAt(new Date(startsAt), timeZone);
  const minutes = Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60_000);
  return { day: local.slice(0, 10), time: local.slice(11), minutes: String(minutes) };
}

export const sameDraft = (a: BlockDraft, b: BlockDraft) =>
  a.day === b.day && a.time === b.time && Number(a.minutes) === Number(b.minutes);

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
