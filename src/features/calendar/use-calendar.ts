// The calendar as it is on screen: what the page was rendered with, or what was
// read again since, whichever is newer, with the pending changes. It reads the
// shown days again when they are old, and every minute.
import { useEffect, useRef, useState } from "react";

import { useParticipant } from "@/components/changes/changes-provider";
import { usePlanning, usePlanningParticipant } from "@/features/planning/planning-provider";
import { useTasks, type Watcher } from "@/features/tasks/tasks-provider";
import type { TaskView } from "@/features/tasks/types";
import { useRefresh } from "@/lib/changes/use-refresh";
import { useReloadAt } from "@/lib/changes/use-reload-at";
import type { PlainDate } from "@/lib/format";

import { withBlocks, withDue, type TaskMark } from "./blocks";
import { useCalendarContext } from "./calendar-provider";
import { rangeKey, view, type Shown } from "./state";
import type { Range } from "./api";
import type { CalendarSnapshot, DueTaskView } from "./types";

function markOf(change: Parameters<Watcher>[0]): TaskMark | undefined {
  switch (change.type) {
    case "complete":
    case "reopen":
    case "trash":
      return { id: change.id, type: change.type };
    case "postpone":
      return { id: change.id, type: change.type, blocks: change.blocks };
  }
}

export function useCalendar(
  rendered: CalendarSnapshot,
  /** The day that it is now. */
  today: PlainDate,
  /** The days on screen, if not those that the page was rendered with. */
  range: Range = rendered,
): Shown {
  const { store, pending, receive, show, reload, refresh, readSince, fresh } =
    useCalendarContext();
  const { from, to } = range;
  const snapshot = view(
    store,
    rendered,
    pending.map(({ change }) => change),
    { from, to },
  );

  // Before the reload below, which reads the range that is shown. The zone is that
  // of what is on screen, which may have been read since the page was rendered.
  const { timeZone, missing } = snapshot;
  useEffect(() => receive(rendered, true), [rendered, receive]);
  useEffect(() => show({ from, to, timeZone }), [from, to, timeZone, show]);
  const readAt = useRef(snapshot.readAt);
  useEffect(() => {
    readAt.current = snapshot.readAt;
  });

  // Always on arriving, as going back shows a page as it was rendered before.
  // After that, only for days that are missing or old.
  const arrived = useRef(false);
  useEffect(() => {
    if (!arrived.current || missing || !fresh({ from, to })) void reload();
    arrived.current = true;
  }, [reload, fresh, from, to, missing]);

  // After a change of a task, and after an undo, which brings no calendar.
  const { watch, pending: taskChanges, meta } = useTasks();
  // Completed, reopened or trashed, until a newer calendar is read: else a block
  // would go back for a moment.
  const [settled, setSettled] = useState<(TaskMark & { readAt: number })[]>([]);
  // Created with a due date, likewise.
  const [made, setMade] = useState<{ task: TaskView; readAt: number }[]>([]);
  useEffect(
    () =>
      watch((change, outcome) => {
        const found = change && markOf(change);
        if (outcome?.status === "ok" && found) {
          const mark = { ...found, readAt: readAt.current };
          setSettled((all) => [...all.filter((other) => other.id !== mark.id), mark]);
        }
        if (outcome?.status === "ok" && change?.type === "create" && change.task.dueDate) {
          const created = { task: change.task, readAt: readAt.current };
          // One per task, and none that a newer read has made useless.
          setMade((all) => [
            ...all.filter(
              (other) => other.task.id !== change.task.id && other.readAt === created.readAt,
            ),
            created,
          ]);
        }
        void reload();
      }),
    [watch, reload],
  );

  // A change of a block brings the calendar with its answer.
  usePlanningParticipant({
    ask: () => ({ range: { from, to } }),
    take: ({ calendar }) => {
      if (calendar) receive(calendar);
      return calendar?.from === from && calendar.to === to;
    },
    reload: () => void reload(),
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
    reload: () => reload(),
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

  const marks: TaskMark[] = [
    ...settled.filter((mark) => mark.readAt === snapshot.readAt),
    ...taskChanges.flatMap(({ change }) => markOf(change) ?? []),
  ];
  const created: DueTaskView[] = [
    ...made.filter((entry) => entry.readAt === snapshot.readAt).map(({ task }) => task),
    ...taskChanges.flatMap(({ change }) => (change.type === "create" ? change.task : [])),
  ].flatMap(({ id, title, priority, version, projectId, dueDate, dueTime }) => {
    if (!dueDate) return [];
    const project = meta?.projects.find((other) => other.id === projectId);
    const shown = { projectName: project?.name ?? null, projectColor: project?.color ?? null };
    const task = { id, title, priority, version, projectId, dueDate, dueTime };
    return { ...task, ...shown, pending: true };
  });
  const blocks = planning.pending.map(({ change }) => change);
  return withBlocks(withDue(snapshot, created), blocks, marks);
}
