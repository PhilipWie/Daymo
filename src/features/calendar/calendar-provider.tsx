"use client";

// Everything about the calendar that must survive navigation inside the app and
// an ended session: what the server last sent, and the changes of tasks that are
// done since. The changes themselves are those of the tasks, see `TasksProvider`.
import { usePathname } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useParticipant } from "@/components/changes/changes-provider";
import { useTasks, type Watcher } from "@/features/tasks/tasks-provider";
import { taskListeners, type Change } from "@/features/tasks/types";
import { afterDrag } from "@/lib/changes/dragging";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { restoreListeners } from "@/lib/changes/restored";
import { useReload } from "@/lib/changes/use-reload";
import { watchWrites } from "@/lib/request";

import { loadCalendar, type Range } from "./api";
import {
  covers,
  isFresh,
  keep,
  lastRead,
  outdate,
  rangeKey,
  remember,
  type Past,
  type Read,
  type Store,
} from "./state";
import type { CalendarSnapshot } from "./types";

/** Why the shown days could not be read. */
type Problem = { key: string; signedOut: boolean };

type Calendar = {
  store: Store;
  /**
   * For a page that was rendered or read with a snapshot. `rendered` if it may
   * be old, as that of a page that back brings again.
   */
  receive: (snapshot: CalendarSnapshot, rendered?: boolean) => void;
  /** Says which range is on screen, so that answers bring it. */
  show: (range: Range & { timeZone: string }) => void;
  /** The changes that are done, for what was read before them. */
  past: Past;
  /**
   * Loads the shown range until the server answers, while the window is visible.
   * `goOn` also while it is hidden, for a change whose answer is unknown.
   */
  reload: (goOn?: boolean) => Promise<void>;
  /** Loads the shown range once. */
  refresh: () => Promise<unknown>;
  problem: Problem | null;
  /** When these days were read last, and nothing was changed here since. */
  readSince: (range: Range) => number | undefined;
  fresh: (range: Range) => boolean;
  /**
   * Reads those that are not fresh, one after the other, once `after` is. What
   * does not work is tried again later. Replaces those before.
   */
  readAhead: (ranges: Range[], after?: Range) => void;
};

const Context = createContext<Calendar | null>(null);

export function useCalendarContext(): Calendar {
  const calendar = useContext(Context);
  if (!calendar) throw new Error("No CalendarProvider.");
  return calendar;
}

