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

/**
 * Several messages in one request. Only revision 2025-03-26 knows them, and
 * clients do not need them. One request is one message here, so that it has one
 * answer and the work of one call.
 */
const isBatch = (body: string) => /^\s*\[/.test(body);

/** The endpoint with these tools. Tests add their own. */
export function createMcpEndpoint(tools: readonly Tool[] = allTools) {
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
    if (access.status === "limited") {
      return json({ error: "too_many_requests" }, 429, {
        "Retry-After": String(TOKEN_WINDOW_MINUTES * 60),
      });
    }
    if (access.status !== "ok") {
      return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
    }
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

    // The SDK and the tools have no use for the credentials.
    const headers = new Headers(request.headers);
    for (const name of ["authorization", "cookie", "content-length"]) headers.delete(name);
    const forwarded = new Request(request.url, {
      method: "POST",
      headers,
      body,
      signal: request.signal,
    });
    const response = await handler.fetch(forwarded, { authInfo: authInfo(access) });
    if (response.status >= 500) logFailure("request");
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "no-store");
    return result;
  }

  return async function handle(request: Request): Promise<Response> {
    try {
      return await answer(request);
    } catch (error) {
      logFailure("request", error);
      return json({ error: "internal" }, 500);
    }
  };
}

export const handleMcpRequest = createMcpEndpoint();
