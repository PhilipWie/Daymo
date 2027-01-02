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
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  useChanges,
  useDialogTurn,
  useParticipant,
} from "@/components/changes/changes-provider";
import { usePlanningParticipant } from "@/features/planning/planning-provider";
import type { Watcher } from "@/features/tasks/tasks-provider";
import { taskListeners, type TaskView } from "@/features/tasks/types";
import { afterDrag } from "@/lib/changes/dragging";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { useUnsaved } from "@/lib/changes/unsaved";
import { restoreListeners } from "@/lib/changes/restored";
import { useReload } from "@/lib/changes/use-reload";
import { isUnknown, watchWrites } from "@/lib/request";
import { defaultTimeZone } from "@/lib/time-zone";

import { markOf, type TaskMark } from "./blocks";
import { loadCalendar, sendChange, type Answer, type Outcome, type Range } from "./api";
import { EventFormDialog } from "./event-form-dialog";
import {
  changedId,
  covers,
  isFresh,
  keep,
  lastRead,
  outdate,
  rangeKey,
  remember,
  type Change,
  type Done,
  type Past,
  type Read,
  type Store,
} from "./state";
import { eventKey, type CalendarSnapshot } from "./types";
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
  "event_repeats",
  "too_many_completions",
] as const;

export function CalendarProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Calendar");
  const onLogin = usePathname() === "/login";
  const { report, settle, undoable, announce, quiet, hush, stamp, latestVersion, sendInTurn } =
    useChanges();
  const [{ store, pending, past }, setData] = useState<{
    store: Store;
    pending: Pending[];
    past: Past;
  }>({ store: {}, pending: [], past: { done: [] } });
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
  // At the login nobody is signed in. The dialog keeps its input.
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
  /** Notes a change that is done, in the same step as the caller's other ones. */
  const noted = (past: Past, entry: Done) => remember(past, entry, held());
  const note = (entry: Done) => setData((data) => ({ ...data, past: noted(data.past, entry) }));
  const tooOld = (readAt = memory.afterAll(), undone = false) => {
    memory.outdated();
    setData((data) => ({ ...data, past: outdate(data.past, readAt, held(), !undone) }));
  };

  // Here and not in the calendar, as a change is made on other pages too.
  const heard = useEffectEvent<Watcher>((change, outcome, readAt = memory.afterAll()) => {
    if (outcome?.status !== "ok" || !change) return;
    const noteTask = (mark: TaskMark) => {
      const what = mark.type === "complete" || mark.type === "reopen" ? "done" : mark.type;
      note({ key: `task ${mark.id} ${what}`, readAt, kind: "task", mark });
    };
    // Reopening a repeating task can take back its next occurrence. One that
    // completing it made is only known to the next read.
    const next = outcome.nextOccurrence;
    if (change.type === "reopen" && next?.outcome === "trashed") {
      noteTask({ id: next.id, type: "trash" });
    } else if (change.type === "complete" && next) tooOld(readAt);
    // Also where the moved blocks and the task are now, and what a project shows.
    if (
      change.type === "postpone" ||
      change.type === "project-update" ||
      change.type === "project-trash"
    ) {
      tooOld(readAt);
    }
    if (change.type === "update") {
      // The whole task as the server has it. Without it, only the next read knows.
      const values = outcome.item as TaskView | undefined;
      return values ? noteTask({ id: change.id, type: "update", values }) : tooOld(readAt);
    }
    const mark = markOf(change);
    if (mark) noteTask(mark);
    else if (change.type === "create") {
      const { id, dueDate, parentId } = change.task;
      // A new subtask reopens its parent.
      if (parentId) noteTask({ id: parentId, type: "reopen" });
      if (dueDate) note({ key: `made ${id}`, readAt, kind: "made", task: change.task });
    }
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
  usePlanningParticipant({
    done: (change, readAt = memory.afterAll()) =>
      note({ key: `block ${change.id}`, readAt, kind: "block", change }),
  });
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

  const ofSeries = (change: Change) =>
    change.type === "pending" || ("event" in change && !!change.event.recurrenceRule);

  /** What to keep of a change of an event that is done. */
  function ofEvent(change: Change, readAt = memory.afterAll()) {
    return (past: Past): Past => {
      // What a series shows on other days is only known to the server.
      if (ofSeries(change)) return outdate(past, readAt, held(), true);
      const id = "event" in change ? eventKey(change.event) : changedId(change);
      const key = change.type === "cancel" ? `event ${id}@${change.date}` : `event ${id}`;
      return noted(past, { key, readAt, kind: "event", change });
    };
  }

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
        const remembered = outcome.status === "ok" && ofEvent(change, snapshot?.readAt);
        setData((data) => ({
          store: snapshot ? keep(data.store, snapshot) : data.store,
          pending: data.pending.filter((other) => other.key !== key),
          past: remembered ? remembered(data.past) : data.past,
        }));
        // After the request has aged what was read before.
        if (snapshot) {
          receive(snapshot);
          if (remembered && ofSeries(change)) memory.outdated();
          memory.readOnAgain();
        }
        succeeded(outcome);
        done(outcome);
        // These answers show that the calendar is not as it is on screen.
        const news = ["ok", "conflict", "not_found"].includes(outcome.status);
        const stale = news && (!snapshot || movedOn(snapshot));
        if (isUnknown(outcome) || stale) void reload(isUnknown(outcome));
      },
      late: ({ outcome, snapshot }) => {
        succeeded(outcome);
        if (snapshot) receive(snapshot);
        if (outcome.status === "ok") {
          const remembered = ofEvent(change, snapshot?.readAt);
          setData((data) => ({ ...data, past: remembered(data.past) }));
        }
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
    past,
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
