"use client";

// Everything about the calendar that must survive navigation inside the app and
// an ended session: what the server last sent, changes on their way, and the
// dialog with its input. Like the tasks, see `TasksProvider`.
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useChanges, useDialogTurn } from "@/components/changes/changes-provider";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { useUnsaved } from "@/lib/changes/unsaved";
import { useReload } from "@/lib/changes/use-reload";
import { isUnknown, watchWrites } from "@/lib/request";
import { defaultTimeZone } from "@/lib/time-zone";

import { loadCalendar, sendChange, type Answer, type Outcome, type Range } from "./api";
import { EventFormDialog } from "./event-form-dialog";
import {
  changedId,
  covers,
  isFresh,
  keep,
  lastRead,
  rangeKey,
  type Change,
  type Read,
  type Store,
} from "./state";
import type { CalendarSnapshot } from "./types";
import { useEventEditor, type Command } from "./use-event-editor";

type Pending = { key: number; change: Change };

/** Why the shown days could not be read. */
type Problem = { key: string; signedOut: boolean };

type Calendar = {
  store: Store;
  /** Changes that the server has not answered yet. */
  pending: Pending[];
  /**
   * For a page that was rendered or read with a snapshot. `rendered` if it may
   * be old, as that of a page that back brings again.
   */
  receive: (snapshot: CalendarSnapshot, rendered?: boolean) => void;
  /** Says which range is on screen, so that answers bring it. */
  show: (range: Range & { timeZone: string }) => void;
  /** Loads the shown range until the server answers. */
  reload: () => Promise<void>;
  /** Loads the shown range once. */
  refresh: () => Promise<unknown>;
  problem: Problem | null;
  /** When these days were read last, and nothing was changed here since. */
  readSince: (range: Range) => number | undefined;
  fresh: (range: Range) => boolean;
  /** Reads those that are not fresh, one after the other. Replaces those before. */
  readAhead: (ranges: Range[]) => Promise<void>;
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

  const [problem, setProblem] = useState<Problem | null>(null);
  const [memory] = useState(() => {
    const reads = new Map<string, Read>();
    // Counts the changes made here, and the ends of the session.
    let changes = 0;
    let sessions = 0;
    let waiting: Range[] = [];
    let reading = false;

    const mark = (snapshot: CalendarSnapshot) => {
      const { from, to, tooMany } = snapshot;
      reads.set(rangeKey(snapshot), { from, to, tooMany, at: Date.now() });
    };
    const put = (snapshot: CalendarSnapshot) =>
      setData((data) => {
        const next = keep(data.store, snapshot);
        return next === data.store ? data : { ...data, store: next };
      });
    /**
     * For the end of the session: nothing of it stays. While its days are still
     * on screen, until the login, `onScreen` stays.
     */
    function forget(onScreen?: Range) {
      reads.clear();
      waiting = [];
      setData((data) => {
        const all = Object.entries(data.store);
        const left = all.filter(([, kept]) => onScreen && covers(kept, onScreen));
        return left.length === all.length ? data : { ...data, store: Object.fromEntries(left) };
      });
    }
    async function read(range: Range) {
      const { from, to } = range;
      const before = { changes, sessions };
      const next = await loadCalendar(from, to, SEND_TIMEOUT);
      // Of a session that has ended in between.
      if (before.sessions !== sessions) return "signed_out";
      if ("status" in next) {
        if (next.status === "signed_out") forget(shown.current ?? undefined);
        return next.status;
      }
      put(next);
      // Read before a change that was made since, it counts as old.
      if (before.changes === changes) mark(next);
      return "ok";
    }
    const readSince = (range: Range) => lastRead(reads.values(), range);
    const fresh = (range: Range) => isFresh(reads.values(), range, Date.now());

    return {
      read,
      /** At the login. Also what is still being read is not wanted. */
      end() {
        sessions++;
        forget();
      },
      readSince,
      fresh,
      /** What was read before a change can be out of date. */
      age() {
        changes++;
        reads.clear();
      },
      receive(snapshot: CalendarSnapshot, rendered?: boolean) {
        put(snapshot);
        if (!rendered) mark(snapshot);
      },
      async readAhead(ranges: Range[]) {
        waiting = [...ranges];
        if (reading) return;
        reading = true;
        while (waiting.length && document.visibilityState === "visible") {
          const range = waiting.shift()!;
          // Offline or signed out, the others would fail too.
          if (!fresh(range) && (await read(range)) !== "ok") break;
        }
        waiting = [];
        reading = false;
      },
    };
  });
  const { receive, readSince, fresh, readAhead } = memory;
  useEffect(() => watchWrites(memory.age), [memory]);
  // At the login nobody is signed in. The dialog keeps its input.
  useEffect(() => {
    if (onLogin) memory.end();
  }, [onLogin, memory]);

  const [show] = useState(() => ({ from, to, timeZone }: Range & { timeZone: string }) => {
    shown.current = { from, to, timeZone };
  });
  /** Loads the shown range. False if there is a point in trying again. */
  async function attempt() {
    const range = shown.current;
    if (!range) return true;
    const status = await memory.read(range);
    if (status === "ok") {
      setProblem(null);
      return true;
    }
    const signedOut = status === "signed_out";
    setProblem({ key: rangeKey(range), signedOut });
    return signedOut;
  }
  const reload = useReload(attempt);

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
        // After the request has aged what was read before.
        if (snapshot) receive(snapshot);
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
    refresh: attempt,
    problem,
    readSince,
    fresh,
    readAhead,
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
