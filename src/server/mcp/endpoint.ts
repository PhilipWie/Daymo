// MCP over Streamable HTTP, without sessions: every request brings its token and
// gets a server of its own. The SDK speaks the protocol, also the revisions
// before 2026-07-28. What comes before it is here.
import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";

import { isSameOrigin } from "@/server/auth/origin";
import { isJson, json, MAX_BODY, readText } from "@/server/change-route";
import {
  authenticateToken,
  TOKEN_WINDOW_MINUTES,
  type TokenCheck,
} from "@/server/services/api-tokens";

import { createLimiter, type Limited } from "./limit";
import { logFailure } from "./results";
import { createServer } from "./server";
import type { Tool } from "./tool";
import { tools as allTools } from "./tools";

type Access = Extract<TokenCheck, { status: "ok" }>;

const bearer = (request: Request) =>
  /^Bearer +(\S+) *$/i.exec(request.headers.get("authorization") ?? "")?.[1];

/** What the SDK hands to the server of a request. Without the token itself. */
const authInfo = ({ userId, tokenId, scope }: Access): AuthInfo => ({
  token: "",
  clientId: tokenId,
  scopes: [scope],
  extra: { userId },
});

const tooMany = (retryAfter: number) =>
  json({ error: "too_many_requests" }, 429, { "Retry-After": String(retryAfter) });

const unauthorized = () => json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });

function overLimit({ retryAfter, report }: Limited) {
  // One line per user and window, without user, token or address.
  if (report) console.warn(`${new Date().toISOString()} Rejected MCP request: limited`);
  return tooMany(retryAfter);
}

/**
 * Several messages in one request. Only revision 2025-03-26 knows them, and
 * clients do not need them. One request is one message here, so that it has one
 * answer and the work of one call.
 */
const isBatch = (body: string) => /^\s*\[/.test(body);

/** The endpoint with these tools and limits. Tests pass their own. */
export function createMcpEndpoint(
  tools: readonly Tool[] = allTools,
  limiter = createLimiter(),
) {
  const handler = createMcpHandler(
    ({ authInfo }) => {
      // Only `answer` calls the handler, always with what `authInfo` above made.
      const { clientId, scopes, extra } = authInfo!;
      const author = { actor: "mcp", userId: extra!.userId as string, tokenId: clientId } as const;
      return createServer(tools, author, scopes[0] as Access["scope"]);
    },
    // There are no notifications to subscribe to, and a stream that stays open
    // would outlive the revocation of its token.
    { maxSubscriptions: 0 },
  );

  async function answer(request: Request): Promise<Response> {
    // Browsers send it, agents do not have to.
    if (request.headers.has("origin") && !isSameOrigin(request)) {
      return json({ error: "forbidden" }, 403);
    }
    // Before anything of the body is read.
    const access = await authenticateToken(bearer(request));
    if (access.status === "limited") return tooMany(TOKEN_WINDOW_MINUTES * 60);
    if (access.status !== "ok") return unauthorized();
    // Every request of a valid token counts, also one that is refused below.
    const counted = limiter.count(access.userId);
    if (counted.status === "limited") return overLimit(counted);
    // The other methods belong to sessions.
    if (request.method !== "POST") {
      return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
    }
    if (!isJson(request)) return json({ error: "unsupported_media_type" }, 415);
    const body = await readText(request, MAX_BODY);
    if (body === null) return json({ error: "too_large" }, 413);
    if (isBatch(body)) {
      const error = { code: -32600, message: "Send one message per request." };
      return json({ jsonrpc: "2.0", id: null, error }, 400);
    }

    // Only now, so that a body that arrives slowly holds no place.
    const place = await limiter.enter(access.userId, request.signal);
    if (place.status === "limited") return overLimit(place);
    // Nobody reads this answer.
    if (place.status === "aborted") return new Response(null, { status: 499 });
    try {
      return await run(request, body, access.userId);
    } finally {
      place.release();
    }
  }

  /** The call itself. Returns when its work is done and its answer is complete. */
  async function run(request: Request, body: string, userId: string): Promise<Response> {
    // The request may have waited, so the token is checked again, and the rights
    // of this check count. It was counted above, so a refusal here is no further
    // failed attempt.
    const access = await authenticateToken(bearer(request), undefined, { again: true });
    if (access.status !== "ok" || access.userId !== userId) return unauthorized();
    if (request.signal.aborted) return new Response(null, { status: 499 });

    // The SDK and the tools have no use for the credentials.
    const headers = new Headers(request.headers);
    for (const name of ["authorization", "cookie", "content-length"]) headers.delete(name);
    // Without the signal of the request: with it, the SDK would answer as soon as
    // the client goes away, while a tool that has started still works.
    const forwarded = new Request(request.url, { method: "POST", headers, body });
    const response = await handler.fetch(forwarded, { authInfo: authInfo(access) });
    if (response.status >= 500) logFailure("MCP request");
    // An answer may be a stream that ends only when the work is done. Read to its
    // end here, it holds its place that long, also if nobody reads it.
    const complete = response.body && (await response.arrayBuffer());
    const result = new Response(complete, response);
    result.headers.set("Cache-Control", "no-store");
    return result;
  }

  return async function handle(request: Request): Promise<Response> {
    try {
      return await answer(request);
    } catch (error) {
      logFailure("MCP request", error);
      return json({ error: "internal" }, 500);
    }
  };
}

export const handleMcpRequest = createMcpEndpoint();
