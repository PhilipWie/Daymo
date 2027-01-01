// What a new entry is stored as, and what only a task has of it, beside the draft
// of the event, whose other fields they share. Pure functions.
import { emptyDraft, type Draft } from "@/features/tasks/draft";
import { instantOf } from "@/lib/due-date";
import { addDays } from "@/lib/recurrence/dates";

import { isDay, type EventDraft } from "./draft";

export type TaskEntry = Pick<
  Draft,
  "projectId" | "priority" | "tags" | "tagText" | "subtasks" | "subtaskText"
> & {
  /** Sending it again creates nothing twice. */
  taskId: string;
  /** What was sent without getting an answer, and may have been saved. */
  lost: string[];
};

export const newEntry = (): TaskEntry => {
  const { projectId, priority, tags, tagText, subtasks, subtaskText } = emptyDraft;
  const typed = { projectId, priority, tags, tagText, subtasks, subtaskText };
  return { ...typed, taskId: crypto.randomUUID(), lost: [] };
};

/** Ends on the next day within 24 hours, which a task says with its estimate. */
export const pastMidnight = ({ allDay, startDate, startTime, endDate, endTime }: EventDraft) =>
  !allDay && isDay(startDate) && endDate === addDays(startDate, 1) && endTime <= startTime;

/** Only an event shows every date that it has. All else is a task. */
export function isEvent(draft: EventDraft): boolean {
  const { repeat, startDate, endDate } = draft;
  if (repeat.mode !== "never") return true;
  return isDay(startDate) && isDay(endDate) && endDate > startDate && !pastMidnight(draft);
}

/** A typed end time. Within a day, one before the start is on the next day. */
export function setEnd(draft: EventDraft, endTime: string): EventDraft {
  const { startDate, startTime, endDate } = draft;
  const within = endDate === startDate || pastMidnight(draft);
  if (!within || !isDay(startDate) || !endTime || !startTime) return { ...draft, endTime };
  const next = endTime < startTime ? (addDays(startDate, 1) ?? startDate) : startDate;
  return { ...draft, endTime, endDate: next };
}

/** The task that the entry is. Its estimate is the time that passes. */
export function taskDraft(draft: EventDraft, entry: TaskEntry): Draft {
  const { title, notes, allDay, startDate, startTime, endDate, endTime, timeZone } = draft;
  const at = (date: string, time: string) => instantOf(date, time, timeZone).getTime();
  const minutes = () => (at(endDate, endTime) - at(startDate, startTime)) / 60_000;
  const { projectId, priority, tags, tagText, subtasks, subtaskText } = entry;
  // While the times are being typed, there may be no length.
  const timed = !allDay && isDay(startDate) && isDay(endDate) && !!startTime && !!endTime;
  return {
    ...emptyDraft,
    title,
    notes,
    dueDate: startDate,
    dueTime: allDay ? "" : startTime,
    estimateMinutes: timed ? String(minutes()) : "",
    projectId,
    priority,
    tags,
    tagText,
    subtasks,
    subtaskText,
  };
}

export const entryChanged = (entry: TaskEntry) =>
  entry.projectId !== "" ||
  entry.priority !== "none" ||
  entry.tags.length > 0 ||
  entry.subtasks.length > 0 ||
  !!entry.tagText.trim() ||
  !!entry.subtaskText.trim();
