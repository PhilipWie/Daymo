// The route of the calendar, against a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as events from "@/server/services/events";
import * as tasks from "@/server/services/tasks";
import { listTrash } from "@/server/services/trash";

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
  it("answers the events and due tasks of the days, in the zone of the user", async () => {
    const db = database.db;
    const create = async (input: object) => value(await events.createEvent(ui, input, db));
    const timed = await create({
      title: "Party",
      start: "2026-12-31T23:00",
      end: "2027-01-01T01:00",
    });
    await create({ title: "Holiday", startDate: "2027-01-01", endDate: "2027-01-03" });
    await create({ title: "Later", startDate: "2027-01-02", endDate: "2027-01-02" });
    value(await tasks.createTask(ui, { title: "Call", dueDate: "2027-01-01" }, db));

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
        occurrenceDate: null,
        changed: false,
        completed: false,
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
const stored = () => events.listEvents(ui, range, database.db).then(value);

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

  it("completes and reopens an event at the expected version", async () => {
    await create();
    const done = await send({ type: "complete", id: eventId, input: { expectedVersion: 1 } });
    expect(done.result).toMatchObject({ status: "ok", item: { completed: true, version: 2 } });
    expect(done.snapshot.events).toMatchObject([{ completed: true }]);
    const late = await send({ type: "reopen", id: eventId, input: { expectedVersion: 1 } });
    expect(late.result).toMatchObject({ status: "conflict", current: { completed: true } });
    const open = await send({ type: "reopen", id: eventId, input: { expectedVersion: 2 } });
    expect(open.result).toMatchObject({ status: "ok", item: { completed: false, version: 3 } });
    expect((await post({ type: "complete", id: eventId, input: {}, range })).status).toBe(400);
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

describe("/api/calendar with a series", () => {
  const series = {
    id: eventId,
    title: "Course",
    // The clocks go forward between the first and the second date.
    start: "2027-03-22T09:00",
    end: "2027-03-22T10:00",
    timeZone: "Europe/Berlin",
    recurrenceRule: "FREQ=WEEKLY",
  };
  const date = "2027-03-29";
  const weeks = { from: "2027-03-22", to: "2027-04-04" };
  const act = async (body: object) => (await post({ ...body, range: weeks })).json();
  const begin = () => act({ type: "create", input: series });
  const change = (type: string, input: object = {}, on = date) =>
    act({ type, id: eventId, date: on, input: { expectedVersion: 1, ...input } });

  it("sends the occurrences, and what is of the series once", async () => {
    await begin();
    const response = await get(`?from=${weeks.from}&to=${weeks.to}`);
    const body = await response.json();
    expect(body.events).toMatchObject([
      { occurrenceDate: "2027-03-22", startsAt: "2027-03-22T08:00:00.000Z", changed: false },
      { occurrenceDate: date, startsAt: "2027-03-29T07:00:00.000Z" },
    ]);
    expect(body.events[0]).not.toHaveProperty("recurrenceRule");
    expect(body.series).toEqual({
      [eventId]: expect.objectContaining({
        recurrenceRule: "FREQ=WEEKLY",
        startsAt: "2027-03-22T08:00:00.000Z",
        occurrenceDate: null,
      }),
    });
  });

  it("changes, cancels and resets one occurrence", async () => {
    await begin();
    const updated = await change("updateOccurrence", { title: "Other room" });
    expect(updated.result).toMatchObject({ status: "ok", item: { title: "Course", version: 2 } });
    expect(updated.snapshot.events).toMatchObject([
      { title: "Course" },
      { title: "Other room", changed: true },
    ]);
    const cancelled = await change("cancelOccurrence", { expectedVersion: 2 });
    expect(cancelled.snapshot.events).toMatchObject([{ occurrenceDate: "2027-03-22" }]);
    const reset = await change("resetOccurrence", { expectedVersion: 3 });
    expect(reset.snapshot.events).toMatchObject([{}, { title: "Course", changed: false }]);
  });

  it("completes and reopens one occurrence, and says it in a conflict", async () => {
    await begin();
    const done = await change("completeOccurrence");
    expect(done.result).toMatchObject({ status: "ok", item: { completed: false, version: 2 } });
    expect(done.snapshot.events).toMatchObject([{ completed: false }, { completed: true }]);
    const late = await change("reopenOccurrence", { expectedVersion: 2 });
    expect(late.snapshot.events).toMatchObject([{ completed: false }, { completed: false }]);
    await change("completeOccurrence", { expectedVersion: 3 });
    const conflict = await change("reopenOccurrence");
    expect(conflict.result).toMatchObject({ status: "conflict", occurrence: { completed: true } });
  });

  it("answers a conflict with the series and the occurrence", async () => {
    await begin();
    await change("updateOccurrence", { title: "Theirs" });
    const reply = await change("updateOccurrence", { title: "Mine" });
    expect(reply.result).toMatchObject({
      status: "conflict",
      current: { title: "Course", recurrenceRule: "FREQ=WEEKLY", version: 2 },
      occurrence: { title: "Theirs", occurrenceDate: date },
    });
    await change("cancelOccurrence", { expectedVersion: 2 });
    const gone = await change("resetOccurrence");
    expect(gone.result).toMatchObject({ status: "conflict", occurrence: null });
  });

  it("names the dates that a new series would lose", async () => {
    await begin();
    await change("cancelOccurrence");
    const input = { recurrenceRule: "FREQ=MONTHLY", expectedVersion: 2 };
    const refused = await act({ type: "update", id: eventId, input });
    expect(refused.result).toMatchObject({
      status: "invalid",
      reason: "exceptions_without_occurrence",
      dates: [date],
    });
    const dropped = await act({
      type: "update",
      id: eventId,
      input: { ...input, dropExceptions: true },
    });
    expect(dropped.result.status).toBe("ok");
    const { version } = dropped.result.item;
    await act({ type: "trash", id: eventId, input: { expectedVersion: version } });
    expect(value(await listTrash(ui, {}, database.db)).entries).toMatchObject([
      { repeats: true },
    ]);
  });

  describe.each(["updateOccurrence", "cancelOccurrence", "resetOccurrence"])("%s", (type) => {
    const body = { type, id: eventId, date, input: { expectedVersion: 1 }, range: weeks };

    it("needs a session and the own origin", async () => {
      await begin();
      expect((await post(body, { Origin: "http://evil.test" })).status).toBe(403);
      app.loggedIn = false;
      expect((await post(body)).status).toBe(401);
      expect(value(await events.listEvents(ui, weeks, database.db))).toHaveLength(2);
    });

    it.each([
      ["no version", { ...body, input: {} }],
      ["no date", { ...body, date: undefined }],
      ["an unknown field", { ...body, actor: "system" }],
    ])("refuses %s", async (_name, given) => {
      await begin();
      expect((await post(given)).status).toBe(400);
    });

    it("refuses a date without an occurrence and unknown input", async () => {
      await begin();
      const wrong = await change(type, {}, "2027-03-30");
      expect(wrong.result).toMatchObject({ status: "invalid", reason: "not_an_occurrence" });
      const response = await post({ ...body, input: { expectedVersion: 1, calendarId: "x" } });
      // Without fields of its own, the route itself refuses them.
      if (type === "updateOccurrence") {
        expect((await response.json()).result).toMatchObject({ fields: ["calendarId"] });
      } else expect(response.status).toBe(400);
    });
  });
});
