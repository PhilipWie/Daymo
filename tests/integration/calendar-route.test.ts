// The route of the calendar, against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as events from "@/server/services/events";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown, loggedIn: true }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => (app.loggedIn ? {} : null),
  requireSession: async () => ({}),
}));
vi.mock("@/server/services/user-settings", () => ({
  readTimeZone: async () => "Europe/Berlin",
}));

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
beforeAll(async () => {
  database = await openServiceDatabase();
  app.database = database.db;
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  app.loggedIn = true;
});

const get = async (query: string) => {
  const { GET } = await import("@/app/api/calendar/route");
  return GET(new Request(`http://daymo.test/api/calendar${query}`));
};

describe("/api/calendar", () => {
  it("answers the events and due tasks of the days, in the zone of the user", async () => {
    const db = database.db;
    const create = async (input: object) => value(await events.createEvent("ui", input, db));
    const timed = await create({
      title: "Party",
      start: "2026-12-31T23:00",
      end: "2027-01-01T01:00",
    });
    await create({ title: "Holiday", startDate: "2027-01-01", endDate: "2027-01-03" });
    await create({ title: "Later", startDate: "2027-01-02", endDate: "2027-01-02" });
    value(await tasks.createTask("ui", { title: "Call", dueDate: "2027-01-01" }, db));

    const response = await get("?from=2027-01-01&to=2027-01-01");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      readAt: expect.any(Number),
      from: "2027-01-01",
      to: "2027-01-01",
      timeZone: "Europe/Berlin",
      tasks: [{ title: "Call" }],
    });
    expect(body.events).toEqual([
      {
        id: timed.id,
        title: "Party",
        notes: "",
        version: timed.version,
        allDay: false,
        startsAt: "2026-12-31T22:00:00.000Z",
        endsAt: "2027-01-01T00:00:00.000Z",
        timezone: "Europe/Berlin",
        startDate: null,
        endDate: null,
      },
      expect.objectContaining({ title: "Holiday", allDay: true, endDate: "2027-01-03" }),
    ]);
  });

  it.each([
    "",
    "?from=2027-01-01",
    "?from=2027-01-01&to=2027-06-01",
    "?from=2027-01-01&from=2027-01-02&to=2027-01-03",
    "?from=yesterday&to=2027-01-03",
  ])("refuses %s", async (query) => {
    const response = await get(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid" });
  });

  it("needs a session", async () => {
    app.loggedIn = false;
    expect((await get("?from=2027-01-01&to=2027-01-01")).status).toBe(401);
  });
});

const origin = "http://daymo.test";
const range = { from: "2027-01-01", to: "2027-01-07" };
const eventId = "0a000000-0000-4000-8000-000000000001";

const post = async (body: unknown, headers: Record<string, string> = {}) => {
  const { POST } = await import("@/app/api/calendar/route");
  return POST(
    new Request(`${origin}/api/calendar`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        Host: "daymo.test",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
};
const send = async (body: object) => (await post({ ...body, range })).json();

const input = { id: eventId, title: "Demo", startDate: "2027-01-02", endDate: "2027-01-02" };
const create = () => send({ type: "create", input });
const stored = () => events.listEvents("ui", range, database.db).then(value);

describe("POST /api/calendar", () => {
  it("creates, updates and trashes, and answers with the range", async () => {
    const created = await create();
    expect(created.result).toMatchObject({
      status: "ok",
      changed: true,
      changeId: expect.any(String),
      item: { id: eventId, title: "Demo", version: 1 },
    });
    expect(created.snapshot).toMatchObject({ ...range, events: [{ id: eventId }] });

    const updated = await send({
      type: "update",
      id: eventId,
      input: { title: "New", expectedVersion: 1 },
    });
    expect(updated.result).toMatchObject({
      status: "ok",
      item: { title: "New", version: 2 },
      versions: [{ id: eventId, from: 1, to: 2 }],
    });

    const trashed = await send({ type: "trash", id: eventId, input: { expectedVersion: 2 } });
    expect(trashed.result.status).toBe("ok");
    expect(trashed.snapshot.events).toEqual([]);
  });

  it("creates no second event when a create is sent again", async () => {
    await create();
    const again = await create();
    expect(again.result).toMatchObject({ status: "ok", changed: false, changeId: null });
    expect(await stored()).toHaveLength(1);
  });

  it.each(["update", "trash"])("answers a conflict of an %s with what is there", async (type) => {
    await create();
    await send({ type: "update", id: eventId, input: { title: "Other", expectedVersion: 1 } });
    const reply = await send({ type, id: eventId, input: { expectedVersion: 1 } });
    expect(reply.result).toMatchObject({ status: "conflict", current: { title: "Other" } });
    expect(await stored()).toMatchObject([{ title: "Other", deletedAt: null }]);
  });

  it("answers what is invalid, with the fields, and what is not found", async () => {
    await create();
    const reversed = await send({
      type: "update",
      id: eventId,
      input: { endDate: "2027-01-01", expectedVersion: 1 },
    });
    expect(reversed.result).toEqual({
      status: "invalid",
      reason: "end_before_start",
      fields: ["endDate"],
    });
    const unknown = await send({
      type: "update",
      id: eventId,
      input: { calendarId: "x", expectedVersion: 1 },
    });
    expect(unknown.result).toMatchObject({ status: "invalid", fields: ["calendarId"] });
    const missing = await send({
      type: "trash",
      id: "0a000000-0000-4000-8000-000000000009",
      input: { expectedVersion: 1 },
    });
    expect(missing.result).toEqual({ status: "not_found" });
  });

  it.each([
    ["an update without a version", { type: "update", id: eventId, input: { title: "X" }, range }],
    ["a trash without a version", { type: "trash", id: eventId, input: {}, range }],
    ["a create without an ID", { type: "create", input: { ...input, id: undefined }, range }],
    ["no range", { type: "create", input }],
    ["a range that is too long", { type: "create", input, range: { ...range, to: "2027-12-31" } }],
    ["an unknown field", { type: "create", input, range, actor: "system" }],
    ["an unknown type", { type: "restore", id: eventId, input: {}, range }],
  ])("refuses %s", async (_name, body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(await stored()).toEqual([]);
  });

  it("needs a session, the own origin, JSON and a body of limited size", async () => {
    const body = { type: "create", input, range };
    expect((await post(body, { Origin: "http://evil.test" })).status).toBe(403);
    expect((await post(body, { "Content-Type": "text/plain" })).status).toBe(415);
    const large = { ...body, input: { ...input, notes: "x".repeat(300_000) } };
    expect((await post(large)).status).toBe(413);
    app.loggedIn = false;
    expect((await post(body)).status).toBe(401);
    expect(await stored()).toEqual([]);
  });
});
