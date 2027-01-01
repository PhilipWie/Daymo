// What a new entry is stored as, and what only a task has of it, beside the draft
// of the event, whose other fields they share. Pure functions.
import { emptyDraft, type Draft } from "@/features/tasks/draft";
import { timedInstants } from "@/lib/event-time";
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

/** Ends on the next day by its end time, which a task says with its estimate. */
export const pastMidnight = (draft: EventDraft) => {
  const { allDay, rolled, startDate, startTime, endDate, endTime } = draft;
  const next = isDay(startDate) && endDate === addDays(startDate, 1);
  return !allDay && !!rolled && next && endTime <= startTime;
};

/** Only an event shows every date that it has. All else is a task. */
export function isEvent(draft: EventDraft): boolean {
  const { repeat, startDate, endDate } = draft;
  if (repeat.mode !== "never") return true;
  return isDay(startDate) && isDay(endDate) && endDate > startDate && !pastMidnight(draft);
}

/**
 * A typed end time. Within a day, one before the start is on the next day, and
 * a later one takes that back. A last day that was chosen stays, as does every
 * day while the time is empty.
 */
export function setEnd(draft: EventDraft, endTime: string): EventDraft {
  const { startDate, startTime, endDate, rolled } = draft;
  const within = rolled || endDate === startDate;
  if (!within || !isDay(startDate) || !endTime || !startTime) return { ...draft, endTime };
  const next = endTime < startTime ? addDays(startDate, 1) : null;
  return { ...draft, endTime, endDate: next ?? startDate, rolled: !!next };
}

/** The task that the entry is. Its estimate is the time that passes. */
export function taskDraft(draft: EventDraft, entry: TaskEntry): Draft {
  const { title, notes, allDay, startDate, startTime, endDate, endTime, timeZone } = draft;
  const minutes = () => {
    const start = `${startDate}T${startTime}`;
    const end = `${endDate}T${endTime}`;
    const found = timedInstants({ start, end }, null, timeZone);
    const elapsed = found ? found.endsAt.getTime() - found.startsAt.getTime() : 0;
    // In the hour that a clock change skips, the times can meet or turn around.
    // The length is then what they say, as for events.
    return (elapsed > 0 ? elapsed : Date.parse(`${end}Z`) - Date.parse(`${start}Z`)) / 60_000;
  };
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
