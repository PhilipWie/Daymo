// Sends changes one after the other, in the order in which they were made, and
// stops waiting for one that takes too long.

export const SEND_TIMEOUT = 10_000;

/**
 * `send` runs when it is its turn and must not throw. After `timeout` without an
 * answer the result is `gaveUp`, the next one is sent, and the answer goes to
 * `late` if it still arrives.
 */
export function sendQueue(timeout = SEND_TIMEOUT) {
  let last: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(send: () => Promise<T>, gaveUp: T, late: (answer: T) => void) {
    const next = last.then(
      () =>
        new Promise<T>((resolve) => {
          let over = false;
          const timer = setTimeout(() => {
            over = true;
            resolve(gaveUp);
          }, timeout);
          void send().then((answer) => {
            if (over) return late(answer);
            clearTimeout(timer);
            resolve(answer);
          });
        }),
    );
    last = next;
    return next;
  };
}

/** The one queue of the browser tab, so that all changes keep their order. */
export const sharedQueue = sendQueue();

const MAX_PAUSE = 30_000;

const hidden = () => globalThis.document?.visibilityState === "hidden";

/**
 * Calls `attempt` until it returns true, with growing pauses. Calling the result
 * again asks for another round, also tries at once during a pause.
 *
 * With `waitsWhileHidden` nothing is tried while the window is hidden, and at once
 * when it is visible again. Except with `goOn`: what became of a change whose
 * answer is unknown is found out also then, as the user may have to act on it.
 */
export function retryUntilDone(
  attempt: () => Promise<boolean>,
  { waitsWhileHidden = false } = {},
) {
  let running = false;
  let again = false;
  let urgent = false;
  let wake: (() => void) | undefined;

  /** Ends with a call of `start`, and with the time or the return of the window. */
  function sleep(pause?: number) {
    return new Promise<void>((resolve) => {
      const over = () => {
        clearTimeout(timer);
        globalThis.document?.removeEventListener("visibilitychange", returned);
        resolve();
      };
      const returned = () => {
        if (!hidden()) over();
      };
      const timer = pause === undefined ? undefined : setTimeout(over, pause);
      if (waitsWhileHidden) globalThis.document?.addEventListener("visibilitychange", returned);
      wake = over;
    });
  }

  return async function start(goOn = false) {
    urgent ||= goOn;
    again = true;
    wake?.();
    if (running) return;
    running = true;
    let pause = 1_000;
    while (again) {
      if (waitsWhileHidden && !urgent && hidden()) {
        await sleep();
        pause = 1_000;
        continue;
      }
      again = false;
      if (await attempt()) {
        if (!again) urgent = false;
        continue;
      }
      // Also if `start` was called during the attempt: that one has failed too.
      again = true;
      await sleep(pause);
      wake = undefined;
      pause = Math.min(pause * 2, MAX_PAUSE);
    }
    running = false;
  };
}