export function CalendarProvider({ children }: { children: ReactNode }) {
  const onLogin = usePathname() === "/login";
  const [{ store, past }, setData] = useState<{ store: Store; past: Past }>({
    store: {},
    past: { done: [] },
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
    /** All that were to be read in advance, and whether some are not shown any more. */
    let wanted: Range[] = [];
    let outdated = false;
    let shownRange: Range | undefined;
    let reading = false;
    /** The newest time of the server that is known here. */
    let latest = 0;

    const mark = (snapshot: CalendarSnapshot) => {
      const { from, to, tooMany } = snapshot;
      reads.set(rangeKey(snapshot), { from, to, tooMany, at: Date.now() });
    };
    const put = (snapshot: CalendarSnapshot) => {
      latest = Math.max(latest, snapshot.readAt);
      setData((data) => {
        const next = keep(data.store, snapshot);
        return next === data.store ? data : { ...data, store: next };
      });
    };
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
        if (onScreen) {
          return left.length === all.length ? data : { ...data, store: Object.fromEntries(left) };
        }
        return { ...data, store: {}, past: { done: [] } };
      });
    }
    async function read(range: Range) {
      const { from, to } = range;
      const before = { changes, sessions };
      const next = await loadCalendar(from, to, SEND_TIMEOUT);
      // Not under something that is being dragged.
      await afterDrag();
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

    async function readOn() {
      if (reading) return;
      reading = true;
      while (waiting.length && shownRange && fresh(shownRange)) {
        if (document.visibilityState !== "visible") break;
        const range = waiting[0]!;
        // Offline or signed out, the others would fail too. They stay for later.
        if (!fresh(range) && (await read(range)) !== "ok") break;
        if (waiting[0] === range) waiting.shift();
      }
      reading = false;
    }

    return {
      read,
      readOn,
      /** What was read in advance is not shown any more. */
      outdated: () => void (outdated = true),
      /** After a good read of the shown days: reads the others again, if needed. */
      readOnAgain() {
        if (outdated) waiting = [...wanted];
        outdated = false;
        void readOn();
      },
      /** A time of the server after all that has been read so far. */
      afterAll: () => latest + 1,
      /** Counts the ends of the session. */
      session: () => sessions,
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
      readAhead(ranges: Range[], after?: Range) {
        wanted = ranges;
        waiting = [...ranges];
        shownRange = after;
        void readOn();
      },
    };
  });
  const { receive, readSince, fresh, readAhead } = memory;
  useEffect(() => watchWrites(memory.age), [memory]);
  // At the login nobody is signed in.
  useEffect(() => {
    if (onLogin) memory.end();
  }, [onLogin, memory]);

  // What could not be read in advance while the window was hidden.
  useEffect(() => {
    const again = () => void memory.readOn();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [memory]);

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
      memory.readOnAgain();
      return true;
    }
    const signedOut = status === "signed_out";
    setProblem({ key: rangeKey(range), signedOut });
    return signedOut;
  }
  const reload = useReload(attempt, { waitsWhileHidden: true });

  /** The days on screen, which keep what they show after an undo. */
  const held = () => (shown.current ? rangeKey(shown.current) : "");
  const tooOld = (readAt = memory.afterAll(), undone = false) => {
    memory.outdated();
    setData((data) => ({ ...data, past: outdate(data.past, readAt, held(), !undone) }));
  };

  // In which session each change was made.
  const [madeIn] = useState(() => new WeakMap<Change, number>());
  const { pending } = useTasks();
  useEffect(() => {
    for (const { change } of pending) {
      if (!madeIn.has(change)) madeIn.set(change, memory.session());
    }
  }, [pending, memory, madeIn]);

  // Here and not in the calendar, as a change is made on other pages too.
  const heard = useEffectEvent<Watcher>((change, outcome, readAt = memory.afterAll()) => {
    if (outcome?.status !== "ok" || !change) return;
    // An answer that arrives once its session has ended brings nothing back
    // into the memory.
    if (onLogin || (madeIn.get(change) ?? memory.session()) !== memory.session()) return;
    // What a series or a project shows on other days is only known to the server.
    const series =
      change.type === "create"
        ? !!change.task.recurrenceRule
        : change.type === "update" &&
          !change.occurrenceDate &&
          ["dueDate", "dueTime", "lastDate", "recurrenceRule"].some(
            (name) => name in change.values,
          );
    if (series || change.type === "project-update" || change.type === "project-trash") {
      tooOld(readAt);
    }
    if (!("id" in change) && change.type !== "create") return;
    const id = change.type === "create" ? change.task.id : change.id;
    const date = "occurrenceDate" in change ? (change.occurrenceDate ?? "") : "";
    const fields = change.type === "update" ? Object.keys(change.values).join() : "";
    const key = `${change.type} ${id} ${date} ${fields}`;
    setData((data) => ({ ...data, past: remember(data.past, { key, readAt, change }, held()) }));
  });
  useEffect(() => {
    const listener: Watcher = (...args) => heard(...args);
    taskListeners.add(listener);
    return () => void taskListeners.delete(listener);
  }, []);
  // What was restored from the trash is not in what was read before.
  const restored = useEffectEvent((readAt?: number) => tooOld(readAt, true));
  useEffect(() => {
    const listener = (readAt?: number) => restored(readAt);
    restoreListeners.add(listener);
    return () => void restoreListeners.delete(listener);
  }, []);
  // What an undo took back can only be read again.
  useParticipant({
    ask: () => ({}),
    take: (parts) => {
      const { tasks } = parts as { tasks?: { readAt: number } };
      if (tasks) tooOld(tasks.readAt, true);
      return true;
    },
    reload: async () => tooOld(undefined, true),
  });

  const value: Calendar = {
    store,
    past,
    receive,
    show,
    reload,
    refresh: attempt,
    problem,
    readSince,
    fresh,
    readAhead,
  };

  return <Context value={value}>{children}</Context>;
}
