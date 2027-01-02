import { eq } from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";
import { cache } from "react";

import type { FocusLengths } from "../../lib/focus";
import { focusLengthsSchema } from "../../lib/focus-input";
import type { Locale } from "../../lib/locale";
import { defaultTimeZone, parseTimeZone } from "../../lib/time-zone";
import { getDb, type Database } from "../db/client";
import { users } from "../db/schema";

import { authorOf, type Author } from "./actor";
import type { Session } from "./auth";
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

function selectTimeZone(userId: string, db: Pick<Database, "select">): Promise<string> {
  return withoutQueryDetails(async () => {
    const [user] = await db
      .select({ timeZone: users.timezone })
      .from(users)
      .where(eq(users.id, userId));
    return user?.timeZone ?? defaultTimeZone;
  });
}

// A page asks for it many times. React keeps the answer while it renders one
// page, and nowhere else.
const onceForEachRender = cache(selectTimeZone);

/** The time zone in which "today" and "overdue" are meant. */
export function readTimeZone(by: Author, db: Pick<Database, "select"> = getDb()): Promise<string> {
  // A change reads through its own transaction, every time.
  return db instanceof PgTransaction
    ? selectTimeZone(by.userId, db)
    : onceForEachRender(by.userId, db);
}

export function getUserTimeZone(session: Session, db: Database = getDb()): Promise<string> {
  return readTimeZone(authorOf(session), db);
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

/** The planned lengths of focus sessions and breaks. */
export function readFocusLengths(
  by: Author,
  db: Pick<Database, "select"> = getDb(),
): Promise<FocusLengths> {
  return withoutQueryDetails(async () => {
    const [user] = await db
      .select({
        focusMinutes: users.focusMinutes,
        shortBreakMinutes: users.shortBreakMinutes,
        longBreakMinutes: users.longBreakMinutes,
      })
      .from(users)
      .where(eq(users.id, by.userId));
    // As the defaults of the columns, for a user that does not exist.
    return user ?? { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 };
  });
}

/** Changes the given lengths. Returns false for none, or one out of range. */
export async function setFocusLengths(
  session: Session,
  value: unknown,
  db: Database = getDb(),
): Promise<boolean> {
  const lengths = focusLengthsSchema.safeParse(value);
  if (!lengths.success) return false;
  await withoutQueryDetails(async () => {
    await db.update(users).set(lengths.data).where(eq(users.id, session.userId));
  });
  return true;
}
