// The requests of the assistant. Nothing here throws, and nothing is logged.
import type {
  AssistantEvent,
  ChatMessage,
  ChatRefusal,
  ModelsReply,
  SettingsReply,
  SettingsRequest,
} from "@/lib/assistant";

import type { ChatFailure } from "./chat-state";

/** The server gives up on an answer before this, so nothing more is coming. */
export const SILENCE_LIMIT = 200_000;

const refusals: ChatRefusal[] = ["no_key", "key_unreadable", "no_model", "busy"];

async function failureOf(response: Response): Promise<ChatFailure> {
  if (response.status === 401) return "session_ended";
  if (response.status === 413) return "too_long";
  if (response.status === 409) {
    const { error } = (await response.json().catch(() => ({}))) as { error?: ChatRefusal };
    if (error && refusals.includes(error)) return error;
  }
  return response.status >= 500 ? "internal" : "rejected";
}

/**
 * Sends the chat and hands on the events of the answer. Returns why there was no
 * end, or undefined after a `done` or `error` event. After `cancel` the result
 * means nothing.
 */
export async function streamChat(
  messages: ChatMessage[],
  cancel: AbortSignal,
  onEvent: (event: AssistantEvent) => void,
): Promise<ChatFailure | undefined> {
  const controller = new AbortController();
  const end = () => controller.abort();
  cancel.addEventListener("abort", end);
  let silence = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      silence = true;
      end();
    }, SILENCE_LIMIT);
  };
  let started = false;
  try {
    heard();
    const response = await fetch("/api/assistant", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages }),
      redirect: "manual",
      signal: controller.signal,
    });
    if (!response.ok || !response.body) return await failureOf(response);
    started = true;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return "cut_off";
      heard();
      // A piece can end anywhere, also within a letter.
      const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        if (cancel.aborted) return;
        if (!line) continue;
        const event = JSON.parse(line) as AssistantEvent;
        onEvent(event);
        if (event.type === "done" || event.type === "error") return;
      }
    }
  } catch {
    if (silence) return "timeout";
    return started ? "cut_off" : "offline";
  } finally {
    clearTimeout(timer);
    cancel.removeEventListener("abort", end);
    // Also frees a stream that is left open.
    end();
  }
}

export type Problem =
  | { status: "offline" | "signed_out" | "server_error" | "limited" | "refused" }
  /** The key is gone or cannot be read anymore. */
  | { status: "failed"; kind: ChatRefusal };

async function ask<T>(url: string, body?: unknown): Promise<T | Problem> {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout?.(40_000),
      ...(body !== undefined && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    if (response.status === 401) return { status: "signed_out" };
    if (response.status === 429) return { status: "limited" };
    if (response.status === 409) {
      const { error } = (await response.json()) as { error: ChatRefusal };
      return { status: "failed", kind: error };
    }
    if (response.status >= 500) return { status: "server_error" };
    if (!response.ok) return { status: "refused" };
    return (await response.json()) as T;
  } catch {
    return { status: "offline" };
  }
}

export const saveSettings = (request: SettingsRequest) =>
  ask<SettingsReply>("/api/assistant/settings", request);

export const loadModels = () => ask<ModelsReply>("/api/assistant/models");
