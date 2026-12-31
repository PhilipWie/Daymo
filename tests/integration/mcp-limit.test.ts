// The limits of the MCP endpoint and the second check of the token, through the
// real endpoint with a real database (M-MCP-01, M-MCP-02).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { Database } from "@/server/db/client";
import { createMcpEndpoint } from "@/server/mcp/endpoint";
import { createLimiter, type LimiterOptions } from "@/server/mcp/limit";
import { defineTool } from "@/server/mcp/tool";
import {
  authenticateToken,
  MAX_TOKEN_FAILURES,
  revokeApiToken,
} from "@/server/services/api-tokens";

import { openMcp, type Version } from "./support/mcp";

// The endpoint takes the database of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));

/** A tool that works until the test lets it finish. */
let running = 0;
let most = 0;
let calls = 0;
let waitingCalls: (() => void)[] = [];
let holding = true;

function finishAll() {
  holding = false;
  for (const finish of waitingCalls.splice(0)) finish();
}

const testTools = [
  defineTool({
    name: "test_hold",
    scope: "read",
    title: "Test",
    description: "Only for the tests.",
    input: z.strictObject({}),
    output: z.object({}),
    async run() {
      calls++;
      most = Math.max(most, ++running);
      if (holding) await new Promise<void>((finish) => waitingCalls.push(finish));
      running--;
      return {};
    },
  }),
  defineTool({
    name: "test_fail",
    scope: "read",
    title: "Test",
    description: "Only for the tests.",
    input: z.strictObject({}),
    output: z.object({}),
    async run() {
      throw new Error("unforeseen");
    },
  }),
];

let mcp: Awaited<ReturnType<typeof openMcp>>;
let db: Database;
let userId: string;
let token: { token: string; id: string };
let logged: unknown[][];

beforeAll(async () => {
  mcp = await openMcp();
  db = mcp.db;
  userId = mcp.session.userId;
  app.database = db;
});

afterAll(async () => {
  await mcp?.close();
});

beforeEach(async () => {
  logged = [];
  for (const method of ["warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void logged.push(args));
  }
  running = 0;
  most = 0;
  calls = 0;
  waitingCalls = [];
  holding = true;
  await mcp.pool.query("truncate api_tokens cascade");
  token = await mcp.createToken("read");
});

afterEach(async () => {
  finishAll();
  await mcp.disconnect();
  vi.restoreAllMocks();
});

/** An endpoint with limits of its own. Nothing waits too long unless a test says so. */
function open(options: LimiterOptions = {}) {
  const limiter = createLimiter({ waitMs: 120_000, ...options });
  const handle = createMcpEndpoint(testTools, limiter);
  mcp.handle = handle;
  return { limiter, handle };
}

const message = (name = "test_hold") =>
  JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name } });

