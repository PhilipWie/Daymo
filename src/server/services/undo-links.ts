// Which changes are undone. An undo can itself be undone, which brings the
// change back, so this follows the whole chain.
import { max } from "drizzle-orm";

import { auditLog } from "../db/schema";

import { isAnyOf, type Reader } from "./records";

/** For each of these changes that is undone now, the change that undid it. */
export async function undoneBy(read: Reader, changeIds: string[]): Promise<Map<string, string>> {
  const undos: { changeId: string; undoOf: string; seq: number | null }[] = [];
  let targets = changeIds;
  while (targets.length > 0) {
    const found = await read
      .select({ changeId: auditLog.changeId, undoOf: auditLog.undoOf, seq: max(auditLog.seq) })
      .from(auditLog)
      .where(isAnyOf(auditLog.undoOf, targets))
      .groupBy(auditLog.changeId, auditLog.undoOf);
    undos.push(...(found as typeof undos));
    targets = found.map((row) => row.changeId);
  }

  // An undo is newer than what it undoes, so the newest come first.
  const result = new Map<string, string>();
  for (const undo of undos.sort((a, b) => b.seq! - a.seq!)) {
    if (!result.has(undo.changeId)) result.set(undo.undoOf, undo.changeId);
  }
  return result;
}
