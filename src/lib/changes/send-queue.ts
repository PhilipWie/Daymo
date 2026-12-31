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

/**
 * Calls `attempt` until it returns true, with growing pauses. Calling the result
 * again asks for another round, also tries at once during a pause.
 */
export function retryUntilDone(attempt: () => Promise<boolean>) {
  let running = false;
  let again = false;
  let wake: (() => void) | undefined;

  return async function start() {
    again = true;
    wake?.();
    if (running) return;
    running = true;
    let pause = 1_000;
    while (again) {
      again = false;
      if (await attempt()) continue;
      // Also if `start` was called during the attempt: that one has failed too.
      again = true;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, pause);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wake = undefined;
      pause = Math.min(pause * 2, MAX_PAUSE);
    }
    running = false;
  };
}
