import { asc, lt, sql } from "drizzle-orm";

import type { Database } from "../db/client";
import { loginFailures } from "../db/schema";

export const MAX_FAILURES = 5;
export const WINDOW_MINUTES = 15;
// Arbitrary, but it must stay the same across releases.
const LOCK_ID = 3_270_002;

export type Reservation = { allowed: true } | { allowed: false; retryInMinutes: number };

/**
 * Counts an attempt as failed before the password is checked, or rejects it when
 * the limit is reached. A successful check removes the failures again. There is
 * one limit for everybody: there is one user, and forwarded client addresses
 * cannot be trusted.
 */
export function reserveAttempt(db: Database): Promise<Reservation> {
  return db.transaction(async (tx) => {
    // Parallel attempts take turns, so none of them can get past the limit.
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK_ID})`);
    const windowStart = sql`now() - make_interval(mins => ${WINDOW_MINUTES})`;
    await tx.delete(loginFailures).where(lt(loginFailures.createdAt, windowStart));

    const rows = await tx
      .select({
        secondsLeft: sql<number>`extract(epoch from
          ${loginFailures.createdAt} + make_interval(mins => ${WINDOW_MINUTES}) - now())::float8`,
      })
      .from(loginFailures)
      .orderBy(asc(loginFailures.createdAt));
    if (rows.length >= MAX_FAILURES) {
      // Possible again once fewer than the maximum are inside the window.
      const { secondsLeft } = rows[rows.length - MAX_FAILURES]!;
      return { allowed: false, retryInMinutes: Math.max(1, Math.ceil(secondsLeft / 60)) };
    }
    await tx.insert(loginFailures).values({});
    return { allowed: true };
  });
}

export async function clearFailures(db: Database): Promise<void> {
  await db.delete(loginFailures);
}
