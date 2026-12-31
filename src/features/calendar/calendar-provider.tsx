"use client";

// Everything about the calendar that must survive navigation inside the app and
// an ended session: what the server last sent, changes on their way, and the
// dialog with its input. Like the tasks, see `TasksProvider`.
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, useContext, useRef, useState, type ReactNode } from "react";

import { useChanges, useDialogTurn } from "@/components/changes/changes-provider";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { useUnsaved } from "@/lib/changes/unsaved";
import { useReload } from "@/lib/changes/use-reload";
import { isUnknown } from "@/lib/request";
import { defaultTimeZone } from "@/lib/time-zone";

import { loadCalendar, sendChange, type Answer, type Outcome, type Range } from "./api";
import { EventFormDialog } from "./event-form-dialog";
import { changedId, keep, type Change, type Store } from "./state";
import type { CalendarSnapshot } from "./types";
import { useEventEditor, type Command } from "./use-event-editor";

type Pending = { key: number; change: Change };

type Calendar = {
  store: Store;
  /** Changes that the server has not answered yet. */
  pending: Pending[];
  /** For a page that was rendered or read with a snapshot. */
  receive: (snapshot: CalendarSnapshot) => void;
  /** Says which range is on screen, so that answers bring it. */
  show: (snapshot: CalendarSnapshot) => void;
  /** Loads the shown range until the server answers. */
  reload: () => Promise<void>;
  events: ReturnType<typeof useEventEditor>;
};

const Context = createContext<Calendar | null>(null);

export function useCalendarContext(): Calendar {
  const calendar = useContext(Context);
  if (!calendar) throw new Error("No CalendarProvider.");
  return calendar;
}

/** Why a change did not work, as a message key. */
const reasons = {
  offline: "offline",
  timeout: "timeout",
  server_error: "serverError",
  signed_out: "signedOut",
  not_found: "gone",
  invalid: "rejected",
  conflict: "changed",
  ok: "rejected",
} as const;

/** Refusals that have their own words. */
const refusals = [
  "not_recurring",
  "not_an_occurrence",
  "too_many_exceptions",
  "too_much_changed_text",
  "series_too_long",
  "recurrence_ends_before_start",
  "exceptions_without_occurrence",
] as const;

export function CalendarProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Calendar");
  const onLogin = usePathname() === "/login";
  const { report, settle, undoable, announce, quiet, hush, stamp, latestVersion, sendInTurn } =
    useChanges();
  const [{ store, pending }, setData] = useState<{ store: Store; pending: Pending[] }>({
    store: {},
    pending: [],
  });
  // The range on screen, or the last one, and the zone of the user.
  const shown = useRef<Range & { timeZone: string }>(null);

  const [receive] = useState(() => (snapshot: CalendarSnapshot) => {
    setData((data) => {
      const next = keep(data.store, snapshot);
      return next === data.store ? data : { ...data, store: next };
    });
  });
  const [show] = useState(() => ({ from, to, timeZone }: CalendarSnapshot) => {
    shown.current = { from, to, timeZone };
  });
  const reload = useReload(async () => {
    if (!shown.current) return true;
    const next = await loadCalendar(shown.current.from, shown.current.to, SEND_TIMEOUT);
    if ("status" in next) return next.status === "signed_out";
    receive(next);
    return true;
  });

  /** Another range came on screen since the request was made. */
  const movedOn = (snapshot: CalendarSnapshot) =>
    snapshot.from !== shown.current?.from || snapshot.to !== shown.current?.to;

  /** Shows the change at once and sends it in its turn. */
  function send({ change, request, done, late }: Command) {
    const key = stamp();
    setData((data) => ({ ...data, pending: [...data.pending, { key, change }] }));
    const item = changedId(change);
    const succeeded = ({ status }: Outcome) => {
      if (status === "ok") settle(item, key);
    };
    sendInTurn<Answer>({
      item,
      // A change is only made with the calendar on screen before.
      request: (signal) => sendChange(request(), shown.current!, signal),
      done: ({ outcome, snapshot }) => {
        // In one step, so that the calendar never shows the state in between.
        setData((data) => ({
          store: snapshot ? keep(data.store, snapshot) : data.store,
          pending: data.pending.filter((other) => other.key !== key),
        }));
        succeeded(outcome);
        done(outcome);
        // These answers show that the calendar is not as it is on screen.
        const news = ["ok", "conflict", "not_found"].includes(outcome.status);
        const stale = news && (!snapshot || movedOn(snapshot));
        if (isUnknown(outcome) || stale) void reload();
      },
      late: ({ outcome, snapshot }) => {
        succeeded(outcome);
        if (snapshot) receive(snapshot);
        void reload();
        late(outcome);
      },
    });
  }

  const events = useEventEditor({
    send,
    nextKey: stamp,
    latestVersion,
    timeZone: () => shown.current?.timeZone ?? defaultTimeZone,
    announce,
    undoable,
    report: (text, id) => report(text, stamp(), id),
    explain: (outcome, title) => {
      const refused =
        outcome.status === "invalid" && refusals.find((reason) => reason === outcome.reason);
      if (refused) return t(`reason.${refused}`, { title });
      return t(`notice.${reasons[outcome.status]}`, { title });
    },
    hush,
  });

  // The tasks have dialogs too.
  const turn = useDialogTurn("calendar", events.editor?.rank);

  // Leaving the page would lose input and changes that are still on their way.
  useUnsaved(pending.length > 0 || events.unsaved);

  const value: Calendar = {
    store,
    pending,
    receive,
    show,
    reload,
    events: {
      ...events,
      // Without a calendar page before, there is no range to send a change with.
      openNew: (at) => {
        if (!shown.current) return;
        quiet();
        events.openNew(at);
      },
      openEvent: (event, series) => {
        if (!shown.current) return;
        quiet();
        events.openEvent(event, series);
      },
      openChanged: (...args) => {
        quiet();
        events.openChanged(...args);
      },
    },
  };

  return (
    <Context value={value}>
      {children}
      <EventFormDialog events={events} hidden={onLogin || !turn} />
    </Context>
  );
}
