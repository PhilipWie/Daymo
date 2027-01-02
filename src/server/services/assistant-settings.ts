// The key and the model of the built-in chat. A setting of the user and not an
// item, so it is not part of the audit log. The key leaves this module only for
// a request to OpenRouter.
import { eq, sql } from "drizzle-orm";

import {
  settingsRequestSchema,
  type AssistantErrorKind,
  type AssistantSettings,
} from "../../lib/assistant";
import { getOpenRouter } from "../assistant/client";
import { AssistantError, logAssistantFailure } from "../assistant/errors";
import type { OpenRouter } from "../assistant/openrouter";
import { stopRun } from "../assistant/running";
import { databasePassword, open, seal } from "../assistant/secret-box";
import { getDb, type Database } from "../db/client";
import { assistantSettings } from "../db/schema";

import type { Session } from "./auth";
import { withoutQueryDetails } from "./query-error";

function readRow(userId: string, db: Database) {
  return withoutQueryDetails(async () => {
    const [row] = await db
      .select()
      .from(assistantSettings)
      .where(eq(assistantSettings.userId, userId));
    return row;
  });
}

export type StoredKey =
  | { status: "ok"; key: string; model: string | null }
  | { status: "no_key" }
  | { status: "unreadable" };

/** The key itself. Only for requests to OpenRouter, never for an answer. */
export async function readAssistantKey(
  session: Session,
  db: Database = getDb(),
): Promise<StoredKey> {
  const row = await readRow(session.userId, db);
  if (!row?.encryptedKey) return { status: "no_key" };
  const key = open(row.encryptedKey, session.userId, databasePassword());
  return key === null ? { status: "unreadable" } : { status: "ok", key, model: row.model };
}

export async function readAssistantSettings(
  session: Session,
  db: Database = getDb(),
): Promise<AssistantSettings> {
  const row = await readRow(session.userId, db);
  const box = row?.encryptedKey;
  return {
    hasKey: !!box,
    last4: row?.keyLast4 ?? null,
    model: row?.model ?? null,
    readable: !!box && open(box, session.userId, databasePassword()) !== null,
  };
}

export type SaveKeyResult =
  | { status: "ok" }
  | { status: "invalid" }
  | { status: "failed"; kind: AssistantErrorKind };

/** Saves the key if OpenRouter knows it, and replaces one that was there. */
export async function saveAssistantKey(
  session: Session,
  value: unknown,
  db: Database = getDb(),
  client: OpenRouter = getOpenRouter(),
): Promise<SaveKeyResult> {
  const parsed = settingsRequestSchema.safeParse({ type: "key", key: value });
  if (!parsed.success || parsed.data.type !== "key") return { status: "invalid" };
  const { key } = parsed.data;
  // Before the request: without it the key could not be stored.
  let password: string;
  try {
    password = databasePassword();
  } catch {
    logAssistantFailure({ kind: "internal" });
    return { status: "failed", kind: "internal" };
  }
  try {
    await client.checkKey(key);
  } catch (error) {
    if (!(error instanceof AssistantError)) throw error;
    logAssistantFailure(error);
    return { status: "failed", kind: error.kind };
  }
  const values = {
    encryptedKey: seal(key, session.userId, password),
    keyLast4: key.slice(-4),
  };
  await withoutQueryDetails(async () => {
    await db
      .insert(assistantSettings)
      .values({ userId: session.userId, ...values })
      .onConflictDoUpdate({ target: assistantSettings.userId, set: values });
  });
  stopRun(session.userId);
  return { status: "ok" };
}

export type ChooseModelResult =
  | { status: "ok" }
  /** Not a model of the list. */
  | { status: "invalid" }
  | { status: "no_key" }
  | { status: "unreadable" }
  | { status: "failed"; kind: AssistantErrorKind };

/** Only a model of the list, which is read only with a key. */
export async function chooseAssistantModel(
  session: Session,
  value: unknown,
  db: Database = getDb(),
  client: OpenRouter = getOpenRouter(),
): Promise<ChooseModelResult> {
  const parsed = settingsRequestSchema.safeParse({ type: "model", model: value });
  if (!parsed.success || parsed.data.type !== "model") return { status: "invalid" };
  const { model } = parsed.data;
  const stored = await readAssistantKey(session, db);
  if (stored.status !== "ok") return stored;
  try {
    const models = await client.listModels();
    if (!models.some(({ id }) => id === model)) return { status: "invalid" };
  } catch (error) {
    if (!(error instanceof AssistantError)) throw error;
    logAssistantFailure(error);
    return { status: "failed", kind: error.kind };
  }
  await withoutQueryDetails(async () => {
    await db
      .update(assistantSettings)
      .set({ model })
      .where(eq(assistantSettings.userId, session.userId));
  });
  return { status: "ok" };
}

/** The model stays chosen for a key that is entered later. */
export async function removeAssistantKey(session: Session, db: Database = getDb()): Promise<void> {
  await withoutQueryDetails(async () => {
    await db
      .update(assistantSettings)
      .set({ encryptedKey: sql`null`, keyLast4: sql`null` })
      .where(eq(assistantSettings.userId, session.userId));
  });
  stopRun(session.userId);
}
