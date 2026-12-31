// The calendar as it is on screen: what the page was rendered with, or what was
// read again since, whichever is newer.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useParticipant } from "@/components/changes/changes-provider";
import { useTasks } from "@/features/tasks/tasks-provider";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { useReload } from "@/lib/changes/use-reload";
import type { PlainDate } from "@/lib/format";
import { newer } from "@/lib/request";

import { loadCalendar } from "./api";
import type { CalendarSnapshot } from "./types";

/** A window that gets the focus again after this long reads again. */
const STALE_AFTER = 60_000;

const sameRange = (a: CalendarSnapshot, b: CalendarSnapshot) => a.from === b.from && a.to === b.to;

export function useCalendar(
  rendered: CalendarSnapshot,
  /** The day that it is now. */
  today: PlainDate,
  /** The address has no date, so it means today. */
  followsToday: boolean,
): CalendarSnapshot {
  const router = useRouter();
  const [loaded, setLoaded] = useState<CalendarSnapshot>();
  const snapshot = loaded && sameRange(loaded, rendered) ? newer(rendered, loaded)! : rendered;

  // The loader is kept from the first time, so what it reads must be a ref.
  const shown = useRef(snapshot);
  useEffect(() => {
    shown.current = snapshot;
  });
  const reload = useReload(async () => {
    const { from, to } = shown.current;
    const next = await loadCalendar(from, to, SEND_TIMEOUT);
    if ("status" in next) return next.status === "signed_out";
    setLoaded((current) =>
      current && sameRange(current, next) ? newer(current, next)! : next,
    );
    return true;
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
      if (Date.now() - shown.current.readAt > STALE_AFTER) void reload();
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
