// The calendar as it is on screen: what the page was rendered with, or what was
// read again since, whichever is newer, with the pending changes.
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { useParticipant } from "@/components/changes/changes-provider";
import { useTasks } from "@/features/tasks/tasks-provider";
import type { PlainDate } from "@/lib/format";

import { useCalendarContext } from "./calendar-provider";
import { view } from "./state";
import type { CalendarSnapshot } from "./types";

/** A window that gets the focus again after this long reads again. */
const STALE_AFTER = 60_000;

export function useCalendar(
  rendered: CalendarSnapshot,
  /** The day that it is now. */
  today: PlainDate,
  /** The address has no date, so it means today. */
  followsToday: boolean,
): CalendarSnapshot {
  const router = useRouter();
  const { store, pending, receive, show, reload } = useCalendarContext();
  const snapshot = view(
    store,
    rendered,
    pending.map(({ change }) => change),
  );

  // Before the reload below, which reads the range that is shown.
  useEffect(() => {
    receive(rendered);
    show(rendered);
  }, [rendered, receive, show]);
  const readAt = useRef(snapshot.readAt);
  useEffect(() => {
    readAt.current = snapshot.readAt;
  });

  // On arriving, as going back shows a page as it was rendered before.
  const { from, to } = rendered;
  useEffect(() => void reload(), [reload, from, to]);

  // After a change of a task, and after an undo, which brings no calendar.
  const { watch } = useTasks();
  useEffect(() => watch(() => void reload()), [watch, reload]);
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

  // At midnight. Without a date, other days may have to be shown.
  const day = useRef(today);
  useEffect(() => {
    if (day.current === today) return;
    day.current = today;
    if (followsToday) router.refresh();
    void reload();
  }, [today, followsToday, router, reload]);

  return snapshot;
}
