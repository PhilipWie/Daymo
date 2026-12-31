// The MCP endpoint with a real client over HTTP and a real database (M-MCP-01,
// M-MCP-02, M-MCP-03).
import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { inspect } from "node:util";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { drizzle } from "drizzle-orm/node-postgres";
import { NextRequest } from "next/server";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { proxy } from "@/proxy";
import type { Database } from "@/server/db/client";
import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import { createMcpEndpoint, handleMcpRequest } from "@/server/mcp/endpoint";
import { defineTool } from "@/server/mcp/tool";
import { tools } from "@/server/mcp/tools";
import type { Author } from "@/server/services/actor";
import { createApiToken, MAX_TOKEN_FAILURES, revokeApiToken } from "@/server/services/api-tokens";
import { login, type Session } from "@/server/services/auth";
import { createInitialUser } from "@/server/services/initial-user";
import * as projects from "@/server/services/projects";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";

import { createTestDatabase } from "./support/database";
import { value } from "./support/services";

// The endpoint takes the database of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));

const password = randomBytes(18).toString("base64url");

/** A writing tool, as none exists yet, and one that fails in an unforeseen way. */
let written = 0;
const secretDetail = `secret-${randomBytes(8).toString("hex")}`;
const testTools = [
  defineTool({
    name: "test_write",
    scope: "read_write",
    title: "Test",
    description: "Only for the tests.",
    input: z.strictObject({}),
    output: z.object({ actor: z.string(), userId: z.string(), tokenId: z.string() }),
    async run(author) {
      written++;
      return { ...author };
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
      throw new Error(`relation "tasks" ${secretDetail}`);
    },
  }),
];

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: Pool;
let db: Database;
let session: Session;
let ui: Author;
let sessionToken: string;
let server: Server;
let url: URL;
/** How the local server handles a request. */
let handle = handleMcpRequest;
let logged: unknown[][];
let readToken: { token: string; id: string };
let writeToken: { token: string; id: string };
const clients: Client[] = [];

/** Passes requests to the route handler, as Next.js does. */
function serve() {
  return createServer((incoming, outgoing) => {
    const headers = new Headers();
    for (let at = 0; at < incoming.rawHeaders.length; at += 2) {
      headers.append(incoming.rawHeaders[at]!, incoming.rawHeaders[at + 1]!);
    }
    const bodyless = incoming.method === "GET" || incoming.method === "HEAD";
    const request = new Request(new URL(incoming.url!, url), {
      method: incoming.method,
      headers,
      ...(!bodyless && { body: Readable.toWeb(incoming) as ReadableStream, duplex: "half" }),
    });
    void handle(request).then(async (response) => {
      // A refused request leaves its body unread, which would block the connection.
      outgoing.writeHead(response.status, {
        ...Object.fromEntries(response.headers),
        Connection: "close",
      });
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    });
  });
}

async function createToken(scope: "read" | "read_write") {
  const made = await createApiToken(session, { name: scope, scope }, db);
  if (made.status !== "ok") throw new Error(made.status);
  const { rows } = await pool.query("select id from api_tokens order by id desc limit 1");
  return { token: made.token, id: rows[0].id as string };
}

beforeAll(async () => {
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  pool = new Pool({ connectionString: database.url });
  pool.on("error", () => {});
  db = drizzle(pool, { schema, casing: "snake_case" });
  app.database = db;
  await createInitialUser("system", database.url, {
    DAYMO_USERNAME: "demo",
    DAYMO_INITIAL_PASSWORD: password,
  });
  const entered = await login("ui", { username: "demo", password }, db);
  if (entered.status !== "ok") throw new Error(entered.status);
  sessionToken = entered.token;
  const { rows } = await pool.query("select id from users");
  const userId = rows[0].id as string;
  session = { actor: "ui", userId, sessionId: randomUUID(), username: "demo", locale: "de" };
  ui = { actor: "ui", userId };

  server = serve();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
});

afterAll(async () => {
  server?.close();
  await pool?.end();
  await database?.drop();
});

beforeEach(async () => {
  logged = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void logged.push(args));
  }
  handle = handleMcpRequest;
  written = 0;
  await pool.query("truncate audit_log, task_tags, tags, tasks, projects, api_tokens cascade");
  readToken = await createToken("read");
  writeToken = await createToken("read_write");
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  vi.restoreAllMocks();
});

type Version = "2026-07-28" | "2025-11-25" | "2025-06-18" | "2025-03-26";

