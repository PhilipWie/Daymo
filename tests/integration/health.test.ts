import { createServer, type Socket } from "node:net";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { GET, dynamic } from "@/app/api/health/route";

import { createTestDatabase } from "./support/database";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let log: MockInstance<typeof console.error>;

beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(async () => {
  await database?.drop();
});
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  log.mockRestore();
  vi.unstubAllEnvs();
});

async function check(url: string) {
  vi.stubEnv("DATABASE_URL", url);
  const response = await GET();
  return {
    status: response.status,
    cache: response.headers.get("cache-control"),
    body: await response.json(),
  };
}

const unreachable = { status: 503, cache: "no-store", body: { status: "error" } };

/** A server that accepts connections and never answers, like a frozen database. */
async function silentServer() {
  const sockets: Socket[] = [];
  const server = createServer((socket) => sockets.push(socket));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `postgres://daymo:secret-marker@127.0.0.1:${port}/daymo`,
    sockets,
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

describe("GET /api/health", () => {
  it("is always dynamic", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("answers ok while the database answers", async () => {
    expect(await check(database.url)).toEqual({
      status: 200,
      cache: "no-store",
      body: { status: "ok" },
    });
    expect(log).not.toHaveBeenCalled();
  });

  it("answers error, and logs no connection details, when the database refuses", async () => {
    const url = new URL(database.url);
    url.password = "secret-marker";
    url.pathname = "/daymo_no_such_database";

    expect(await check(url.href)).toEqual(unreachable);

    const output = log.mock.calls.flat().join(" ");
    expect(output).toContain("Health check failed");
    for (const detail of ["secret-marker", "daymo_no_such_database", url.hostname, url.port]) {
      if (detail) expect(output).not.toContain(detail);
    }
  });

  it("answers error when DATABASE_URL is invalid", async () => {
    expect(await check("")).toEqual(unreachable);
  });

  it("gives up quickly and shares one connection when the database hangs", async () => {
    const server = await silentServer();
    try {
      const started = Date.now();
      const results = await Promise.all(Array.from({ length: 5 }, () => check(server.url)));

      expect(Date.now() - started).toBeLessThan(4_000);
      expect(results).toEqual(Array(5).fill(unreachable));
      expect(server.sockets).toHaveLength(1);

      // The next check tries again.
      expect(await check(server.url)).toEqual(unreachable);
      expect(server.sockets).toHaveLength(2);
    } finally {
      await server.close();
    }
  });
});
