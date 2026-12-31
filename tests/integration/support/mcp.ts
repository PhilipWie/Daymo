// A local server for `/mcp` with a new database, a user and a real client. The
// test file mocks `getDb` to return `db`.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";
import { createMcpEndpoint } from "@/server/mcp/endpoint";
import { createLimiter } from "@/server/mcp/limit";
import type { Author } from "@/server/services/actor";
import { createApiToken } from "@/server/services/api-tokens";
import { findSession, login, type Session } from "@/server/services/auth";
import { createInitialUser } from "@/server/services/initial-user";

import { createTestDatabase } from "./database";

export type Version = "2026-07-28" | "2025-11-25" | "2025-06-18" | "2025-03-26";

export async function openMcp() {
  const database = await createTestDatabase();
  await migrateDatabase(database.url);
  const pool = new Pool({ connectionString: database.url });
  pool.on("error", () => {});
  const db = drizzle(pool, { schema, casing: "snake_case" });
  const password = randomBytes(18).toString("base64url");
  await createInitialUser("system", database.url, {
    DAYMO_USERNAME: "demo",
    DAYMO_INITIAL_PASSWORD: password,
  });
  const entered = await login("ui", { username: "demo", password }, db);
  if (entered.status !== "ok") throw new Error(entered.status);
  const { rows } = await pool.query("select id from users");
  const userId = rows[0].id as string;
  // A real one: creating a token checks that it is still usable.
  const session: Session = (await findSession("ui", entered.token, db))!;
  const ui: Author = { actor: "ui", userId };
  const clients: Client[] = [];
  // A test file makes more requests in a minute than one agent may.
  const handle = createMcpEndpoint(undefined, createLimiter({ perWindow: Infinity }));

  /** Passes requests to the route handler, as Next.js does. */
  const server = createServer((incoming, outgoing) => {
    const headers = new Headers();
    for (let at = 0; at < incoming.rawHeaders.length; at += 2) {
      headers.append(incoming.rawHeaders[at]!, incoming.rawHeaders[at + 1]!);
    }
    const bodyless = incoming.method === "GET" || incoming.method === "HEAD";
    const request = new Request(new URL(incoming.url!, mcp.url), {
      method: incoming.method,
      headers,
      ...(!bodyless && { body: Readable.toWeb(incoming) as ReadableStream, duplex: "half" }),
    });
    void mcp.handle(request).then(async (response) => {
      // A refused request leaves its body unread, which would block the connection.
      outgoing.writeHead(response.status, {
        ...Object.fromEntries(response.headers),
        Connection: "close",
      });
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  const mcp = {
    pool,
    db,
    session,
    sessionToken: entered.token,
    ui,
    url: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`),
    /** How the local server handles a request. */
    handle,
    async createToken(scope: "read" | "read_write", name: string = scope) {
      const made = await createApiToken(session, { name, scope, currentPassword: password }, db);
      if (made.status !== "ok") throw new Error(made.status);
      const { rows } = await pool.query("select id from api_tokens order by id desc limit 1");
      return { token: made.token, id: rows[0].id as string };
    },
    async connect(token: string, version: Version = "2026-07-28") {
      const client = new Client(
        { name: "test", version: "1.0.0" },
        version === "2026-07-28"
          ? { versionNegotiation: { mode: { pin: version } } }
          : { supportedProtocolVersions: [version] },
      );
      await client.connect(
        new StreamableHTTPClientTransport(mcp.url, {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      );
      clients.push(client);
      return client;
    },
    async disconnect() {
      await Promise.all(clients.splice(0).map((client) => client.close()));
    },
    async close() {
      server.close();
      await pool.end();
      await database.drop();
    },
  };
  return mcp;
}
