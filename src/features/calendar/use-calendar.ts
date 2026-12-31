// The calendar as it is on screen: what the page was rendered with, or what was
// read again since, whichever is newer, with the pending changes.
import { useEffect, useRef, useState } from "react";

import { useParticipant } from "@/components/changes/changes-provider";
import { usePlanning, usePlanningParticipant } from "@/features/planning/planning-provider";
import { useTasks } from "@/features/tasks/tasks-provider";
import type { PlainDate } from "@/lib/format";

import { withBlocks, type TaskMark } from "./blocks";
import { useCalendarContext } from "./calendar-provider";
import { view } from "./state";
import type { CalendarSnapshot } from "./types";

/** A window that gets the focus again after this long reads again. */
const STALE_AFTER = 60_000;

export function useCalendar(
  rendered: CalendarSnapshot,
  /** The day that it is now. */
  today: PlainDate,
  now: number,
): CalendarSnapshot {
  const { store, pending, receive, show, reload } = useCalendarContext();
  const snapshot = view(
    store,
    rendered,
    pending.map(({ change }) => change),
  );

  // Before the reload below, which reads the range that is shown. The zone is that
  // of what is on screen, which may have been read since the page was rendered.
  const { timeZone } = snapshot;
  useEffect(() => {
    receive(rendered);
    show({ ...rendered, timeZone });
  }, [rendered, timeZone, receive, show]);
  const readAt = useRef(snapshot.readAt);
  useEffect(() => {
    readAt.current = snapshot.readAt;
  });

  // On arriving, as going back shows a page as it was rendered before.
  const { from, to } = rendered;
  useEffect(() => void reload(), [reload, from, to]);

  // After a change of a task, and after an undo, which brings no calendar.
  const { watch, pending: taskChanges } = useTasks();
  // Completed or reopened, until a newer calendar is read: else the check box of
  // a block would go back for a moment.
  const [settled, setSettled] = useState<(TaskMark & { readAt: number })[]>([]);
  useEffect(
    () =>
      watch((change, outcome) => {
        const type = change?.type;
        if (outcome?.status === "ok" && (type === "complete" || type === "reopen")) {
          const mark = { id: (change as { id: string }).id, type, readAt: readAt.current };
          setSettled((all) => [...all.filter((other) => other.id !== mark.id), mark]);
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
  const passed = useRef<string>(undefined);
  const { changesAt } = snapshot;
  useEffect(() => {
    if (!changesAt || passed.current === changesAt || now < Date.parse(changesAt)) return;
    passed.current = changesAt;
    void reload();
  }, [changesAt, now, reload]);
  useParticipant({
    ask: () => ({}),
    take: () => {
      void reload();
      return true;
    },
    reload: () => reload(),
  });

  useEffect(() => {
    const again = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - readAt.current > STALE_AFTER) void reload();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [reload]);

  // At midnight.
  const day = useRef(today);
  useEffect(() => {
    if (day.current === today) return;
    day.current = today;
    void reload();
  }, [today, reload]);

  const marks: TaskMark[] = [
    ...settled.filter((mark) => mark.readAt === snapshot.readAt),
    ...taskChanges.flatMap(({ change }) =>
      change.type === "complete" || change.type === "reopen" || change.type === "trash"
        ? { type: change.type, id: change.id }
        : [],
    ),
  ];
  return withBlocks(snapshot, planning.pending.map(({ change }) => change), marks);
}
