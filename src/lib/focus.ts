// Focus sessions as the server and the browser see them. The time of a session is
// always calculated from its timestamps and a given `now`, never counted. Keep
// this free of dependencies and path aliases: the database schema uses it.

export const focusKinds = ["focus", "short_break", "long_break"] as const;
export type FocusKind = (typeof focusKinds)[number];

export const focusStatuses = ["running", "paused", "completed", "cancelled"] as const;
export type FocusStatus = (typeof focusStatuses)[number];

/** The statuses of the one session that may exist at a time. */
export const activeStatuses = ["running", "paused"] as const;
export const isActive = (status: unknown) =>
  (activeStatuses as readonly unknown[]).includes(status);

/** The longest length of each kind in minutes. The database checks the settings too. */
export const maxFocusMinutes = { focus: 180, short_break: 60, long_break: 120 } as const;

/** After this many focus sessions a long break is suggested. */
export const roundsPerLongBreak = 4;

type Instant = Date | string;

export type FocusClock = {
  status: FocusStatus;
  plannedSeconds: number;
  startedAt: Instant;
  pausedAt: Instant | null;
  /** The pauses that are over, in milliseconds. */
  pausedMs: number;
  endedAt: Instant | null;
};

const ms = (instant: Instant) => new Date(instant).getTime();

/** The time that counts, without pauses. Never negative, never more than planned. */
export function elapsedSeconds(session: FocusClock, now: Instant): number {
  const until = ms(session.endedAt ?? session.pausedAt ?? now);
  const seconds = Math.floor((until - ms(session.startedAt) - session.pausedMs) / 1000);
  return Math.min(Math.max(seconds, 0), session.plannedSeconds);
}

export const remainingSeconds = (session: FocusClock, now: Instant) =>
  session.plannedSeconds - elapsedSeconds(session, now);

/** The time of the finished focus sessions among these, without pauses. */
export const focusSeconds = (sessions: (FocusClock & { kind: FocusKind })[]): number =>
  sessions.reduce(
    (sum, session) =>
      session.kind === "focus" && session.status === "completed"
        ? sum + elapsedSeconds(session, session.endedAt!)
        : sum,
    0,
  );

/** When a running session ends by itself. Null for any other one. */
export function plannedEnd(session: FocusClock): Date | null {
  if (session.status !== "running") return null;
  return new Date(ms(session.startedAt) + session.plannedSeconds * 1000 + session.pausedMs);
}

/**
 * The session as it is at `now`: a running one whose time is up is completed at
 * its planned end, also if this is not written yet. Writing it counts the version up.
 */
export function asOf<T extends FocusClock & { version: number }>(session: T, now: Date): T {
  const end = plannedEnd(session);
  if (!end || end > now) return session;
  return { ...session, status: "completed", endedAt: end, version: session.version + 1 };
}

/**
 * Sessions that ended from here on count for the rounds: those since `midnight`.
 * In the first hour of a day also those of the last hour, or the break after a
 * session just before midnight would be forgotten.
 */
export const roundsFrom = (midnight: Date, now: Date) =>
  new Date(Math.min(midnight.getTime(), now.getTime() - 3_600_000));

/**
 * The completed focus sessions since the last completed long break, and what
 * comes next. `day` holds the sessions that ended on one day, by end.
 */
export function roundsOf(day: { kind: FocusKind; status: FocusStatus }[]) {
  let rounds = 0;
  for (const { kind, status } of day) {
    if (status !== "completed") continue;
    if (kind === "focus") rounds++;
    else if (kind === "long_break") rounds = 0;
  }
  // A break that was skipped or cancelled leads back to focus as well.
  const last = day.findLast(({ status }) => !isActive(status));
  const suggested: FocusKind =
    last?.kind !== "focus" || last.status !== "completed"
      ? "focus"
      : rounds % roundsPerLongBreak === 0
        ? "long_break"
        : "short_break";
  return { rounds, suggested };
}

export type FocusLengths = {
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
};

// What `/api/focus` answers. Instants are ISO strings.

export type FocusSessionView = FocusClock & {
  id: string;
  taskId: string | null;
  kind: FocusKind;
  startedAt: string;
  pausedAt: string | null;
  endedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type ListedSessionView = FocusSessionView & {
  /** Null without a task, and for a task in the trash. */
  title: string | null;
  projectColor: string | null;
  taskInTrash: boolean;
  /** Missing for a start that the server has not answered yet. */
  taskParentId?: string | null;
};

export type FocusStateView = {
  /** The time of the server, which decides when a session ends. */
  now: string;
  session: ListedSessionView | null;
  lengths: FocusLengths;
  rounds: number;
  suggested: FocusKind;
  /** The task of the last focus session of today, if it is still open. */
  lastTask?: { id: string; title: string } | null;
};

export type FocusResult =
  | {
      status: "ok";
      /** Null after the lengths were changed. */
      item: FocusSessionView | null;
      changed: boolean;
      changeId: string | null;
      versions: { id: string; from: number; to: number }[];
    }
  | { status: "conflict" | "already_active"; current: FocusSessionView }
  | { status: "invalid"; reason: string; fields: string[] }
  | { status: "not_found" };

/** `state` and `day` are missing if they could not be read after a change. */
export type FocusReply = {
  result: FocusResult;
  state?: FocusStateView;
  day?: ListedSessionView[];
};
