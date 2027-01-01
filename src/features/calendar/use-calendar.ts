// The calendar as it is on screen: what the page was rendered with, or what was
// read again since, whichever is newer, with the pending changes. It reads the
// shown days again when they are old, and every minute.
import { useEffect, useRef } from "react";

import { useParticipant } from "@/components/changes/changes-provider";
import { usePlanning, usePlanningParticipant } from "@/features/planning/planning-provider";
import { useTasks } from "@/features/tasks/tasks-provider";
import { useRefresh } from "@/lib/changes/use-refresh";
import { useReloadAt } from "@/lib/changes/use-reload-at";
import type { PlainDate } from "@/lib/format";
import { isUnknown, sessionResumed } from "@/lib/request";

import { markOf, withBlocks, withDue, type TaskMark } from "./blocks";
import { useCalendarContext } from "./calendar-provider";
import { rangeKey, view, type Shown } from "./state";
import type { Range } from "./api";
import type { CalendarSnapshot, DueTaskView } from "./types";

export function useCalendar(
  rendered: CalendarSnapshot,
  /** The day that it is now. */
  today: PlainDate,
  /** The days on screen, if not those that the page was rendered with. */
  range: Range = rendered,
): Shown {
  const { store, past, pending, receive, show, reload, refresh, readSince, fresh } =
    useCalendarContext();
  const { from, to } = range;
  const snapshot = view(
    store,
    rendered,
    pending.map(({ change }) => change),
    { from, to },
    past,
  );

  // Before the reload below, which reads the range that is shown. The zone is that
  // of what is on screen, which may have been read since the page was rendered.
  const { timeZone, missing } = snapshot;
  useEffect(() => {
    receive(rendered, true);
    sessionResumed();
  }, [rendered, receive]);
  useEffect(() => show({ from, to, timeZone }), [from, to, timeZone, show]);

  // Always on arriving, as going back shows a page as it was rendered before.
  // After that, only for days that are missing or old.
  const arrived = useRef(false);
  useEffect(() => {
    if (!arrived.current || missing || !fresh({ from, to })) void reload();
    arrived.current = true;
  }, [reload, fresh, from, to, missing]);

  // After a change of a task, and after an undo, which brings no calendar.
  const { watch, pending: taskChanges, meta } = useTasks();
  useEffect(
    () =>
      watch((change, outcome) => void reload(!!outcome && isUnknown(outcome))),
    [watch, reload],
  );

  // A change of a block brings the calendar with its answer.
  usePlanningParticipant({
    ask: () => ({ range: { from, to } }),
    take: ({ calendar }) => {
      if (calendar) receive(calendar);
      return calendar?.from === from && calendar.to === to;
    },
    // After a change whose answer is unknown.
    reload: () => void reload(true),
  });
  const planning = usePlanning();

  // A block that ends changes what is not planned yet.
  useReloadAt(snapshot.changesAt, reload);
  useParticipant({
    ask: () => ({}),
    take: () => {
      void reload();
      return true;
    },
    reload: () => reload(true),
  });

  useRefresh(refresh, {
    of: rangeKey({ from, to }),
    readAt: () => readSince({ from, to }),
  });

  // At midnight.
  const day = useRef(today);
  useEffect(() => {
    if (day.current === today) return;
    day.current = today;
    void reload();
  }, [today, reload]);

  // Done after these days were read: else a block would show how it was before.
  const since = past.done.filter((entry) => entry.readAt > snapshot.readAt);
  const settled = since.flatMap((entry) => (entry.kind === "task" ? entry.mark : []));
  const marks: TaskMark[] = [
    ...settled,
    ...taskChanges.flatMap(({ change }) => markOf(change) ?? []),
  ];
  // A task that is done or elsewhere is not due on the day that was read.
  const gone = new Set(
    settled.flatMap(({ id, type }) => (type === "reopen" ? [] : id)),
  );
  const open = gone.size
    ? { ...snapshot, tasks: snapshot.tasks.filter(({ id }) => !gone.has(id)) }
    : snapshot;
  const created: DueTaskView[] = [
    ...since.flatMap((entry) => (entry.kind === "made" && !gone.has(entry.task.id) ? entry.task : [])),
    ...taskChanges.flatMap(({ change }) => (change.type === "create" ? change.task : [])),
  ].flatMap(({ id, title, priority, version, projectId, dueDate, dueTime }) => {
    if (!dueDate) return [];
    const project = meta?.projects.find((other) => other.id === projectId);
    const shown = { projectName: project?.name ?? null, projectColor: project?.color ?? null };
    const task = { id, title, priority, version, projectId, dueDate, dueTime };
    return { ...task, ...shown, pending: true };
  });
  const blocks = planning.pending.map(({ change }) => change);
  return withBlocks(withDue(open, created), blocks, marks);
}
