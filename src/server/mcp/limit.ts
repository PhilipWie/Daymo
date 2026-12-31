// How much the agents of one user may ask of Daymo, over all their tokens. Only in
// memory, as there is one app process: it starts anew with it.

export const LIMITS = {
  /** Requests that are worked on at once, so most database connections stay free. */
  atOnce: 4,
  /** Requests that wait for their turn besides these. */
  waiting: 20,
  waitMs: 10_000,
  perWindow: 300,
  windowMs: 60_000,
  /** What an agent is told to wait when all places are taken. */
  busyRetrySeconds: 5,
};

/** Tests pass other numbers and another clock. */
export type LimiterOptions = Partial<typeof LIMITS> & {
  /** Milliseconds that only go forward. */
  now?: () => number;
};

export type Limited = {
  status: "limited";
  /** Seconds, for `Retry-After`. */
  retryAfter: number;
  /** True once per user and window, for one log line. */
  report: boolean;
};

export type Entered =
  | { status: "ok"; release: () => void }
  | Limited
  /** The client went away before it was its turn. */
  | { status: "aborted" };

type Entry = {
  windowEnds: number;
  requests: number;
  reported: boolean;
  running: number;
  /** In the order of arrival. Each one takes over the place of a finished request. */
  queue: Set<() => void>;
};

export type Limiter = ReturnType<typeof createLimiter>;

export function createLimiter(options: LimiterOptions = {}) {
  const { now = () => performance.now(), ...numbers } = options;
  const limits = { ...LIMITS, ...numbers };
  const users = new Map<string, Entry>();

  /** Forgets users without requests whose window is over. */
  function sweep() {
    for (const [userId, entry] of users) {
      if (!entry.running && !entry.queue.size && now() >= entry.windowEnds) users.delete(userId);
    }
  }

  /** The entry of a user, with the window of the present time. */
  function current(userId: string) {
    sweep();
    let entry = users.get(userId);
    if (!entry) {
      entry = { windowEnds: 0, requests: 0, reported: false, running: 0, queue: new Set() };
      users.set(userId, entry);
    }
    if (now() >= entry.windowEnds) {
      entry.windowEnds = now() + limits.windowMs;
      entry.requests = 0;
      entry.reported = false;
    }
    return entry;
  }

  function limited(entry: Entry, retryAfter: number): Limited {
    const report = !entry.reported;
    entry.reported = true;
    return { status: "limited", retryAfter, report };
  }

  /** A place that is taken already, to be given up once. */
  function place(entry: Entry): Entered {
    let released = false;
    return {
      status: "ok",
      release() {
        if (released) return;
        released = true;
        const [next] = entry.queue;
        if (next) next();
        else {
          entry.running--;
          sweep();
        }
      },
    };
  }

  return {
    /** Counts one request towards the window. */
    count(userId: string): { status: "ok" } | Limited {
      const entry = current(userId);
      if (entry.requests >= limits.perWindow) {
        return limited(entry, Math.max(1, Math.ceil((entry.windowEnds - now()) / 1000)));
      }
      entry.requests++;
      return { status: "ok" };
    },

    /** Waits for a place among the requests that are worked on. */
    enter(userId: string, signal?: AbortSignal): Promise<Entered> {
      if (signal?.aborted) return Promise.resolve({ status: "aborted" });
      const entry = current(userId);
      if (entry.running < limits.atOnce) {
        entry.running++;
        return Promise.resolve(place(entry));
      }
      if (entry.queue.size >= limits.waiting) {
        return Promise.resolve(limited(entry, limits.busyRetrySeconds));
      }

      return new Promise((resolve) => {
        const leave = () => {
          entry.queue.delete(turn);
          clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
        };
        const turn = () => {
          leave();
          resolve(place(entry));
        };
        const abort = () => {
          leave();
          resolve({ status: "aborted" });
        };
        const timer = setTimeout(() => {
          leave();
          resolve(limited(current(userId), limits.busyRetrySeconds));
        }, limits.waitMs);
        // A waiting request must not keep the process alive.
        timer.unref();
        signal?.addEventListener("abort", abort, { once: true });
        entry.queue.add(turn);
      });
    },

    /** What is remembered, for the tests. */
    state(userId: string) {
      const entry = users.get(userId);
      return entry && { running: entry.running, waiting: entry.queue.size };
    },
  };
}