function request(init: RequestInit & { token?: string; name?: string } = {}) {
  const { token: used = token.token, name, ...rest } = init;
  return new Request(mcp.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${used}`,
      "MCP-Protocol-Version": "2025-06-18",
    },
    body: message(name),
    ...rest,
  });
}

/** The same call with the newest protocol revision, which the SDK handles in another way. */
function newestRequest(init: RequestInit = {}) {
  const usual = request();
  const headers = new Headers(usual.headers);
  headers.set("MCP-Protocol-Version", "2026-07-28");
  headers.set("Mcp-Method", "tools/call");
  headers.set("Mcp-Name", "test_hold");
  const _meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
    "io.modelcontextprotocol/clientCapabilities": {},
  };
  const params = { name: "test_hold", arguments: {}, _meta };
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params });
  return new Request(mcp.url, { method: "POST", headers, body, ...init });
}

const reached = (check: () => void) => vi.waitFor(check, { timeout: 20_000, interval: 5 });

describe("the places of a user", () => {
  it.each<Version>(["2026-07-28", "2025-06-18"])(
    "are never more than four, and every call gets its turn (%s)",
    async (version) => {
      const { limiter } = open();
      const client = await mcp.connect(token.token, version);

      const results = Array.from({ length: 10 }, () => client.callTool({ name: "test_hold" }));
      await reached(() => expect(limiter.state(userId)).toEqual({ running: 4, waiting: 6 }));
      // Also with an answer that is a stream, the place is held while the tool works.
      await reached(() => expect(running).toBe(4));
      finishAll();

      for (const result of await Promise.all(results)) expect(result.isError).toBeFalsy();
      expect(calls).toBe(10);
      expect(most).toBe(4);
      await reached(() => expect(limiter.state(userId)?.running).toBe(0));
    },
  );

  it("answers 429 when nothing may wait", async () => {
    const { handle } = open({ atOnce: 1, waiting: 0 });
    const first = handle(request());
    await reached(() => expect(running).toBe(1));

    const refused = await handle(request());

    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("5");
    expect(await refused.json()).toEqual({ error: "too_many_requests" });
    finishAll();
    expect((await first).status).toBe(200);
  });

  it("answers 429 to one that waited too long", async () => {
    const { handle, limiter } = open({ atOnce: 1, waitMs: 1 });
    const first = handle(request());
    await reached(() => expect(running).toBe(1));

    expect((await handle(request())).status).toBe(429);

    expect(limiter.state(userId)).toEqual({ running: 1, waiting: 0 });
    finishAll();
    await first;
    expect(calls).toBe(1);
  });

  it("are free again after an error of a tool and of the endpoint", async () => {
    const { handle } = open({ atOnce: 1, waiting: 0 });
    const failed = await handle(request({ name: "test_fail" }));
    expect(await failed.text()).toContain("Something went wrong");

    // The second look at the token fails.
    const select = db.select.bind(db);
    let looks = 0;
    vi.spyOn(db, "select").mockImplementation(((...args: Parameters<typeof select>) => {
      if (++looks === 2) throw new Error("gone");
      return select(...args);
    }) as typeof db.select);
    expect((await handle(request())).status).toBe(500);

    finishAll();
    expect((await handle(request())).status).toBe(200);
  });

  it.each([
    ["2026-07-28", newestRequest],
    ["2025-06-18", request],
  ])("are held while a tool works, also after the client went away (%s)", async (_, send) => {
    const { handle, limiter } = open({ atOnce: 1 });
    const gone = new AbortController();
    const first = handle(send({ signal: gone.signal }));
    await reached(() => expect(running).toBe(1));
    const second = handle(request());
    await reached(() => expect(limiter.state(userId)?.waiting).toBe(1));

    gone.abort();
    // A third request goes all the way to the queue, which gives a place that is
    // given up too early the time to show.
    const third = handle(request());
    await reached(() => expect(limiter.state(userId)?.waiting).toBe(2));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(limiter.state(userId)).toEqual({ running: 1, waiting: 2 });
    expect(calls).toBe(1);
    finishAll();

    await first;
    expect((await second).status).toBe(200);
    expect((await third).status).toBe(200);
    expect(most).toBe(1);
    expect(limiter.state(userId)?.running).toBe(0);
  });

  it("are not waited for by a client that went away", async () => {
    const { handle, limiter } = open({ atOnce: 1 });
    const first = handle(request());
    await reached(() => expect(running).toBe(1));
    const gone = new AbortController();
    const second = handle(request({ signal: gone.signal }));
    await reached(() => expect(limiter.state(userId)?.waiting).toBe(1));

    gone.abort();

    expect((await second).status).toBe(499);
    expect(limiter.state(userId)).toEqual({ running: 1, waiting: 0 });
    finishAll();
    await first;
    expect(calls).toBe(1);
  });
});

describe("the requests per minute", () => {
  it("answers 429 above them, and takes the next minute again", async () => {
    let time = 0;
    const { handle } = open({ perWindow: 3, now: () => time });
    finishAll();
    const other = await mcp.createToken("read_write");
    expect((await handle(request())).status).toBe(200);
    // Refused ones count too, and so do all tokens of the user.
    expect((await handle(request({ method: "GET", body: undefined }))).status).toBe(405);
    expect((await handle(request({ token: other.token }))).status).toBe(200);

    time = 20_000;
    for (const used of [token.token, other.token]) {
      const refused = await handle(request({ token: used }));
      expect(refused.status).toBe(429);
      expect(refused.headers.get("retry-after")).toBe("40");
      expect(await refused.json()).toEqual({ error: "too_many_requests" });
    }
    expect(logged).toHaveLength(1);
    expect(String(logged[0])).toMatch(/^\S+ Rejected MCP request: limited$/);
    expect(calls).toBe(2);

    time = 60_000;
    expect((await handle(request())).status).toBe(200);
  });
});

describe("the second look at the token", () => {
  it("refuses one that was revoked while the body was still on its way", async () => {
    const { handle, limiter } = open();
    let body!: ReadableStreamDefaultController<Uint8Array>;
    let asked = false;
    const stream = new ReadableStream<Uint8Array>(
      { start: (controller) => void (body = controller), pull: () => void (asked = true) },
      new CountQueuingStrategy({ highWaterMark: 0 }),
    );
    const answer = handle(request({ body: stream, duplex: "half" } as RequestInit));
    // The body is read, so the first check has passed, and no place is held.
    await reached(() => expect(asked).toBe(true));
    expect(limiter.state(userId)?.running).toBe(0);

    await revokeApiToken(mcp.session, token.id, db);
    body.enqueue(new TextEncoder().encode(message()));
    body.close();

    const response = await answer;
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(calls).toBe(0);
    expect(limiter.state(userId)?.running).toBe(0);
  });

  it("refuses one that was revoked while the request waited", async () => {
    const { handle, limiter } = open({ atOnce: 1 });
    const other = await mcp.createToken("read");
    const first = handle(request({ token: other.token }));
    await reached(() => expect(running).toBe(1));
    const second = handle(request());
    await reached(() => expect(limiter.state(userId)?.waiting).toBe(1));

    await revokeApiToken(mcp.session, token.id, db);
    finishAll();

    expect((await second).status).toBe(401);
    expect((await first).status).toBe(200);
    expect(calls).toBe(1);
  });

  it("counts no failed attempt", async () => {
    await revokeApiToken(mcp.session, token.id, db);
    for (let look = 0; look <= MAX_TOKEN_FAILURES; look++) {
      const seen = await authenticateToken(token.token, db, { again: true });
      expect(seen).toEqual({ status: "invalid" });
    }

    expect(await authenticateToken(token.token, db)).toEqual({ status: "invalid" });
  });

  // Last in this file, as it moves the window of the failed attempts.
  it("counts none in the endpoint either", async () => {
    const { handle, limiter } = open({ atOnce: 1 });
    const later = Date.now() + 3_600_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    const other = await mcp.createToken("read");
    const first = handle(request({ token: other.token }));
    await reached(() => expect(running).toBe(1));
    const second = handle(request());
    await reached(() => expect(limiter.state(userId)?.waiting).toBe(1));
    await revokeApiToken(mcp.session, token.id, db);
    finishAll();
    expect((await second).status).toBe(401);
    await first;

    // All attempts of the window are still there.
    for (let attempt = 0; attempt < MAX_TOKEN_FAILURES; attempt++) {
      expect((await handle(request())).status).toBe(401);
    }
    expect((await handle(request())).status).toBe(429);
  });
});
