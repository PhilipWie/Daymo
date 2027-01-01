// Creating with an idempotency key, so that a retry creates nothing twice: the ID
// of the new item follows from the token, the tool and the key, and the services
// return the item that has this ID. Nothing else has to be stored.
import { createHash } from "node:crypto";

import { z } from "zod";

import type { McpAuthor } from "../services/actor";
import { listHistory } from "../services/history";

import { ToolError, unwrap } from "./results";

export const idempotencyKey = z
  .string()
  .min(1)
  .max(200)
  .describe(
    "Any text that names this one request. Repeating the call with the same key returns " +
      "what the first one created, also if it was changed since. The other arguments must " +
      "still be valid, but are not applied.",
  )
  .optional();

/** A UUID of version 8, which RFC 9562 leaves to the application. */
function derivedId(author: McpAuthor, tool: string, key: string) {
  const bytes = createHash("sha256")
    .update(JSON.stringify([author.tokenId, tool, key]))
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return bytes.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

type Created = Parameters<typeof unwrap>[0];
/** Starting a session can also be refused because of the one that runs. */
type Active = { status: "already_active" };

type Kind = "task" | "event" | "time_block" | "focus_session";

/** Why the item of an earlier call is not there. */
async function gone(author: McpAuthor, kind: Kind, id: string) {
  // Removed for good, not trashed, so there is nothing to restore.
  if (kind === "time_block") {
    return (
      "The time block that this idempotencyKey created was removed, or its task is in the " +
      "trash. Nothing was created. Use another key only if the user wants it again."
    );
  }
  if (kind === "focus_session") {
    return (
      "The session that this idempotencyKey started was removed by the user. Nothing was " +
      "started. Use another key only if the user wants it again."
    );
  }
  const history = unwrap(await listHistory(author, { item: { kind, id }, limit: 1 })).value;
  return history.entries[0]?.items[0]?.purged
    ? `The ${kind} that this idempotencyKey created was deleted for good by the user. ` +
        "Nothing was created. Use another key only if the user wants it again."
    : `The ${kind} that this idempotencyKey created is in the trash. Nothing was created. ` +
        `Call restore_from_trash with type ${kind} and id ${id}, or use another key.`;
}

/**
 * Calls a creating service, with the ID for the key if there is one, and explains
 * why the item of an earlier call cannot be returned. That another session is
 * active is for the caller to explain.
 */
export async function createOnce<Result extends Created | Active>(
  author: McpAuthor,
  { tool, kind, key }: { tool: string; kind: Kind; key: string | undefined },
  create: (id: string | undefined) => Promise<Result>,
) {
  const id = key === undefined ? undefined : derivedId(author, tool, key);
  const result = await create(id);
  const found = result as Created | Active;
  if (found.status === "already_active") {
    return result as Extract<Result, Active>;
  }
  if (id && found.status === "not_found") throw new ToolError(await gone(author, kind, id));
  // An item of another kind has the ID.
  if (id && found.status === "invalid" && found.fields?.includes("id")) {
    throw new ToolError("This idempotencyKey cannot be used. Send another one.");
  }
  return unwrap(found) as Extract<Result, { status: "ok" }>;
}
