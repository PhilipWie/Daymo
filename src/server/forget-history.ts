// Removes the content of old history, in the server process: a while after the
// start and then once a day.
import { forgetOldChanges } from "./services/change";

export const FIRST_RUN_MS = 60_000;
export const RUN_EVERY_MS = 24 * 60 * 60_000;

export function startForgettingHistory(forget: () => Promise<unknown> = forgetOldChanges) {
  let running = false;

  async function run() {
    if (running) return;
    running = true;
    try {
      await forget();
    } catch (error) {
      // The message names only the error code, see `withoutQueryDetails`.
      console.error(
        `${new Date().toISOString()} Old history was not emptied: ${(error as Error).message}`,
      );
    } finally {
      running = false;
    }
  }

  // Neither timer keeps the process running.
  setTimeout(() => {
    void run();
    setInterval(() => void run(), RUN_EVERY_MS).unref();
  }, FIRST_RUN_MS).unref();
}
