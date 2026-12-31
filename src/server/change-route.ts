// What the routes that the browser sends changes to have in common.
import type { z } from "zod";

import { isSameOrigin } from "@/server/auth/origin";

/** Far more than the longest task needs. */
const MAX_BODY = 200_000;

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

type Read<T> = { body: T; refused?: never } | { body?: never; refused: Response };

/** The body of a request from a page of this app, or the answer that refuses it. */
export async function readChange<S extends z.ZodType>(
  request: Request,
  schema: S,
  maxBody = MAX_BODY,
): Promise<Read<z.output<S>>> {
  if (!isSameOrigin(request)) return { refused: json({ error: "forbidden" }, 403) };
  const text = await request.text();
  try {
    return { body: schema.parse(JSON.parse(text.length > maxBody ? "" : text)) };
  } catch {
    return { refused: json({ error: "invalid" }, 400) };
  }
}
