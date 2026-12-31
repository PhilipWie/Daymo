import { eq } from "drizzle-orm";

import type { Locale } from "../../lib/locale";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import { getDb, type Database } from "../db/client";
import { users } from "../db/schema";

import type { Session } from "./auth";
import type { Author } from "./change";
import { withoutQueryDetails } from "./query-error";

export function setUserLocale(
  session: Session,
  locale: Locale,
  db: Database = getDb(),
): Promise<void> {
  return withoutQueryDetails(async () => {
    await db.update(users).set({ locale }).where(eq(users.id, session.userId));
  });
}

/** The time zone in which "today" and "overdue" are meant. */
export function getUserTimeZone(session: Session, db: Database = getDb()): Promise<string> {
  return withoutQueryDetails(async () => {
    const [user] = await db
      .select({ timeZone: users.timezone })
      .from(users)
      .where(eq(users.id, session.userId));
    return user!.timeZone;
  });
}

/** The same without a session: there is one user. */
export function readTimeZone(_by: Author, db: Pick<Database, "select"> = getDb()): Promise<string> {
  return withoutQueryDetails(async () => {
    const [user] = await db.select({ timeZone: users.timezone }).from(users).limit(1);
    return user?.timeZone ?? defaultTimeZone;
  });
}

/** Returns false for a name that is not a known time zone. */
export async function setUserTimeZone(
  session: Session,
  value: unknown,
  db: Database = getDb(),
): Promise<boolean> {
  const timezone = parseTimeZone(value);
  if (!timezone) return false;
  await withoutQueryDetails(async () => {
    await db.update(users).set({ timezone }).where(eq(users.id, session.userId));
  });
  return true;
}
