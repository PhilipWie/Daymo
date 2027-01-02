// What the routes that the browser sends changes to have in common.
import type { z } from "zod";

import { isSameOrigin } from "@/server/auth/origin";
import type { Author } from "@/server/services/actor";
import { changedVersions, type ChangedVersion } from "@/server/services/history";

/** In bytes. Far more than the longest task needs. */
export const MAX_BODY = 200_000;

export const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

type Read<T> = { body: T; refused?: never } | { body?: never; refused: Response };

export const isJson = (request: Request) =>
  request.headers.get("content-type")?.split(";")[0]!.trim().toLowerCase() === "application/json";

/** The body as text, or null if it has more than `max` bytes. It stops reading there. */
export async function readText(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > max) {
      // Not awaited: the answer must not depend on the sender.
      void reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** The body of a request from a page of this app, or the answer that refuses it. */
export async function readChange<S extends z.ZodType>(
  request: Request,
  schema: S,
  maxBody = MAX_BODY,
): Promise<Read<z.output<S>>> {
  if (!isSameOrigin(request)) return { refused: json({ error: "forbidden" }, 403) };
  if (!isJson(request)) return { refused: json({ error: "unsupported_media_type" }, 415) };
  const text = await readText(request, maxBody);
  if (text === null) return { refused: json({ error: "too_large" }, 413) };
  try {
    return { body: schema.parse(JSON.parse(text)) };
  } catch {
    return { refused: json({ error: "invalid" }, 400) };
  }
}

/** The versions that a change left behind, for the answer to it. */
export async function versionsOf(by: Author, changeId: string | null): Promise<ChangedVersion[]> {
  if (!changeId) return [];
  // Without them the page only expects older versions, and asks the user.
  const versions = await changedVersions(by, changeId).catch(() => undefined);
  return versions?.status === "ok" ? versions.value : [];
}
