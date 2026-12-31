// What the browser does with the state of the focus timer, without React.
import {
  elapsedSeconds,
  isActive,
  roundsPerLongBreak,
  type FocusKind,
  type FocusLengths,
  type FocusSessionView,
  type FocusStateView,
  type ListedSessionView,
} from "@/lib/focus";

/** The state as the server sent it, and the time zone of the user. */
export type FocusSnapshot = {
  state: FocusStateView;
  /** The sessions that started today. Only the focus page brings them. */
  day?: ListedSessionView[];
  timeZone: string;
};

export type FocusAction =
  | {
      type: "start";
      id: string;
      kind: FocusKind;
      taskId?: string;
      title?: string;
      minutes?: number;
      /** The caller says itself that it started. */
      silent?: boolean;
      /** Instead of the usual error, if the task is gone or completed. */
      onTaskGone?: () => void;
    }
  | { type: "pause" | "resume" | "finish" | "cancel" | "remove"; id: string; version: number }
  /** Only those that are changed. */
  | { type: "lengths"; lengths: Partial<FocusLengths> };

export const lengthOf = {
  focus: "focusMinutes",
  short_break: "shortBreakMinutes",
  long_break: "longBreakMinutes",
} as const satisfies Record<FocusKind, keyof FocusLengths>;

/**
 * How far the clock of the server is ahead of the one of the browser. The server
 * read its time between the request and the answer, probably in the middle.
 */
export const estimateOffset = (serverNow: string, sentAt: number, receivedAt: number) =>
  Date.parse(serverNow) - (sentAt + receivedAt) / 2;

export function clockText(seconds: number): string {
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

/** What comes after a session that runs to its end, before the server says it. */
export function suggestionAfter(kind: FocusKind, roundsBefore: number): FocusKind {
  if (kind !== "focus") return "focus";
  return (roundsBefore + 1) % roundsPerLongBreak === 0 ? "long_break" : "short_break";
}

/** The newer of two states. The older one gives what the newer one does not have. */
export function newest(
  held: FocusSnapshot | undefined,
  given: FocusSnapshot | undefined,
): FocusSnapshot | undefined {
  if (!held || !given) return held ?? given;
  const later = Date.parse(given.state.now) > Date.parse(held.state.now);
  const [next, other] = later ? [given, held] : [held, given];
  return next.day || !other.day ? next : { ...next, day: other.day };
}

/** The state as it will be after this action of the page, which `at` sent. */
export function applyAction(
  snapshot: FocusSnapshot,
  action: FocusAction,
  at: number,
): FocusSnapshot {
  const { state, day } = snapshot;
  const now = new Date(at).toISOString();
  if (action.type === "lengths") {
    return { ...snapshot, state: { ...state, lengths: { ...state.lengths, ...action.lengths } } };
  }
  if (action.type === "remove") {
    return { ...snapshot, day: day?.filter(({ id }) => id !== action.id) };
  }
  if (action.type === "start") {
    if (state.session) return snapshot;
    const session: ListedSessionView = {
      id: action.id,
      kind: action.kind,
      taskId: action.taskId ?? null,
      title: action.title ?? null,
      projectColor: null,
      taskInTrash: false,
      status: "running",
      plannedSeconds: (action.minutes ?? state.lengths[lengthOf[action.kind]]) * 60,
      startedAt: now,
      pausedAt: null,
      pausedMs: 0,
      endedAt: null,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    return { ...snapshot, state: { ...state, session }, day: day && [...day, session] };
  }
  const found = state.session;
  if (found?.id !== action.id) return snapshot;
  const pausedMs = found.pausedMs + (found.pausedAt ? at - Date.parse(found.pausedAt) : 0);
  const next: ListedSessionView =
    action.type === "pause"
      ? { ...found, status: "paused", pausedAt: found.pausedAt ?? now }
      : action.type === "resume"
        ? { ...found, status: "running", pausedAt: null, pausedMs }
        : {
            ...found,
            status: action.type === "finish" ? "completed" : "cancelled",
            pausedAt: null,
            pausedMs,
            endedAt: now,
          };
  return withSession(snapshot, next);
}

/** With this session as the server or an action has it now. */
export function withSession(snapshot: FocusSnapshot, item: FocusSessionView): FocusSnapshot {
  const { state, day } = snapshot;
  const merged = (old: ListedSessionView): ListedSessionView =>
    old.id === item.id ? { ...old, ...item } : old;
  const current = state.session && merged(state.session);
  return {
    ...snapshot,
    state: { ...state, session: current && isActive(current.status) ? current : null },
    day: day?.map(merged),
  };
}

/** A second press within this time is not meant as another action. */
export const DOUBLE_CLICK = 500;

/** The time of the finished focus sessions among these, without pauses. */
export const focusSeconds = (sessions: ListedSessionView[]): number =>
  sessions.reduce(
    (sum, session) =>
      session.kind === "focus" && session.status === "completed"
        ? sum + elapsedSeconds(session, session.endedAt!)
        : sum,
    0,
  );
