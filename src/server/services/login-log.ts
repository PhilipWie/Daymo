// The only thing that logins and password changes log: that one was rejected.
// Never a username, password, address or token.
import { WINDOW_MINUTES } from "./login-limit";

type Action = "login" | "password change";

// Blocked attempts cost nothing, so only one line per window and action, in
// memory. Attempts that fail are limited by the login limit itself.
const quietUntil = new Map<Action, number>();

/** Writes a line if the attempt was rejected, and passes the result on. */
export function logRejected(action: Action) {
  return <Result extends { status: string }>(result: Result): Result => {
    const { status } = result;
    if (status !== "invalid" && status !== "limited") return result;

    const now = Date.now();
    if (status === "limited") {
      if (now < (quietUntil.get(action) ?? 0)) return result;
      quietUntil.set(action, now + WINDOW_MINUTES * 60_000);
    }
    console.warn(`${new Date(now).toISOString()} Rejected ${action}: ${status}`);
    return result;
  };
}
