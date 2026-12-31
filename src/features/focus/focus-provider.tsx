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
import { useReload } from "@/lib/changes/use-reload";
import { useUnsaved } from "@/lib/changes/unsaved";
import { today } from "@/lib/due-date";
import {
  elapsedSeconds,
  plannedEnd,
  type FocusKind,
  type ListedSessionView,
} from "@/lib/focus";

import { loadFocus, sendFocus, type FocusRead } from "./api";
import {
  applyAction,
  clockText,
  estimateOffset,
  newest,
  suggestionAfter,
  withSession,
  type FocusAction,
  type FocusSnapshot,
} from "./state";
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
};

type Held = { snapshot: FocusSnapshot; offset: number; measured: boolean };
type Pending = { seq: number; action: FocusAction; at: number };

type Focus = {
  held?: Held;
  pending: Pending[];
  /** Takes the state that a page brought from the server. */
  receive: (snapshot: FocusSnapshot) => void;
  start: (choice: StartChoice) => Promise<FocusOutcome>;
  act: (action: Exclude<FocusAction, { type: "start" }>, title?: string) => Promise<FocusOutcome>;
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
  return { snapshot, offset: held?.offset, start: focus.start, act: focus.act };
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
  const { report, settle, stamp, announce, inform, retract, undoable, watchUndo } = useChanges();
  const [held, setHeld] = useState<Held>();
  const [pending, setPending] = useState<Pending[]>([]);
  const [signedOut, setSignedOut] = useState(false);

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

  /** Says whether there is nothing more to try. */
  async function read(): Promise<boolean> {
    const current = latest.current;
    if (!current || onLogin || document.visibilityState === "hidden") return true;
    if (lanes.size > 0) return false;
    const seq = ++count.current;
    const sentAt = Date.now();
    lastRead.current = sentAt;
    const reply = await loadFocus(dayOf(current));
    // It may be from before a change of this page.
    if (seq < lastChange.current) return false;
    if ("status" in reply) {
      if (reply.status !== "signed_out") return false;
      setSignedOut(true);
      return true;
    }
    // A page may have brought a newer state meanwhile.
    if (Date.parse(reply.state.now) < Date.parse(latest.current!.snapshot.state.now)) return true;
    take(reply, seq, sentAt);
    return true;
  }
  // Also reads when the network returns.
  const reload = useReload(read);

  async function send(action: FocusAction, title?: string): Promise<FocusOutcome> {
    const current = latest.current;
    const lane =
      action.type === "remove"
        ? `remove ${action.id}`
        : action.type === "lengths"
          ? "lengths"
          : "session";
    if (!current || lanes.has(lane)) return "busy";
    lanes.add(lane);
    const seq = ++count.current;
    lastChange.current = seq;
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
      return "failed";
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
          return { ...held!, snapshot: result.item ? withSession(next, result.item) : next };
        });
      }
      void reload();
    }

    switch (result.status) {
      case "ok":
        settle("focus", stamp());
        if (action.type === "remove") {
          undoable(t("removed"), result.changeId, title ?? t("noTask"));
        } else if (action.type === "lengths") inform(t("lengths.saved"));
        else if (action.type === "start") {
          announce(t(action.kind === "focus" ? "said.startFocus" : "said.startBreak"));
        } else announce(t(`said.${action.type}`));
        return "ok";
      case "conflict":
        report(t("notice.conflict"), stamp(), "focus");
        return "failed";
      case "already_active":
        report(t("notice.alreadyActive"), stamp(), "focus");
        return "failed";
      case "invalid":
        report(t(`notice.${reasonOf(result.reason)}`), stamp(), "focus");
        return "failed";
      default:
        report(t("notice.gone"), stamp(), "focus");
        return "failed";
    }
  }

  async function start(choice: StartChoice) {
    if (lanes.has("session")) return "busy";
    unsent.current ??= crypto.randomUUID();
    return send({ type: "start", id: unsent.current, ...choice });
  }

  // For the button of a message and for timers, which outlive a render.
  const newestStart = useRef(start);
  const newestRead = useRef(read);
  useEffect(() => {
    newestStart.current = start;
    newestRead.current = read;
  });

  useParticipant({ ask: () => ({}), take: () => true, reload: () => reload() });
  useEffect(() => watchUndo(() => void reload()), [watchUndo, reload]);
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
  const message = useRef<{ session: string; key: number }>(undefined);
  function timeUp(session: ListedSessionView, next: FocusKind) {
    if (told.has(session.id)) return;
    told.add(session.id);
    const key = inform(
      t(session.kind === "focus" ? "timeUp.focus" : "timeUp.break"),
      undefined,
      {
        text: t(`timeUp.start.${next}`),
        run: () => void newestStart.current({ kind: next }),
      },
      true,
    );
    message.current = { session: session.id, key };
  }

  // A session that ran here and whose time was up when the server was asked.
  const watched = useRef<ListedSessionView>(undefined);
  const look = useEffectEvent(({ state, day }: FocusSnapshot) => {
    // A start without an answer went through: its ID is used up.
    const started = unsent.current;
    if (started && (state.session?.id === started || day?.some(({ id }) => id === started))) {
      unsent.current = undefined;
    }
    const before = watched.current;
    watched.current = state.session?.status === "running" ? state.session : undefined;
    if (state.session && message.current && message.current.session !== state.session.id) {
      retract(message.current.key);
      message.current = undefined;
    }
    if (!before || state.session?.id === before.id) return;
    if (plannedEnd(before)!.getTime() > Date.parse(state.now)) return;
    // Not if it was ended early, on another device.
    const ended = day?.find(({ id }) => id === before.id);
    if (
      ended &&
      (ended.status !== "completed" ||
        elapsedSeconds(ended, ended.endedAt!) < before.plannedSeconds)
    ) {
      return;
    }
    timeUp(before, state.suggested);
  });
  useEffect(() => {
    if (held) look(held.snapshot);
  }, [held]);

  // The planned end, by the clock of the server.
  const running = held?.snapshot.state.session;
  const end = running ? plannedEnd(running)?.getTime() : undefined;
  const reachedEnd = useEffectEvent(() => {
    const state = latest.current!.snapshot.state;
    // A change of this page is on its way, which may have paused or ended it.
    if (lanes.size > 0 || !state.session) return false;
    timeUp(state.session, suggestionAfter(state.session.kind, state.rounds));
    return true;
  });
  const serverNow = useEffectEvent(() => Date.now() + latest.current!.offset);
  useEffect(() => {
    if (end === undefined || onLogin) return;
    let next = end;
    let tries = 0;
    const timer = setInterval(() => {
      if (serverNow() < next || !reachedEnd()) return;
      if (!signedOut) void newestRead.current();
      next = tries < END_PAUSES.length ? serverNow() + END_PAUSES[tries++]! : Infinity;
    }, 250);
    return () => clearInterval(timer);
  }, [end, onLogin, signedOut]);

  const value: Focus = { held, pending, receive, start, act: send };

  return (
    <Context value={value}>
      {children}
      <TabTitle held={held} pending={pending} />
    </Context>
  );
}
