// Reads the audit log. Writing it is the job of `change.ts`.
import { eq } from "drizzle-orm";

import { getDb, type Database } from "../db/client";
import { auditLog } from "../db/schema";

import type { Author } from "./change";
import { withoutQueryDetails } from "./query-error";
import { ok, type ReadResult } from "./results";

/** An item that a change wrote, with its version before and after. */
export type ChangedVersion = { id: string; from: number; to: number };

/**
 * What one action did to versions, also of items that it changed along the way,
 * such as a parent that a subtask reopened.
 */
export async function changedVersions(
  _by: Author,
  changeId: string,
  db: Database = getDb(),
): Promise<ReadResult<ChangedVersion[]>> {
  return withoutQueryDetails(async () => {
    const rows = await db
      .select({ id: auditLog.entityId, before: auditLog.before, after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.changeId, changeId));
    return ok(
      rows.flatMap(({ id, before, after }) => {
        const from = before?.version;
        const to = after?.version;
        return typeof from === "number" && typeof to === "number" ? [{ id, from, to }] : [];
      }),
    );
  });
}
