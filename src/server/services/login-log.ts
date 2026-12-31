// The only thing that password checks log, at the login, for a password change
// and for a new token: that one was rejected.
// Never a username, password, address or token.
import { WINDOW_MINUTES } from "./login-limit";

type Action = "login" | "password change" | "token creation";

// Failed attempts are limited by the login limit itself. Blocked ones and those
// with unusable input are not, so they could flood the log: only one line per
// window, action and reason, in memory.
const quietUntil = new Map<string, number>();

function write(action: Action, kind: "invalid" | "limited", quiet?: "blocked" | "unchecked") {
  const now = Date.now();
  if (quiet) {
    const key = `${action}: ${quiet}`;
    if (now < (quietUntil.get(key) ?? 0)) return;
    quietUntil.set(key, now + WINDOW_MINUTES * 60_000);
  }
  console.warn(`${new Date(now).toISOString()} Rejected ${action}: ${kind}`);
}

/** Writes a line if the attempt was rejected, and passes the result on. */
export function logRejected(action: Action) {
  return <Result extends { status: string }>(result: Result): Result => {
    // A success clears the failures, so the next block is a new one.
    // "full" comes after a right password.
    if (result.status === "ok" || result.status === "full") quietUntil.clear();
    else if (result.status === "invalid" || result.status === "wrongPassword") {
      write(action, "invalid");
    }
    else if (result.status === "limited") write(action, "limited", "blocked");
    return result;
  };
}

/** For input that is rejected before any check, such as a missing field. */
export function logUnusableInput(action: Action) {
  write(action, "invalid", "unchecked");
}
