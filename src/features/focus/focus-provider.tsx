"use client";

// The one place that reads and changes the focus timer. It sits in the root
// layout, so that the timer goes on across pages: it reads the state again when
// it may be old, shows the time in the title of the tab and says when it is up.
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

import { useChanges, useParticipant } from "@/components/changes/changes-provider";
import { DOUBLE_CLICK } from "@/components/ui/double-click";
import { useBackCloses } from "@/lib/changes/use-back-closes";
import { useReload } from "@/lib/changes/use-reload";
import { useUnsaved } from "@/lib/changes/unsaved";
import { today } from "@/lib/due-date";
import {
  elapsedSeconds,
  isActive,
  plannedEnd,
  type FocusKind,
  type FocusSessionView,
  type ListedSessionView,
} from "@/lib/focus";

import { loadFocus, sendFocus, type FocusRead } from "./api";
import { FocusQuestion } from "./focus-question";
import {
  applyAction,
  clockText,
  estimateOffset,
  lengthOf,
  newest,
  suggestionAfter,
  withSession,
  type FocusAction,
  type FocusSnapshot,
} from "./state";
import { TaskFocusContext, type FocusTask, type Leave, type TaskFocus } from "./task-focus";
import { useRemaining } from "./use-remaining";

const READ_EVERY = 30_000;
/** Focus and visibility come together, one read is enough for both. */
const SAME_MOMENT = 500;
/** While the server does not see the end yet that the browser sees. */
const END_PAUSES = [2_000, 5_000, 15_000];

export type FocusOutcome = "ok" | "busy" | "failed";

export type StartChoice = {
  kind: FocusKind;
  taskId?: string;
  title?: string;
  minutes?: number;
  silent?: boolean;
  onTaskGone?: () => void;
};

type Held = {
  snapshot: FocusSnapshot;
  offset: number;
  measured: boolean;
  /** A change went through, but the server has not said yet what follows from it. */
  stale?: boolean;
};
type Pending = { seq: number; action: FocusAction; at: number };
type SessionChange = Exclude<FocusAction, { type: "lengths" | "remove" }>;
/** What became of an action, and the session as the server answered it. */
type Sent = { outcome: FocusOutcome; item?: FocusSessionView };
/**
 * What a read brought: the state of the server, no answer at all, a reason to
 * ask again soon, or nothing to ask for.
 */
type Heard = "read" | "silent" | "later" | "off";

/** Pause and resume are the same button. */
const buttonOf = (type: FocusAction["type"]) => (type === "resume" ? "pause" : type);

type Focus = {
  held?: Held;
  pending: Pending[];
  /** Takes the state that a page brought from the server. */
  receive: (snapshot: FocusSnapshot) => void;
  start: (choice: StartChoice) => Promise<FocusOutcome>;
  act: (action: Exclude<FocusAction, { type: "start" }>, title?: string) => Promise<FocusOutcome>;
  /** A proposed task that the user removed. It is not proposed again. */
  declined?: string;
  decline: (taskId: string) => void;
};

const Context = createContext<Focus | null>(null);

/** The state as it is shown, also before the server has answered a change. */
export function useFocus(given?: FocusSnapshot) {
  const focus = useContext(Context);
  if (!focus) throw new Error("No FocusProvider.");
  const { held, pending, receive } = focus;
  useEffect(() => {
    if (given) receive(given);
  }, [given, receive]);
  const base = newest(held?.snapshot, given);
  const snapshot =
    base && pending.reduce((shown, { action, at }) => applyAction(shown, action, at), base);
  const { start, act, declined, decline } = focus;
  // The optimistic state keeps the suggestion and the rounds from before the end
  // of a session: until the server has answered, what comes next is not known.
  const ending =
    !!held?.stale ||
    pending.some(({ action }) => action.type === "finish" || action.type === "cancel");
  return { snapshot, offset: held?.offset, ending, start, act, declined, decline };
}

/** Puts the time in front of the title, and keeps it there when the title changes. */
function useTabTitle(prefix: string | undefined) {
  useEffect(() => {
    if (!prefix) return;
    let base = document.title;
    let written = "";
    const write = () => {
      if (document.title !== written) base = document.title;
      const next = `${prefix} · ${base}`;
      if (document.title === next) return;
      document.title = next;
      written = document.title;
    };
    write();
    // A navigation writes the title of the new page.
    const observer = new MutationObserver(write);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (document.title === written) document.title = base;
    };
  }, [prefix]);
}

