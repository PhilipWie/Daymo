import { eq } from "drizzle-orm";

import type { Locale } from "../../lib/locale";
import { getDb, type Database } from "../db/client";
import { users } from "../db/schema";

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
