// The input of the form of a time block. Pure functions.
import type { BlockDraft } from "@/lib/block-times";
import { today } from "@/lib/due-date";
import type { PlainDate } from "@/lib/format";
import { suggestedBlockMinutes } from "@/lib/block-length";
import { addDays } from "@/lib/recurrence/dates";
import { localTimeAt } from "@/lib/time-zone";

/** Where the form was opened from: a day, and a minute of it. */
export type PlanAt = { day?: PlainDate; minute?: number };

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

export { blockDraft, blockTimes, checkBlock, type BlockDraft, type BlockField } from "@/lib/block-times";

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

export const sameDraft = (a: BlockDraft, b: BlockDraft) =>
  a.day === b.day && a.time === b.time && Number(a.minutes) === Number(b.minutes);