function TabTitle({ held, pending }: { held?: Held; pending: Pending[] }) {
  const t = useTranslations("Focus");
  const onLogin = usePathname() === "/login";
  const snapshot =
    held &&
    pending.reduce((shown, { action, at }) => applyAction(shown, action, at), held.snapshot);
  const session = onLogin ? null : snapshot?.state.session;
  const time = clockText(useRemaining(session, held?.offset, snapshot?.state.now ?? ""));
  useTabTitle(
    session ? (session.status === "paused" ? t("tabPaused", { time }) : time) : undefined,
  );
  return null;
}

/** Why a change did not work, as a message key. */
function reasonOf(reason: string) {
  if (reason === "session_over") return "over";
  if (reason === "task_not_found" || reason === "task_completed") return "task";
  return "rejected";
}

export function FocusProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("Focus");
  const onLogin = usePathname() === "/login";
  const { report, settle, stamp, announce, inform, retract, undoable, watchUndo, hush } =
    useChanges();
  const [held, setHeld] = useState<Held>();
  const [pending, setPending] = useState<Pending[]>([]);
  const [signedOut, setSignedOut] = useState(false);
  /** The task to start, while the user is asked what to do with what runs. */
  const [question, setQuestion] = useState<{ task: FocusTask; about: string; leave?: Leave }>();
  useBackCloses(!!question && !onLogin, () => setQuestion(undefined));
  /** Until a session with a task is started. */
  const [declined, setDeclined] = useState<string>();
  /** Counts what may have changed the total of a task. */
  const [changes, setChanges] = useState(0);

  // What answers need when they arrive, which may be long after their request.
  const latest = useRef(held);
  /** Numbers of the requests, to tell which answer is older. */
  const count = useRef(0);
  const applied = useRef(0);
  const lastChange = useRef(0);
  const lastRead = useRef(0);
  /** What is on its way, by what it changes: nothing is sent twice. */
  const [lanes] = useState(() => new Set<string>());
  /** The ID of a start without an answer, for when it is repeated. */
  const unsent = useRef<string>(undefined);
  /** The session action on its way, and whether another one waits for it. */
  const flying = useRef<{ type: FocusAction["type"]; answer: Promise<Sent> }>(undefined);
  const waiting = useRef(false);
  /** When an action was last accepted. */
  const lastPress = useRef(0);

  const [update] = useState(() => (change: (current?: Held) => Held | undefined) => {
    latest.current = change(latest.current);
    setHeld(latest.current);
  });

  const [receive] = useState(() => (given: FocusSnapshot) => {
    update((current) => {
      const snapshot = newest(current?.snapshot, given)!;
      if (snapshot === current?.snapshot) return current;
      // Rough, as the page took a while to arrive. The first read says it better.
      const offset = current?.measured
        ? current.offset
        : Date.parse(snapshot.state.now) - Date.now();
      return { snapshot, offset, measured: current?.measured ?? false };
    });
    setSignedOut(false);
  });

  /** An answer of the server, unless a newer one is there already. */
  function take({ state, day }: FocusRead, seq: number, sentAt: number) {
    if (seq <= applied.current || !latest.current) return false;
    applied.current = seq;
    const offset = estimateOffset(state.now, sentAt, Date.now());
    update((current) => ({
      snapshot: { ...current!.snapshot, state, day: day ?? current!.snapshot.day },
      offset,
      measured: true,
    }));
    setSignedOut(false);
    return true;
  }

  const dayOf = ({ snapshot, offset }: Held) =>
    today(new Date(Date.now() + offset), snapshot.timeZone);

  async function read(evenHidden = false): Promise<Heard> {
    const current = latest.current;
    if (!current || onLogin || (!evenHidden && document.visibilityState === "hidden")) {
      return "off";
    }
    if (lanes.size > 0) return "later";
    const seq = ++count.current;
    const sentAt = Date.now();
    lastRead.current = sentAt;
    const reply = await loadFocus(dayOf(current));
    // It may be from before a change of this page.
    if (seq < lastChange.current) return "later";
    if ("status" in reply) {
      if (reply.status !== "signed_out") return "silent";
      setSignedOut(true);
      return "off";
    }
    // A page may have brought a newer state meanwhile.
    if (Date.parse(reply.state.now) >= Date.parse(latest.current!.snapshot.state.now)) {
      take(reply, seq, sentAt);
    }
    return "read";
  }
  // For what outlives a render: retries, timers and the button of a message.
  const newestRead = useRef(read);
  // Also reads when the network returns.
  const reload = useReload(async () => {
    const heard = await newestRead.current();
    return heard === "read" || heard === "off";
  });

  /** Says that a press has no effect now, unless it is part of a double click. */
  function refuse(): FocusOutcome {
    if (Date.now() - lastPress.current > DOUBLE_CLICK) inform(t("notice.busy"));
    return "busy";
  }

  async function send(action: FocusAction, title?: string): Promise<FocusOutcome> {
    if (action.type === "remove" || action.type === "lengths") {
      const { outcome } = await deliver(action, title);
      return outcome === "busy" ? refuse() : outcome;
    }
    if (!lanes.has("session")) {
      const answer = deliver(action, title);
      flying.current = { type: action.type, answer };
      return (await answer).outcome;
    }
    const before = flying.current!;
    // One action can follow. The same button again is a press too many.
    if (waiting.current || buttonOf(action.type) === buttonOf(before.type)) return refuse();
    return follow(before.answer, action, title);
  }

  /** Sends the action after the one on its way, if that one works. */
  async function follow(first: Promise<Sent>, action: SessionChange, title?: string) {
    waiting.current = true;
    lastPress.current = Date.now();
    const seq = ++count.current;
    const at = Date.now() + latest.current!.offset;
    setPending((all) => [...all, { seq, action, at }]);
    const { item } = await first;
    waiting.current = false;
    setPending((all) => all.filter((other) => other.seq !== seq));
    if (!item) {
      report(t("notice.notSent"), stamp(), "focus");
      return "failed";
    }
    return send(
      action.type === "start" ? action : { ...action, id: item.id, version: item.version },
      title,
    );
  }

  async function deliver(
    action: FocusAction,
    title?: string,
    /** A start under the ID of one that got no answer. */
    repeated = false,
  ): Promise<Sent> {
    const current = latest.current;
    const lane =
      action.type === "remove"
        ? `remove ${action.id}`
        : action.type === "lengths"
          ? "lengths"
          : "session";
    if (!current || lanes.has(lane)) return { outcome: "busy" };
    lanes.add(lane);
    lastPress.current = Date.now();
    const seq = ++count.current;
    lastChange.current = seq;
    // Kept until there is an answer, also for a start that had to wait.
    if (action.type === "start") unsent.current = action.id;
    const at = Date.now() + current.offset;
    setPending((all) => [...all, { seq, action, at }]);
    const date = dayOf(current);
    const sentAt = Date.now();
    const reply = await sendFocus(
      action.type === "start"
        ? {
            type: "start",
            input: {
              id: action.id,
              kind: action.kind,
              taskId: action.taskId,
              minutes: action.minutes,
            },
            date,
          }
        : action.type === "lengths"
          ? { type: "lengths", input: action.lengths, date }
          : {
              type: action.type,
              id: action.id,
              input: { expectedVersion: action.version },
              date,
            },
    );
    lanes.delete(lane);
    const done = () => setPending((all) => all.filter((other) => other.seq !== seq));

    if ("status" in reply) {
      done();
      const out = reply.status === "signed_out";
      if (out) setSignedOut(true);
      else void reload();
      report(t(out ? "notice.signedOut" : "notice.noAnswer"), stamp(), "focus", out);
      return { outcome: "failed" };
    }
    const { result, state, day } = reply;
    if (action.type === "start") unsent.current = undefined;
    // In one step, so that no view shows the state in between.
    done();
    if (state) {
      if (!take({ state, day }, seq, sentAt)) void reload();
    } else {
      if (result.status === "ok") {
        update((held) => {
          const next = applyAction(held!.snapshot, action, at);
          const snapshot = result.item ? withSession(next, result.item) : next;
          return { ...held!, snapshot, stale: true };
        });
      }
      void reload();
    }

    // A repeated start is answered with what the first one made, as it is now.
    if (repeated && action.type === "start" && result.status === "ok" && result.item) {
      const item = result.item;
      if (!isActive(item.status)) {
        unsent.current = crypto.randomUUID();
        return deliver({ ...action, id: unsent.current }, title);
      }
      const lengths = (state ?? latest.current!.snapshot.state).lengths;
      if (
        item.kind !== action.kind ||
        item.taskId !== (action.taskId ?? null) ||
        item.plannedSeconds !== (action.minutes ?? lengths[lengthOf[action.kind]]) * 60
      ) {
        report(t("notice.alreadyActive"), stamp(), "focus");
        return { outcome: "failed" };
      }
    }

    switch (result.status) {
      case "ok":
        settle("focus", stamp());
        if (["finish", "cancel", "remove"].includes(action.type)) setChanges((count) => count + 1);
        if (action.type === "remove") {
          undoable(t("removed"), result.changeId, title ?? t("noTask"));
        } else if (action.type === "lengths") inform(t("lengths.saved"));
        else if (action.type === "start") {
          if (action.taskId) setDeclined(undefined);
          const said = action.kind === "focus" ? "said.startFocus" : "said.startBreak";
          if (!action.silent) announce(t(said));
        } else announce(t(`said.${action.type}`));
        return { outcome: "ok", item: result.item ?? undefined };
      case "conflict":
        report(t("notice.conflict"), stamp(), "focus");
        break;
      case "already_active":
        report(t("notice.alreadyActive"), stamp(), "focus");
        break;
      case "invalid":
        if (action.type === "start" && action.onTaskGone && reasonOf(result.reason) === "task") {
          action.onTaskGone();
          break;
        }
        report(t(`notice.${reasonOf(result.reason)}`), stamp(), "focus");
        break;
      default:
        report(t("notice.gone"), stamp(), "focus");
    }
    return { outcome: "failed" };
  }

  async function start(choice: StartChoice): Promise<FocusOutcome> {
    if (lanes.has("session")) {
      return send({ type: "start", id: crypto.randomUUID(), ...choice });
    }
    const repeated = unsent.current !== undefined;
    unsent.current ??= crypto.randomUUID();
    const action = { type: "start", id: unsent.current, ...choice } as const;
    const answer = deliver(action, undefined, repeated);
    flying.current = { type: "start", answer };
    return (await answer).outcome;
  }

  /** The next round, with the task of the last one if that is still open. */
  async function startRound(kind: FocusKind) {
    const last = latest.current!.snapshot.state.lastTask;
    const task = kind === "focus" && last?.id !== declined ? last : null;
    await start({
      kind,
      ...(task && {
        taskId: task.id,
        title: task.title,
        onTaskGone: () =>
          inform(
            t("task.gone"),
            undefined,
            { text: t("task.startWithout"), run: () => void newestStart.current({ kind }) },
            true,
          ),
      }),
    });
  }

  /** The state as it is shown, with the changes on their way. */
  const shown =
    held && pending.reduce((all, { action, at }) => applyAction(all, action, at), held.snapshot);

  async function startOn(task: FocusTask, leave?: Leave, onTaskGone?: () => void) {
    const outcome = await start({
      kind: "focus",
      taskId: task.id,
      title: task.title,
      silent: true,
      onTaskGone,
    });
    if (outcome !== "ok") return;
    const link = { href: "/focus", text: t("task.toTimer"), here: true, leave };
    inform(t("task.started", { title: task.title }), link);
  }

  /** Never replaces what is active without asking. */
  function focusOn(task: FocusTask, leave?: Leave) {
    const active = shown?.state.session;
    if (!active) return void startOn(task, leave);
    hush();
    setQuestion({ task, about: active.id, leave });
    void reload();
  }

  /** The answer "finish it and start": the start is only sent if finishing worked. */
  function replace(
    { task, leave }: { task: FocusTask; leave?: Leave },
    active: ListedSessionView,
  ) {
    // Something else is on its way, which the two could not both follow.
    if (lanes.has("session")) return void refuse();
    setQuestion(undefined);
    void send({ type: "finish", id: active.id, version: active.version });
    // It is only sent if finishing worked, so the message can say that it did.
    void startOn(task, leave, () => report(t("task.replacedGone"), stamp(), "focus"));
  }

  /** Ends the session with this ID, if it is still the active one. */
  function finishIt(id: string) {
    const active = latest.current?.snapshot.state.session;
    if (active?.id !== id) return announce(t("notice.over"));
    void send({ type: "finish", id, version: active.version });
  }

  /** For the message about a completed task: its session can be finished there. */
  function offerFinish(completed: string) {
    const state = latest.current?.snapshot.state;
    // It may not be offered for the next round anymore.
    if (state?.lastTask?.id === completed) void reload();
    const active = state?.session;
    if (!active || (active.taskId !== completed && active.taskParentId !== completed)) return;
    return { text: t("task.finish"), run: () => newestFinish.current(active.id) };
  }

  const newestStart = useRef(start);
  const newestRound = useRef(startRound);
  const newestFinish = useRef(finishIt);
  useEffect(() => {
    newestStart.current = start;
    newestRound.current = startRound;
    newestFinish.current = finishIt;
    newestRead.current = read;
  });

  useParticipant({ ask: () => ({}), take: () => true, reload: () => reload() });
  useEffect(
    () =>
      watchUndo(() => {
        setChanges((count) => count + 1);
        void reload();
      }),
    [watchUndo, reload],
  );
  useUnsaved(pending.length > 0);

  // The sessions, lengths and clock may be old.
  const readNow = useEffectEvent(() => {
    if (Date.now() - lastRead.current >= SAME_MOMENT) void read();
  });
  const loaded = !!held;
  useEffect(() => {
    if (!loaded || onLogin) return;
    const visible = () => readNow();
    window.addEventListener("focus", visible);
    document.addEventListener("visibilitychange", visible);
    return () => {
      window.removeEventListener("focus", visible);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [loaded, onLogin]);
  // Once at the start, for a good estimate of the clock of the server.
  useEffect(() => {
    if (loaded) readNow();
  }, [loaded]);
  useEffect(() => {
    if (!loaded || onLogin || signedOut) return;
    const timer = setInterval(() => readNow(), READ_EVERY);
    return () => clearInterval(timer);
  }, [loaded, onLogin, signedOut]);

  // Once for each session.
  const [told] = useState(() => new Set<string>());
  /** The message that the time is up. `local` while the server has not said so. */
  const message = useRef<{ session: ListedSessionView; key: number; local: boolean }>(undefined);
  function timeUp(session: ListedSessionView, next: FocusKind, local = false) {
    if (told.has(session.id)) return;
    told.add(session.id);
    const key = inform(
      t(session.kind === "focus" ? "timeUp.focus" : "timeUp.break"),
      undefined,
      {
        text: t(`timeUp.start.${next}`),
        run: () => void newestRound.current(next),
      },
      true,
    );
    message.current = { session, key, local };
  }
  /** It was not so, or not yet: the real end is announced again. */
  function takeBack() {
    retract(message.current!.key);
    told.delete(message.current!.session.id);
    message.current = undefined;
  }

  /**
   * Whether a session that is over ran its whole time, and not ended early or
   * removed elsewhere. Undefined if the server does not say.
   */
  async function ranItsTime(session: ListedSessionView, { day, timeZone }: FocusSnapshot) {
    let found = day?.find(({ id }) => id === session.id);
    // It may have started on another day than the one that was read, or the list
    // is older than the state, which says that the session is over.
    if (!found || isActive(found.status)) {
      const reply = await loadFocus(today(new Date(session.startedAt), timeZone));
      if ("status" in reply || !reply.day) return undefined;
      found = reply.day.find(({ id }) => id === session.id);
      if (found && isActive(found.status)) return undefined;
    }
    return (
      !!found &&
      found.status === "completed" &&
      elapsedSeconds(found, found.endedAt!) >= session.plannedSeconds
    );
  }

  /** The session ran here and is not active anymore, after its planned end. */
  async function over(session: ListedSessionView, snapshot: FocusSnapshot) {
    const ran = await ranItsTime(session, snapshot);
    const current = latest.current!.snapshot.state.session;
    // Without an answer, what the browser knows counts.
    if (ran !== false && (!current || current.id === session.id)) {
      timeUp(session, snapshot.state.suggested, ran === undefined);
    }
  }

  /** A message without the word of the server, once there is a newer state. */
  async function check(snapshot: FocusSnapshot) {
    const said = message.current!;
    const ran = await ranItsTime(said.session, snapshot);
    if (message.current !== said) return;
    if (ran === false) takeBack();
    else if (ran) said.local = false;
  }

  // A session that ran here and whose time was up when the server was asked.
  const watched = useRef<ListedSessionView>(undefined);
  const look = useEffectEvent((snapshot: FocusSnapshot) => {
    const { state, day } = snapshot;
    // A start without an answer went through: its ID is used up.
    const started = unsent.current;
    if (started && (state.session?.id === started || day?.some(({ id }) => id === started))) {
      unsent.current = undefined;
    }
    const before = watched.current;
    watched.current = state.session?.status === "running" ? state.session : undefined;
    const said = message.current;
    if (said && state.session) {
      if (state.session.id !== said.session.id) {
        retract(said.key);
        message.current = undefined;
      } else if (
        state.session.status === "paused" ||
        plannedEnd(state.session)!.getTime() > plannedEnd(said.session)!.getTime()
      ) {
        takeBack();
      }
    } else if (said?.local) void check(snapshot);
    if (!before || state.session?.id === before.id) return;
    if (plannedEnd(before)!.getTime() > Date.parse(state.now)) return;
    void over(before, snapshot);
  });
  useEffect(() => {
    if (held) look(held.snapshot);
  }, [held]);

  // The planned end, by the clock of the server. It is asked first, also by a
  // hidden tab: the session may have been paused or ended elsewhere.
  const running = held?.snapshot.state.session;
  const end = running ? plannedEnd(running)?.getTime() : undefined;
  const askAtEnd = useEffectEvent(() => read(true));
  /** The server says nothing, so the browser does. */
  const sayFromHere = useEffectEvent(() => {
    const { state } = latest.current!.snapshot;
    // A change of this page is on its way, which may have paused or ended it.
    if (lanes.size > 0 || !state.session || plannedEnd(state.session)?.getTime() !== end) {
      return;
    }
    timeUp(state.session, suggestionAfter(state.session.kind, state.rounds), true);
  });
  const serverNow = useEffectEvent(() => Date.now() + latest.current!.offset);
  useEffect(() => {
    if (end === undefined || onLogin) return;
    let next = end;
    let tries = 0;
    let asking = false;
    let gone = false;
    const timer = setInterval(async () => {
      if (asking || serverNow() < next) return;
      asking = true;
      const heard = signedOut ? "silent" : await askAtEnd();
      asking = false;
      // With "later" the next tick asks again.
      if (gone || heard === "later" || heard === "off") return;
      if (heard === "silent") sayFromHere();
      // Its clock may be a moment behind.
      next =
        !signedOut && tries < END_PAUSES.length ? serverNow() + END_PAUSES[tries++]! : Infinity;
    }, 250);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [end, onLogin, signedOut]);

  const value: Focus = {
    held,
    pending,
    receive,
    start,
    act: send,
    declined,
    decline: setDeclined,
  };
  const taskFocus: TaskFocus | null = shown
    ? {
        session: shown.state.session,
        confirmed: held!.snapshot.state.session,
        changes,
        busy: !!question || pending.some(({ action }) => "id" in action && action.type !== "remove"),
        focusOn,
        offerFinish,
      }
    : null;

  return (
    <Context value={value}>
      <TaskFocusContext value={taskFocus}>{children}</TaskFocusContext>
      <TabTitle held={held} pending={pending} />
      {question && shown && !onLogin && (
        <FocusQuestion
          task={question.task}
          about={question.about}
          session={shown.state.session}
          onClose={() => setQuestion(undefined)}
          onStart={() => {
            setQuestion(undefined);
            void startOn(question.task, question.leave);
          }}
          onReplace={(active) => replace(question, active)}
        />
      )}
    </Context>
  );
}
