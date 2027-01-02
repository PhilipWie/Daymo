// The calendar as it is on screen: what the page was rendered with, or what was
// read again since, whichever is newer, with the pending changes. It reads the
// shown days again when they are old, and every minute.
import { useEffect, useRef } from "react";

import { useParticipant } from "@/components/changes/changes-provider";
import { useTasks } from "@/features/tasks/tasks-provider";
import { useRefresh } from "@/lib/changes/use-refresh";
import type { PlainDate } from "@/lib/format";
import { isUnknown, sessionResumed } from "@/lib/request";

import type { Range } from "./api";
import { useCalendarContext } from "./calendar-provider";
import { rangeKey, view, type Shown } from "./state";
import type { CalendarSnapshot } from "./types";

export function useCalendar(
  rendered: CalendarSnapshot,
  /** The day that it is now. */
  today: PlainDate,
  /** The days on screen, if not those that the page was rendered with. */
  range: Range = rendered,
): Shown {
  const { store, past, receive, show, reload, refresh, readSince, fresh } = useCalendarContext();
  const { watch, pending, meta } = useTasks();
  const { from, to } = range;
  const snapshot = view(
    store,
    rendered,
    pending.map(({ change }) => change),
    { from, to },
    past,
    meta?.projects,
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
  useEffect(
    () =>
      watch((change, outcome) => void reload(!!outcome && isUnknown(outcome))),
    [watch, reload],
  );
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

  return snapshot;
}
