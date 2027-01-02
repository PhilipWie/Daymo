// What the routes of the assistant do, once they have checked session, origin and
// body.
import type {
  AssistantEvent,
  ChatRefusal,
  ChatRequest,
  ModelsReply,
  SettingsReply,
  SettingsRequest,
} from "../../lib/assistant";
import { json } from "../change-route";
import { createLimiter } from "../mcp/limit";
import {
  chooseAssistantModel,
  readAssistantKey,
  readAssistantSettings,
  removeAssistantKey,
  saveAssistantKey,
} from "../services/assistant-settings";
import type { Session } from "../services/auth";

import { getOpenRouter } from "./client";
import { AssistantError, logAssistantFailure } from "./errors";
import { runAssistant } from "./run";
import { startRun } from "./running";

// Each check of a key is a request to the outside.
const keyChecks = createLimiter({ perWindow: 10, windowMs: 15 * 60_000 });

const refuse = (error: ChatRefusal) => json({ error }, 409);

export async function answerChat(
  session: Session,
  { messages }: ChatRequest,
  requestSignal: AbortSignal,
): Promise<Response> {
  const stored = await readAssistantKey(session);
  if (stored.status === "no_key") return refuse("no_key");
  if (stored.status === "unreadable") return refuse("key_unreadable");
  const { key, model } = stored;
  if (!model) return refuse("no_model");
  const run = startRun(session.userId);
  if (!run) return refuse("busy");

  const gone = new AbortController();
  const signal = AbortSignal.any([requestSignal, gone.signal]);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: AssistantEvent) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      // Not awaited: the answer starts before the work is done.
      void runAssistant({
        session,
        messages,
        key,
        model,
        client: getOpenRouter(),
        signal,
        revoked: run.revoked,
        emit,
      }).finally(() => {
        run.end();
        if (!gone.signal.aborted) controller.close();
      });
    },
    cancel() {
      gone.abort();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      // `no-transform`, so that compression does not hold pieces back.
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

export async function changeSettings(
  session: Session,
  request: SettingsRequest,
): Promise<Response> {
  switch (request.type) {
    case "key": {
      const counted = keyChecks.count(session.userId);
      if (counted.status === "limited") {
        return json({ error: "too_many_requests" }, 429, {
          "Retry-After": String(counted.retryAfter),
        });
      }
      const result = await saveAssistantKey(session, request.key);
      if (result.status === "invalid") return json({ error: "invalid" }, 400);
      if (result.status === "failed") return json(result satisfies SettingsReply);
      break;
    }
    case "model": {
      const result = await chooseAssistantModel(session, request.model);
      if (result.status === "invalid") return json({ error: "invalid" }, 400);
      if (result.status === "no_key") return refuse("no_key");
      if (result.status === "unreadable") return refuse("key_unreadable");
      if (result.status === "failed") return json(result satisfies SettingsReply);
      break;
    }
    case "remove":
      await removeAssistantKey(session);
  }
  return readSettings(session);
}

export async function readSettings(session: Session): Promise<Response> {
  const settings = await readAssistantSettings(session);
  return json({ status: "ok", settings } satisfies SettingsReply);
}

/** Only with a key: without one there is no request to the outside. */
export async function readModels(session: Session, signal: AbortSignal): Promise<Response> {
  const stored = await readAssistantKey(session);
  if (stored.status !== "ok") {
    return refuse(stored.status === "no_key" ? "no_key" : "key_unreadable");
  }
  try {
    const models = await getOpenRouter().listModels(signal);
    return json({ status: "ok", models } satisfies ModelsReply);
  } catch (error) {
    if (!(error instanceof AssistantError)) throw error;
    logAssistantFailure(error);
    return json({ status: "failed", kind: error.kind } satisfies ModelsReply);
  }
}
