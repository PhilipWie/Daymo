// The route of the calendar, against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown, loggedIn: true }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => (app.loggedIn ? { userId } : null),
  requireSession: async () => ({ userId }),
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
  it("answers the tasks of the days, in the zone of the user", async () => {
    const db = database.db;
    const create = async (input: object) => value(await tasks.createTask(ui, input, db));
    const call = await create({ title: "Call", dueDate: "2027-01-01" });
    await create({ title: "Party", dueDate: "2026-12-31", dueTime: "23:00", estimateMinutes: 120 });
    await create({ title: "Holiday", dueDate: "2027-01-01", lastDate: "2027-01-03" });
    await create({ title: "Later", dueDate: "2027-01-02" });

    const response = await get("?from=2027-01-01&to=2027-01-01");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body).toMatchObject({
      readAt: expect.any(Number),
      from: "2027-01-01",
      to: "2027-01-01",
      timeZone: "Europe/Berlin",
    });
    // One that runs over midnight also belongs to the next day.
    expect(body.tasks.map(({ title }: { title: string }) => title).sort()).toEqual(
      ["Call", "Holiday", "Party"],
    );
    expect(body.tasks).toContainEqual(
      expect.objectContaining({ id: call.id, version: call.version, occurrenceDate: null }),
    );
  });

  it("sends each date of a series", async () => {
    const input = { title: "Course", dueDate: "2027-03-22", recurrenceRule: "FREQ=WEEKLY" };
    const series = value(await tasks.createTask(ui, input, database.db));

    const body = await (await get("?from=2027-03-22&to=2027-04-04")).json();

    expect(body.tasks).toMatchObject([
      { id: series.id, date: "2027-03-22", occurrenceDate: "2027-03-22", repeats: true },
      { id: series.id, date: "2027-03-29", occurrenceDate: "2027-03-29", repeats: true },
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