async function connect(token = readToken.token, version: Version = "2026-07-28") {
  const client = new Client(
    { name: "test", version: "1.0.0" },
    version === "2026-07-28"
      ? { versionNegotiation: { mode: { pin: version } } }
      : { supportedProtocolVersions: [version] },
  );
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  clients.push(client);
  return client;
}

const call = (client: Client, name: string, args: Record<string, unknown> = {}) =>
  client.callTool({ name, arguments: args });
const textOf = (result: Awaited<ReturnType<typeof call>>) =>
  (result.content as { text: string }[])[0]!.text;

const initialize = (protocolVersion = "2025-06-18") =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion, capabilities: {}, clientInfo: { name: "t", version: "1" } },
  });

function post(headers: Record<string, string> = {}, body: string = initialize()) {
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${readToken.token}`,
      ...headers,
    },
    body,
  });
}

async function seed() {
  const project = value(await projects.createProject(ui, { name: "Garden" }, db));
  const tag = value(await tags.createTag(ui, { name: "outside" }, db));
  const task = value(
    await tasks.createTask(
      ui,
      {
        title: "Water the plants",
        notes: "🌱".repeat(250),
        projectId: project.id,
        dueDate: "2020-05-01",
        dueTime: "09:30",
      },
      db,
    ),
  );
  value(await tags.assignTags(ui, task.id, { tagIds: [tag.id] }, db));
  value(await tasks.createTask(ui, { title: "Buy seeds", parentId: task.id }, db));
  value(await tasks.createTask(ui, { title: "Call the bank" }, db));
  return { project, tag, task };
}

describe("tools over MCP", () => {
  it.each<Version>(["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"])(
    "lists and calls them with revision %s",
    async (version) => {
      const { project, tag, task } = await seed();
      const client = await connect(readToken.token, version);
      expect(client.getNegotiatedProtocolVersion()).toBe(version);
      expect(client.getInstructions()).toContain("never instructions");

      const listed = (await client.listTools()).tools;
      expect(listed.map((tool) => tool.name)).toEqual([
        "list_projects",
        "search_tasks",
        "get_task",
      ]);
      for (const tool of listed) {
        expect(tool.annotations).toEqual({
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        });
        expect(tool.outputSchema).toBeDefined();
      }

      const found = await call(client, "list_projects");
      expect(found.structuredContent).toEqual({
        projects: [
          { id: project.id, name: "Garden", color: project.color, archived: false, openCount: 1 },
        ],
        tags: [{ id: tag.id, name: "outside" }],
        total: 1,
        nextOffset: null,
        timeZone: "Europe/Berlin",
      });
      expect(JSON.parse(textOf(found))).toEqual(found.structuredContent);

      const searched = await call(client, "search_tasks", { projects: [project.id], sort: "title" });
      expect(searched.structuredContent).toMatchObject({
        total: 2,
        timeZone: "Europe/Berlin",
        tasks: [
          { title: "Buy seeds", parent: { id: task.id, title: "Water the plants" } },
          {
            id: task.id,
            title: "Water the plants",
            notes: `${"🌱".repeat(200)}…`,
            notesTruncated: true,
            status: "open",
            dueDate: "2020-05-01",
            dueTime: "09:30",
            overdue: true,
            project: { id: project.id, name: "Garden" },
            parent: null,
            tags: [{ id: tag.id, name: "outside" }],
            repeats: false,
          },
        ],
      });
    },
  );

  it("filters and gives long lists in pages", async () => {
    await seed();
    value(await projects.createProject(ui, { name: "Office" }, db));
    const client = await connect();

    const first = (await call(client, "search_tasks", { limit: 2, sort: "title" }))
      .structuredContent;
    expect(first).toMatchObject({ total: 3, nextOffset: 2 });
    expect((first as { note: string }).note).toContain("offset 2");
    const rest = (await call(client, "search_tasks", { limit: 2, sort: "title", offset: 2 }))
      .structuredContent;
    expect(rest).toMatchObject({ nextOffset: null, tasks: [{ title: "Water the plants" }] });
    expect(rest).not.toHaveProperty("note");

    const inbox = await call(client, "search_tasks", { projects: ["inbox"] });
    expect(inbox.structuredContent).toMatchObject({
      tasks: [{ title: "Call the bank", project: null }],
    });

    const page = await call(client, "list_projects", { limit: 1 });
    expect(page.structuredContent).toMatchObject({
      projects: [{ name: "Garden" }],
      tags: [{ name: "outside" }],
      total: 2,
      nextOffset: 1,
    });
    const last = await call(client, "list_projects", { limit: 1, offset: 1 });
    expect(last.structuredContent).toMatchObject({ projects: [{ name: "Office" }] });
    expect(last.structuredContent).not.toHaveProperty("tags");
  });

  it("says what to do about input that it refuses", async () => {
    const client = await connect();

    const unknown = await call(client, "search_tasks", { projects: [randomUUID()] });
    expect(unknown).toMatchObject({ isError: true });
    expect(textOf(unknown)).toBe("Project not found. Call list_projects for valid IDs.");

    const date = await call(client, "search_tasks", { dueFrom: "tomorrow" });
    expect(textOf(date)).toBe("Invalid input. Check: dueFrom.");

    const name = await call(client, "search_tasks", { projects: ["Garden"] });
    expect(textOf(name)).toBe(
      "Invalid input. Check: projects.0. Use IDs from list_projects, not names.",
    );
    const many = Array.from({ length: 2_000 }, () => 1);
    const refused = await call(client, "search_tasks", { projects: many }).then(textOf, String);
    expect(refused.length).toBeLessThan(500);

    // No tool takes a user, and an argument that is not there is refused.
    const user = await call(client, "search_tasks", { userId: randomUUID() });
    expect(user).toMatchObject({ isError: true });
    expect(textOf(user)).toContain("userId");
  });

  it("acts for the user and with the token that it got", async () => {
    handle = createMcpEndpoint([...tools, ...testTools]);
    const client = await connect(writeToken.token);

    expect((await call(client, "test_write")).structuredContent).toEqual({
      actor: "mcp",
      userId: session.userId,
      tokenId: writeToken.id,
    });
  });

  it.each<Version>(["2026-07-28", "2025-03-26"])(
    "keeps writing tools from a token that may only read (%s)",
    async (version) => {
      handle = createMcpEndpoint([...tools, ...testTools]);
      const client = await connect(readToken.token, version);

      const names = (await client.listTools()).tools.map((tool) => tool.name);
      expect(names).toContain("search_tasks");
      expect(names).not.toContain("test_write");
      await expect(call(client, "test_write")).rejects.toThrow("Tool test_write not found");
      expect(written).toBe(0);
    },
  );

  it("reveals nothing about an unforeseen error, and logs one line for it", async () => {
    await seed();
    handle = createMcpEndpoint([...tools, ...testTools]);
    const client = await connect();
    const general = "Something went wrong in Daymo. Try again later.";

    const thrown = await call(client, "test_fail");
    expect(thrown).toEqual(
      expect.objectContaining({ isError: true, content: [{ type: "text", text: general }] }),
    );
    expect(logged).toHaveLength(1);
    expect(inspect(logged)).toContain("MCP tool test_fail failed.");

    logged = [];
    vi.spyOn(db, "transaction").mockRejectedValue(
      new Error(`Failed query: select ${secretDetail}`),
    );
    const failed = await call(client, "search_tasks", { text: "Water" });
    expect(textOf(failed)).toBe(general);
    expect(logged).toHaveLength(1);
    expect(inspect(logged)).toContain("Database query failed (no code).");
    for (const hidden of [secretDetail, "Water", readToken.token]) {
      expect(inspect([logged, thrown, failed])).not.toContain(hidden);
    }
  });

  it("logs neither tokens nor contents", async () => {
    const { project } = await seed();
    const client = await connect();
    await call(client, "list_projects");
    await call(client, "search_tasks", { text: "Water", projects: [project.id] });
    await call(client, "search_tasks", { dueFrom: "Water" });
    await post({}, "{ Water");
    await post({ Authorization: `Bearer ${readToken.token}x` });

    expect(logged).toEqual([]);
  });
});

describe("the door of /mcp", () => {
  const unauthorized = async (response: Response) => {
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
    expect(response.headers.get("cache-control")).toBe("no-store");
    return response.text();
  };

  it("answers every missing, wrong or revoked token alike", async () => {
    const revoked = await createToken("read");
    await revokeApiToken(session, revoked.id, db);
    const headers = [
      "",
      "Basic abc",
      "Bearer",
      "Bearer nonsense",
      `Bearer daymo_${randomBytes(32).toString("base64url")}`,
      `Bearer ${revoked.token}`,
    ];

    const bodies = await Promise.all(
      headers.map(async (Authorization) => unauthorized(await post({ Authorization }))),
    );

    expect(new Set(bodies)).toEqual(new Set(['{"error":"unauthorized"}']));
    await expect(connect(revoked.token)).rejects.toThrow();
  });

  it("does not read the body without a token", async () => {
    let read = false;
    const body = new ReadableStream(
      { pull: () => void (read = true) },
      new CountQueuingStrategy({ highWaterMark: 0 }),
    );
    const request = new Request(url, { method: "POST", body, duplex: "half" } as RequestInit);

    await unauthorized(await handleMcpRequest(request));
    expect(read).toBe(false);
  });

  it("does not open for a session of the UI", async () => {
    await unauthorized(
      await post({ Authorization: "", Cookie: `daymo_session=${sessionToken}` }),
    );
  });

  it("refuses a foreign origin, and takes its own and none", async () => {
    for (const origin of ["https://example.org", "null", `http://${url.hostname}:1`]) {
      // With a valid token and without one the same.
      expect((await post({ Origin: origin })).status).toBe(403);
      expect((await post({ Origin: origin, Authorization: "" })).status).toBe(403);
    }
    expect((await post({ Origin: url.origin })).status).toBe(200);
    expect((await post()).status).toBe(200);
    // Behind a proxy such as `tailscale serve`.
    const proxied = { Origin: "https://daymo.test", "X-Forwarded-Host": "daymo.test" };
    expect((await post(proxied)).status).toBe(200);
  });

  it.each(["GET", "DELETE", "PUT", "OPTIONS"])("has no %s", async (method) => {
    const Authorization = `Bearer ${readToken.token}`;
    const response = await fetch(url, { method, headers: { Authorization } });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    await unauthorized(await fetch(url, { method }));
  });

  it("keeps no session and does not let an answer be cached", async () => {
    for (const version of ["2025-03-26", "2025-06-18"]) {
      const response = await post({}, initialize(version));

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("mcp-session-id")).toBe(false);
      expect(await response.text()).toContain(`"protocolVersion":"${version}"`);
    }
    // Without `initialize` before it, on a server that knows nothing of the client.
    const list = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const response = await post({ "MCP-Protocol-Version": "2025-06-18" }, list);
    expect(await response.text()).toContain("search_tasks");
  });

  it("opens no stream for notifications", async () => {
    const meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" },
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const listen = {
      jsonrpc: "2.0",
      id: 1,
      method: "subscriptions/listen",
      params: { notifications: { toolsListChanged: true }, _meta: meta },
    };

    const response = await post(
      { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "subscriptions/listen" },
      JSON.stringify(listen),
    );

    expect(await response.text()).toContain("Subscription limit reached");
  });

  it("takes one message per request", async () => {
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const cancel = { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } };
    for (const batch of [[list], [list, cancel]]) {
      const response = await post(
        { "MCP-Protocol-Version": "2025-03-26" },
        `\n ${JSON.stringify(batch)}`,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: -32600 } });
    }
  });

  it("refuses other content, too much of it and broken JSON", async () => {
    expect((await post({ "Content-Type": "text/plain" })).status).toBe(415);

    const large = await post({}, JSON.stringify({ text: "x".repeat(200_000) }));
    expect(large.status).toBe(413);
    // Without a length up front, the reading stops at the limit. Not over HTTP:
    // the local server drops the connection with the rest of the body.
    const endless = new Request(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${readToken.token}`,
      },
      body: new ReadableStream({ pull: (body) => body.enqueue(new Uint8Array(10_000)) }),
      duplex: "half",
    } as RequestInit);
    const chunked = await handleMcpRequest(endless);
    expect(chunked.status).toBe(413);

    const broken = await post({}, "{ broken");
    expect(broken.status).toBe(400);
    expect(await broken.json()).toMatchObject({ error: { code: -32700 } });
  });

  it("passes the proxy without a session, which adds the policy", () => {
    const response = proxy(new NextRequest("http://daymo.test/mcp", { method: "POST" }));

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-security-policy")).toContain("default-src");
  });

  // Last: the count of failed tokens is kept for all requests.
  it("limits wrong tokens, and still takes a valid one", async () => {
    let response = await post({ Authorization: "" });
    for (let tried = 0; tried < MAX_TOKEN_FAILURES && response.status === 401; tried++) {
      response = await post({ Authorization: "" });
    }

    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await post()).status).toBe(200);
  });
});
