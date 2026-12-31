// What a new entry holds as a task, beside the draft of the event, whose title,
// notes, day, start and "whole day" (no time) it shares. Pure functions.
import { checkBlock } from "@/lib/block-times";
import { maxBlockMinutes } from "@/lib/block-length";
import { instantOf } from "@/lib/due-date";
import { localTimeAt } from "@/lib/time-zone";

import { isDay, type EventDraft } from "./draft";

export type TaskEntry = {
  /** The entry is a task, not an event. */
  selected: boolean;
  /** Empty for the Inbox. */
  projectId: string;
  /** As typed. */
  minutes: string;
  /** The length that the event had when the task got its own. */
  from: string;
  /** Sending it again creates nothing twice. */
  taskId: string;
  blockId: string;
  /** What was sent without getting an answer, and may have been saved. */
  lost: string[];
};

const usualMinutes = 60;

export const newIds = () => ({ taskId: crypto.randomUUID(), blockId: crypto.randomUUID() });

/**
 * The length of the event in minutes, as far as a block can be that long, or
 * `null` if its fields do not say one.
 */
function lengthOf({ allDay, startDate, startTime, endDate, endTime, timeZone }: EventDraft) {
  // While all day the times are kept, and the days say nothing about them.
  const lastDay = allDay ? startDate : endDate;
  if (checkBlock({ day: startDate, time: startTime, minutes: "1" }).length || !isDay(lastDay)) {
    return null;
  }
  if (checkBlock({ day: lastDay, time: endTime, minutes: "1" }).length) return null;
  const length =
    (instantOf(lastDay, endTime, timeZone).getTime() -
      instantOf(startDate, startTime, timeZone).getTime()) /
    60_000;
  return length > 0 ? String(Math.min(length, maxBlockMinutes)) : null;
}

/** The event with the length that was chosen for the task, if one was. */
function withLength(draft: EventDraft, { minutes, from }: TaskEntry): EventDraft {
  const { startDate: day, startTime: time, timeZone } = draft;
  if (draft.allDay || minutes === from || !isDay(day)) return draft;
  if (checkBlock({ day, time, minutes }).length) return draft;
  const end = new Date(instantOf(day, time, timeZone).getTime() + Number(minutes) * 60_000);
  const local = localTimeAt(end, timeZone);
  return { ...draft, endDate: local.slice(0, 10), endTime: local.slice(11) };
}

/** Switches between the two, and keeps what only one of them has. */
export function selectKind(
  draft: EventDraft,
  entry: TaskEntry | undefined,
  selected: boolean,
): { draft: EventDraft; task: TaskEntry } {
  // Without a new length, what was chosen stays.
  const length = lengthOf(draft) ?? entry?.from ?? String(usualMinutes);
  if (!selected) {
    return { draft: withLength(draft, entry!), task: { ...entry!, selected } };
  }
  const minutes = entry && entry.from === length ? entry.minutes : length;
  const task = { projectId: "", lost: [], ...(entry ?? newIds()), selected, minutes, from: length };
  return { draft, task };
}

export type TaskProblem = "title" | "startDate" | "startTime" | "minutes";

/** What stands against saving. */
export function checkTask(draft: EventDraft, { minutes }: TaskEntry): TaskProblem[] {
  const wrong: TaskProblem[] = draft.title.trim() ? [] : ["title"];
  if (!isDay(draft.startDate)) wrong.push("startDate");
  if (draft.allDay) return wrong;
  const block = checkBlock({ day: draft.startDate, time: draft.startTime, minutes });
  if (block.includes("time")) wrong.push("startTime");
  if (block.includes("minutes")) wrong.push("minutes");
  return wrong;
}

export const taskChanged = ({ projectId, minutes, from }: TaskEntry) =>
  projectId !== "" || minutes !== from;
