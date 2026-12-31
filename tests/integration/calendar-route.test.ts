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
