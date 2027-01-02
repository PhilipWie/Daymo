// The MCP tools that change events, time blocks and the focus timer, with a real
// client over HTTP and a real database (M-MCP-01, M-MCP-03).
import { randomUUID } from "node:crypto";

import type { Client } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/server/db/client";
import type { Author } from "@/server/services/actor";
import * as events from "@/server/services/events";
import * as focus from "@/server/services/focus";
import { listHistory } from "@/server/services/history";
import * as tasks from "@/server/services/tasks";
import * as blocks from "@/server/services/time-blocks";
import { undoChange } from "@/server/services/undo";

import { openMcp } from "./support/mcp";
import { value } from "./support/services";

// The endpoint takes the database of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));

let mcp: Awaited<ReturnType<typeof openMcp>>;
let db: Database;
let ui: Author;
let client: Client;
let readToken: string;

beforeAll(async () => {
  mcp = await openMcp();
  ({ db, ui } = mcp);
  app.database = db;
});

afterAll(() => mcp?.close());

beforeEach(async () => {
  await mcp.pool.query(
    "truncate audit_log, focus_sessions, time_blocks, task_tags, tags, tasks, projects, events, event_exceptions, api_tokens cascade",
  );
  await mcp.pool.query("update users set timezone = 'Europe/Berlin'");
  readToken = (await mcp.createToken("read", "reader")).token;
  client = await mcp.connect((await mcp.createToken("read_write", "Helper")).token);
});

afterEach(() => mcp.disconnect());

type Entry = {
  id: string;
  title: string;
  start: string;
  end: string;
  version: number;
  occurrenceDate?: string;
  notes?: string;
  [key: string]: unknown;
};
type Session = { id: string; version: number; status: string; [key: string]: unknown };
type Answer = {
  event: Entry;
  occurrence: Entry | null;
  block: Entry;
  session: Session;
  entries: Entry[];
  slots: { start: string; end: string }[];
  [key: string]: unknown;
};

const textOf = (result: Awaited<ReturnType<Client["callTool"]>>) =>
  (result.content as { text: string }[])[0]!.text;
/** The answer of a call that must succeed. */
async function ok(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(textOf(result));
  return result.structuredContent as Answer;
}
/** The message of a call that must be refused. */
async function refused(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).toBe(true);
  return textOf(result);
}

const count = async (table: "events" | "time_blocks" | "focus_sessions") =>
  (await mcp.pool.query(`select count(*)::int as count from ${table}`)).rows[0].count as number;
const task = async (input: Record<string, unknown> = { title: "Write report" }) =>
  value(await tasks.createTask(ui, input, db));
const history = async () => value(await listHistory(ui, {}, db)).entries;
const listed = async (from: string, to = from) =>
  (await ok("list_events", { from, to })).entries;

const changing = [
  "create_event",
  "update_event",
  "complete_event",
  "schedule_task",
  "start_focus",
  "stop_focus",
];

/** Weekly, Mondays at 09:00, across the clock change on 2031-03-30. */
const weekly = () =>
  ok("create_event", {
    title: "Standup",
    notes: "Bring the numbers",
    start: "2031-03-17T09:00",
    end: "2031-03-17T09:30",
    recurrenceRule: "FREQ=WEEKLY",
  });

describe("who may change", () => {
  it("lists the tools with their annotations", async () => {
    const tools = (await client.listTools()).tools;
    const hints = Object.fromEntries(
      tools
        .filter((tool) => changing.includes(tool.name))
        .map(({ name, annotations }) => [
          name,
          [annotations?.readOnlyHint, annotations?.destructiveHint, annotations?.idempotentHint],
        ]),
    );

    expect(hints).toEqual({
      create_event: [false, false, false],
      update_event: [false, true, true],
      complete_event: [false, false, true],
      schedule_task: [false, true, false],
      start_focus: [false, true, false],
      stop_focus: [false, true, false],
    });
  });

  it("neither lists nor calls them for a token that may only read", async () => {
    const reader = await mcp.connect(readToken);

    const names = (await reader.listTools()).tools.map((tool) => tool.name);
    expect(names).toContain("get_event");
    for (const name of changing) {
      expect(names).not.toContain(name);
      await expect(reader.callTool({ name, arguments: {} })).rejects.toThrow(
        `Tool ${name} not found`,
      );
    }
    expect([await count("events"), await count("focus_sessions")]).toEqual([0, 0]);
  });
});

describe("create_event and get_event", () => {
  it("creates timed and all-day events", async () => {
    const made = await ok("create_event", {
      title: "Call",
      start: "2031-05-02T09:00",
      end: "2031-05-02T10:00",
      timeZone: "America/New_York",
    });
    expect(made).toMatchObject({
      created: true,
      timeZone: "Europe/Berlin",
      event: {
        title: "Call",
        start: "2031-05-02T15:00:00+02:00",
        eventTimeZone: "America/New_York",
        recurrenceRule: null,
        version: 1,
      },
    });
    // With offsets, the zone of the event stays the given one.
    const copied = await ok("create_event", {
      title: "Copy",
      start: made.event.start,
      end: made.event.end,
      timeZone: "America/New_York",
    });
    expect(copied.event).toMatchObject({ start: made.event.start, end: made.event.end });

    const days = await ok("create_event", {
      title: "Trip",
      startDate: "2031-05-02",
      endDate: "2031-05-04",
    });
    expect(days.event).toMatchObject({
      allDay: true,
      start: "2031-05-02",
      end: "2031-05-04",
      eventTimeZone: null,
    });
    expect(await refused("create_event", { title: "No times" })).toContain("start, end");
    expect(
      await refused("create_event", {
        title: "Backwards",
        start: "2031-05-02T10:00",
        end: "2031-05-02T09:00",
      }),
    ).toContain("end is before the start");
    expect(
      await refused("create_event", {
        title: "Twice on the clock",
        start: "2031-10-26T02:30:00+01:00",
        end: "2031-10-26T03:30:00+01:00",
      }),
    ).toContain("shows twice");
    expect(await count("events")).toBe(3);
  });

  it("gives an event whole, with what differs in its occurrences", async () => {
    const notes = `${"🌱".repeat(250)}\nThe last line.`;
    const { event } = await ok("create_event", {
      title: "Plan",
      notes,
      start: "2031-03-17T09:00",
      end: "2031-03-17T09:30",
      recurrenceRule: "FREQ=WEEKLY",
    });
    expect(event.notesTruncated).toBe(true);
    value(
      await events.updateOccurrence(ui, event.id, "2031-03-24", { notes: `${notes} Own` }, db),
    );
    value(await events.cancelOccurrence(ui, event.id, "2031-03-31", {}, db));

    const found = await ok("get_event", { id: event.id, occurrenceDate: "2031-03-24" });
    expect(found).toMatchObject({
      event: { notes, recurrenceRule: "FREQ=WEEKLY", eventTimeZone: "Europe/Berlin", version: 3 },
      occurrence: { notes: `${notes} Own`, occurrenceDate: "2031-03-24", changed: true },
      changedOccurrences: [
        { occurrenceDate: "2031-03-24", cancelled: false, notesTruncated: true },
        { occurrenceDate: "2031-03-31", cancelled: true },
      ],
      changedOccurrenceCount: 2,
    });
    expect(
      (await ok("get_event", { id: event.id, occurrenceDate: "2031-03-31" })).occurrence,
    ).toBeNull();
    expect(await refused("get_event", { id: event.id, occurrenceDate: "2031-03-25" })).toContain(
      "no occurrence",
    );
    expect(await refused("get_event", { id: randomUUID() })).toContain("list_events");
    const single = await ok("create_event", {
      title: "Once",
      startDate: "2031-05-02",
      endDate: "2031-05-02",
    });
    expect(
      await refused("get_event", { id: single.event.id, occurrenceDate: "2031-05-02" }),
    ).toContain("does not repeat");
  });

  it("creates one event for the same key, also in parallel", async () => {
    const args = {
      title: "Once",
      startDate: "2031-05-02",
      endDate: "2031-05-02",
      idempotencyKey: "request-1",
    };
    const answers = await Promise.all([1, 2, 3].map(() => ok("create_event", args)));

    expect(new Set(answers.map((answer) => answer.event.id)).size).toBe(1);
    expect(answers.filter((answer) => answer.created)).toHaveLength(1);
    expect(await count("events")).toBe(1);

    value(await events.trashEvent(ui, answers[0]!.event.id, {}, db));
    expect(await refused("create_event", args)).toContain("is in the trash");
  });
});

describe("update_event", () => {
  it("keeps a weekly 09:00 at 09:00 across a clock change", async () => {
    await weekly();

    expect((await listed("2031-03-24", "2031-03-31")).map((entry) => entry.start)).toEqual([
      "2031-03-24T09:00:00+01:00",
      "2031-03-31T09:00:00+02:00",
    ]);
  });

  it("changes and cancels one occurrence, and leaves the others alone", async () => {
    const { event } = await weekly();

    const moved = await ok("update_event", {
      id: event.id,
      version: 1,
      scope: "occurrence",
      occurrenceDate: "2031-03-24",
      title: "Moved",
      // As list_events answers it.
      start: "2031-03-24T11:00:00+01:00",
      end: "2031-03-24T11:30:00+01:00",
    });
    expect(moved).toMatchObject({
      changed: true,
      event: { title: "Standup", version: 2 },
      occurrence: { title: "Moved", start: "2031-03-24T11:00:00+01:00", changed: true },
    });
    const gone = await ok("update_event", {
      id: event.id,
      version: 2,
      scope: "occurrence",
      occurrenceDate: "2031-03-31",
      cancel: true,
    });
    expect(gone).toMatchObject({ changed: true, occurrence: null });

    expect((await listed("2031-03-17", "2031-04-07")).map((one) => [one.title, one.start])).toEqual([
      ["Standup", "2031-03-17T09:00:00+01:00"],
      ["Moved", "2031-03-24T11:00:00+01:00"],
      ["Standup", "2031-04-07T09:00:00+02:00"],
    ]);
    expect(
      await refused("update_event", {
        id: event.id,
        version: 3,
        scope: "occurrence",
        occurrenceDate: "2031-03-31",
        title: "Back",
      }),
    ).toContain("is cancelled");

    // The user undoes the last change, which the token is named for.
    const [last] = await history();
    expect(last).toMatchObject({ actor: "mcp", tokenName: "Helper" });
    expect((await undoChange(ui, last!.changeId, db)).status).toBe("ok");
    expect((await listed("2031-03-31")).map((one) => one.start)).toEqual([
      "2031-03-31T09:00:00+02:00",
    ]);
  });

  it("loses changed occurrences only with agreement", async () => {
    const { event } = await weekly();
    value(await events.updateOccurrence(ui, event.id, "2031-03-24", { title: "Own" }, db));
    const change = {
      id: event.id,
      version: 2,
      scope: "series",
      start: "2031-03-18T09:00",
      end: "2031-03-18T09:30",
      moveSeries: true,
    };

    const message = await refused("update_event", change);
    expect(message).toContain("2031-03-24");
    expect(message).toContain("Ask the user");
    expect(message).toContain("dropChangedOccurrences: true");
    expect(message).toContain("start on 2031-03-18 instead of 2031-03-17");
    expect(value(await events.getEvent(ui, event.id, db)).version).toBe(2);

    const done = await ok("update_event", { ...change, dropChangedOccurrences: true });
    expect(done.event).toMatchObject({ start: "2031-03-18T09:00:00+01:00" });
    expect(done.event.version).toBeGreaterThan(2);
    expect(value(await events.getEvent(ui, event.id, db)).exceptions).toEqual({});
  });

  it("refuses a scope that does not fit, and writes nothing on an old version", async () => {
    const series = (await weekly()).event;
    const single = (
      await ok("create_event", {
        title: "Once",
        start: "2031-05-02T09:00",
        end: "2031-05-02T10:00",
      })
    ).event;
    const change = (args: object) => refused("update_event", { version: 1, title: "New", ...args });

    expect(await change({ id: series.id, scope: "single" })).toContain("scope series");
    expect(await change({ id: single.id, scope: "series" })).toContain("Use scope single");
    expect(
      await change({ id: single.id, scope: "occurrence", occurrenceDate: "2031-05-02" }),
    ).toContain("Use scope single");
    expect(await change({ id: series.id, scope: "occurrence" })).toContain("occurrenceDate");
    expect(
      await change({ id: series.id, scope: "occurrence", occurrenceDate: "2031-03-18" }),
    ).toContain("no occurrence");
    expect(
      await change({ id: series.id, scope: "series", occurrenceDate: "2031-03-17" }),
    ).toContain("only with scope occurrence");
    expect(await count("events")).toBe(2);
    expect((await history()).map((entry) => entry.actor)).toEqual(["mcp", "mcp"]);

    const notes = `${"a".repeat(250)} The last words.`;
    value(await events.updateEvent(ui, single.id, { title: "Newer", notes }, db));
    const message = await change({ id: single.id, scope: "single" });
    expect(message).toContain("nothing was changed");
    expect(message).toContain('"title":"Newer"');
    expect(message).toContain("The last words.");
    expect(message).toContain("version 2.");

    const renamed = await ok("update_event", {
      id: single.id,
      version: 2,
      scope: "single",
      // With an offset, as list_events answers it.
      start: "2031-05-02T11:00:00+02:00",
      end: "2031-05-02T12:00:00+02:00",
    });
    expect(renamed.event).toMatchObject({ title: "Newer", start: "2031-05-02T11:00:00+02:00" });
  });
});

describe("the days of a series", () => {
  const first = async (id: string) => (await ok("get_event", { id })).event;
  const change = (id: string, args: object) => ({ id, version: 1, scope: "series", ...args });
  const starts = async () =>
    (await listed("2031-03-17", "2031-03-31")).map((entry) => entry.start);

  it("are not moved by the date of a later occurrence unless agreed", async () => {
    const { event } = await weekly();
    const later = change(event.id, { start: "2031-03-31T10:00", end: "2031-03-31T10:30" });

    const message = await refused("update_event", later);
    expect(message).toContain("begins on 2031-03-17");
    expect(message).toContain("from 2031-03-17T09:00 to 2031-03-17T09:30 in Europe/Berlin");
    expect(message).toContain("send start and end on 2031-03-17");
    expect(message).toContain("moveSeries: true");
    expect(await starts()).toHaveLength(3);

    await ok("update_event", { ...later, moveSeries: true });
    expect(await starts()).toEqual(["2031-03-31T10:00:00+02:00"]);
  });

  it("stay with a new time of day on the first day", async () => {
    const { event } = await weekly();

    await ok("update_event", change(event.id, { start: "2031-03-17T10:00", end: "2031-03-17T10:30" }));

    expect(await starts()).toEqual([
      "2031-03-17T10:00:00+01:00",
      "2031-03-24T10:00:00+01:00",
      "2031-03-31T10:00:00+02:00",
    ]);
  });

  it("are kept for a series with a count, and by an end alone", async () => {
    const { event } = await ok("create_event", {
      title: "Course",
      start: "2031-03-17T09:00",
      end: "2031-03-17T10:00",
      recurrenceRule: "FREQ=WEEKLY;COUNT=3",
    });
    for (const times of [
      { start: "2031-03-24T09:00", end: "2031-03-24T10:00" },
      { end: "2031-03-24T10:00" },
    ]) {
      expect(await refused("update_event", change(event.id, times))).toContain(
        "begins on 2031-03-17",
      );
    }
    expect((await first(event.id)).version).toBe(1);
    const longer = await ok("update_event", change(event.id, { end: "2031-03-17T11:00" }));
    expect(longer.event.end).toBe("2031-03-17T11:00:00+01:00");
  });

  it("count both days of an event across midnight", async () => {
    const { event } = await ok("create_event", {
      title: "Night shift",
      start: "2031-03-17T22:00",
      end: "2031-03-18T02:00",
      recurrenceRule: "FREQ=WEEKLY",
    });
    const oneDay = change(event.id, { start: "2031-03-17T20:00", end: "2031-03-17T23:00" });
    const message = await refused("update_event", oneDay);
    expect(message).toContain("The first day stays");
    expect(message).not.toContain("lost");
    expect(message).not.toContain("send start and end");
    await ok("update_event", change(event.id, { start: "2031-03-17T23:00", end: "2031-03-18T03:00" }));
  });

  it("are kept for an all-day series", async () => {
    const { event } = await ok("create_event", {
      title: "Bins",
      startDate: "2031-03-17",
      endDate: "2031-03-17",
      recurrenceRule: "FREQ=WEEKLY",
    });
    for (const dates of [
      { startDate: "2031-03-24", endDate: "2031-03-24" },
      { endDate: "2031-03-18" },
    ]) {
      expect(await refused("update_event", change(event.id, dates))).toContain(
        "from 2031-03-17 to 2031-03-17",
      );
    }
    const later = change(event.id, { start: "2031-03-24T07:00", end: "2031-03-24T07:15" });
    expect(await refused("update_event", later)).toContain("on another day");
    // To timed on the first day.
    await ok("update_event", change(event.id, { start: "2031-03-17T07:00", end: "2031-03-17T07:15" }));
  });

  it("are those of the zone of the series", async () => {
    // Monday evening in New York is Tuesday in Berlin.
    const { event } = await ok("create_event", {
      title: "Call",
      start: "2031-03-17T21:00",
      end: "2031-03-17T22:00",
      timeZone: "America/New_York",
      recurrenceRule: "FREQ=WEEKLY",
    });
    expect(event.start).toBe("2031-03-18T02:00:00+01:00");
    const tuesday = change(event.id, { start: "2031-03-18T20:00", end: "2031-03-18T21:00" });
    expect(await refused("update_event", tuesday)).toContain("begins on 2031-03-17");
    const moved = await ok(
      "update_event",
      change(event.id, {
        start: "2031-03-18T01:00:00+01:00",
        end: "2031-03-18T02:00:00+01:00",
      }),
    );
    expect(moved.event).toMatchObject({
      start: "2031-03-18T01:00:00+01:00",
      eventTimeZone: "America/New_York",
    });
  });

  it("are kept when only the zone changes", async () => {
    const { event } = await ok("create_event", {
      title: "Backup",
      start: "2031-03-17T01:00",
      end: "2031-03-17T02:00",
      recurrenceRule: "FREQ=WEEKLY",
    });
    const zone = (timeZone: string) => change(event.id, { timeZone });
    // Sunday evening in New York.
    expect(await refused("update_event", zone("America/New_York"))).toContain(
      "In America/New_York its times fall on other days",
    );
    const same = await ok("update_event", zone("Europe/London"));
    expect(same.event).toMatchObject({
      start: "2031-03-17T01:00:00+01:00",
      eventTimeZone: "Europe/London",
    });
  });

  it("are kept also with a new rule or none", async () => {
    const { event } = await weekly();
    const later = { start: "2031-03-24T09:00", end: "2031-03-24T09:30" };
    for (const recurrenceRule of ["FREQ=DAILY", null]) {
      expect(
        await refused("update_event", change(event.id, { ...later, recurrenceRule })),
      ).toContain("begins on 2031-03-17");
    }
    expect((await first(event.id)).version).toBe(1);
  });

  it("does not take a new start without the end", async () => {
    const { event } = await weekly();
    const days = await ok("create_event", {
      title: "Trip",
      startDate: "2031-05-02",
      endDate: "2031-05-04",
    });
    for (const args of [
      change(event.id, { start: "2031-03-17T08:00" }),
      { id: event.id, version: 1, scope: "occurrence", occurrenceDate: "2031-03-24", start: "2031-03-24T08:00" },
    ]) {
      expect(await refused("update_event", args)).toContain("Send both start and end");
    }
    const message = await refused("update_event", {
      id: days.event.id,
      version: 1,
      scope: "single",
      startDate: "2031-05-03",
    });
    expect(message).toContain("to 2031-05-04");
    expect(message).toContain("startDate and endDate");
    expect((await first(event.id)).version).toBe(1);
  });
});

describe("times of an event in another zone", () => {
  const newYork = () =>
    ok("create_event", {
      title: "Call",
      start: "2031-05-05T09:00",
      end: "2031-05-05T10:00",
      timeZone: "America/New_York",
      recurrenceRule: "FREQ=WEEKLY",
    });

  it("are read in the zone of the event, or by their offset", async () => {
    const { event } = await ok("create_event", {
      title: "Call",
      start: "2031-05-05T09:00",
      end: "2031-05-05T10:00",
      timeZone: "America/New_York",
    });
    const local = await ok("update_event", {
      id: event.id,
      version: 1,
      scope: "single",
      start: "2031-05-05T11:00",
      end: "2031-05-05T12:00",
    });
    expect(local.event.start).toBe("2031-05-05T17:00:00+02:00");
    const listedTimes = (await listed("2031-05-05"))[0]!;
    const same = await ok("update_event", {
      id: event.id,
      version: 2,
      scope: "single",
      start: listedTimes.start,
      end: listedTimes.end,
    });
    expect(same.event).toMatchObject({ start: listedTimes.start, end: listedTimes.end });
  });

  it("are read in the zone that an occurrence has", async () => {
    const { event } = await newYork();
    const occurrence = { id: event.id, scope: "occurrence", occurrenceDate: "2031-05-12" };
    await ok("update_event", {
      ...occurrence,
      version: 1,
      start: "2031-05-12T09:00",
      end: "2031-05-12T10:00",
      timeZone: "Asia/Tokyo",
    });
    const local = await ok("update_event", {
      ...occurrence,
      version: 2,
      start: "2031-05-12T11:00",
      end: "2031-05-12T12:00",
    });
    // 11:00 in Tokyo.
    expect(local.occurrence).toMatchObject({
      start: "2031-05-12T04:00:00+02:00",
      eventTimeZone: "Asia/Tokyo",
    });
    const offset = await ok("update_event", {
      ...occurrence,
      version: 3,
      start: "2031-05-12T05:00:00+02:00",
      end: "2031-05-12T06:00:00+02:00",
    });
    expect(offset.occurrence).toMatchObject({ start: "2031-05-12T05:00:00+02:00" });
  });
});

describe("undo by the user", () => {
  const undo = async () => (await undoChange(ui, (await history())[0]!.changeId, db)).status;

  it("takes back the creation of an event", async () => {
    await ok("create_event", { title: "Once", startDate: "2031-05-02", endDate: "2031-05-02" });

    expect((await history())[0]).toMatchObject({ actor: "mcp", tokenName: "Helper" });
    expect(await undo()).toBe("ok");
    expect(await listed("2031-05-02")).toEqual([]);
  });

  it("is possible for a session only after its removal, as in the app", async () => {
    const { session } = await ok("start_focus");
    expect(await undo()).toBe("refused");
    await ok("stop_focus");
    expect(await undo()).toBe("refused");

    value((await focus.removeFocus(ui, session.id, {}, db)) as { status: "ok"; value: unknown });
    expect(await undo()).toBe("ok");
    expect(await count("focus_sessions")).toBe(1);
  });
});

describe("a failure after a write", () => {
  const fail = () => Promise.reject(new Error("broken"));
  afterEach(() => vi.restoreAllMocks());

  it("does not make a planned block look refused", async () => {
    const work = await task();
    vi.spyOn(tasks, "getTask").mockImplementation(fail);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const planned = await ok("schedule_task", {
      taskId: work.id,
      start: "2031-05-02T09:00",
      minutes: 30,
    });

    expect(planned).toMatchObject({ created: true, block: { title: "" } });
    expect(planned.note).toContain("was written");
  });

  it("says that the old session ended when the new one could not start", async () => {
    const { session } = await ok("start_focus");
    const start = focus.startFocus;
    let calls = 0;
    vi.spyOn(focus, "startFocus").mockImplementation((...args) =>
      ++calls > 1 ? fail() : start(...args),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const message = await refused("start_focus", {
      replace: { sessionId: session.id, version: 1, as: "cancel" },
    });

    expect(message).toContain("was ended (cancel), but the new one was not started");
    expect(message).not.toContain("broken");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("start_focus failed"));
  });
});

describe("schedule_task", () => {
  it("takes a free slot as it is, and names what overlaps", async () => {
    const work = await task({ title: "Write report", estimateMinutes: 45 });
    const free = await ok("find_free_slots", { from: "2031-05-02", to: "2031-05-02" });
    const { start } = free.slots[0]!;

    const planned = await ok("schedule_task", { taskId: work.id, start });
    expect(planned).toMatchObject({
      created: true,
      overlaps: [],
      overlapCount: 0,
      block: {
        kind: "time_block",
        title: "Write report",
        taskId: work.id,
        start,
        end: "2031-05-02T08:45:00+02:00",
        version: 1,
      },
    });
    const meeting = await ok("create_event", { title: "Meeting", start, end: free.slots[0]!.end });
    expect(meeting.event.start).toBe(start);
    await ok("create_event", { title: "Holiday", startDate: "2031-05-02", endDate: "2031-05-02" });

    const other = await task({ title: "Call" });
    const second = await ok("schedule_task", { taskId: other.id, start: "2031-05-02T08:15" });
    expect(second.block).toMatchObject({ end: "2031-05-02T08:45:00+02:00" });
    expect(second).toMatchObject({
      overlapCount: 2,
      overlaps: expect.arrayContaining([
        expect.objectContaining({ title: "Write report", start }),
        expect.objectContaining({ title: "Meeting", start }),
      ]),
    });
  });

  it("moves a block at its version, and keeps its length", async () => {
    const work = await task();
    const { block } = await ok("schedule_task", {
      taskId: work.id,
      start: "2031-05-02T09:00",
      minutes: 90,
    });

    const moved = await ok("schedule_task", {
      blockId: block.id,
      version: 1,
      start: "2031-05-03T10:00:00+02:00",
    });
    expect(moved).toMatchObject({
      created: false,
      changed: true,
      block: { start: "2031-05-03T10:00:00+02:00", end: "2031-05-03T11:30:00+02:00", version: 2 },
    });
    const old = await refused("schedule_task", {
      blockId: block.id,
      version: 1,
      start: "2031-05-04T10:00",
    });
    expect(old).toContain("nothing was changed");
    expect(old).toContain("version 2.");

    const [last] = await history();
    expect(last).toMatchObject({ actor: "mcp", tokenName: "Helper" });
    expect((await undoChange(ui, last!.changeId, db)).status).toBe("ok");
    expect((await listed("2031-05-02"))[0]).toMatchObject({ id: block.id });
  });

  it("says what to do about what it refuses", async () => {
    const work = await task();
    const start = "2031-05-02T09:00";
    expect(await refused("schedule_task", { taskId: randomUUID(), start })).toContain(
      "search_tasks",
    );
    expect(await refused("schedule_task", { taskId: work.id })).toContain("taskId and start");
    expect(
      await refused("schedule_task", { taskId: work.id, start, end: start, minutes: 5 }),
    ).toContain("minutes");
    expect(
      await refused("schedule_task", { taskId: work.id, start: "2031-05-02T09:00:30+02:00" }),
    ).toContain("full minutes");
    expect(await refused("schedule_task", { blockId: randomUUID(), start })).toContain("version");
    value(await tasks.completeTask(ui, work.id, {}, db));
    expect(await refused("schedule_task", { taskId: work.id, start })).toContain("completed");
    expect(await count("time_blocks")).toBe(0);
  });

  it("plans one block for the same key, and does not bring a removed one back", async () => {
    const work = await task();
    const args = { taskId: work.id, start: "2031-05-02T09:00", idempotencyKey: "request-1" };
    const answers = await Promise.all([1, 2, 3].map(() => ok("schedule_task", args)));

    expect(new Set(answers.map((answer) => answer.block.id)).size).toBe(1);
    expect(answers.filter((answer) => answer.created)).toHaveLength(1);
    expect(await count("time_blocks")).toBe(1);

    value(await blocks.removeBlock(ui, answers[0]!.block.id, {}, db));
    const message = await refused("schedule_task", args);
    expect(message).toContain("was removed");
    expect(message).not.toContain("restore_from_trash");
    expect(await count("time_blocks")).toBe(0);
  });
});

describe("the timer", () => {
  const rows = async () =>
    (await mcp.pool.query("select id, status from focus_sessions order by started_at")).rows;
  const overdue = () =>
    mcp.pool.query(
      `update focus_sessions set started_at = started_at - interval '1 day'
       where status = 'running'`,
    );

  it("never replaces a session unasked, nor another one than named", async () => {
    const work = await task();
    const first = await ok("start_focus", { taskId: work.id });
    expect(first).toMatchObject({
      created: true,
      session: { kind: "focus", status: "running", taskTitle: "Write report" },
    });

    const message = await refused("start_focus", { kind: "short_break" });
    for (const part of [first.session.id, "Write report", '"remainingSeconds"', '"version":1']) {
      expect(message).toContain(part);
    }
    expect(message).toContain("replace:");

    for (const replace of [
      { sessionId: randomUUID(), version: 1, as: "cancel" },
      { sessionId: first.session.id, version: 2, as: "cancel" },
    ]) {
      expect(await refused("start_focus", { replace })).toContain("nothing was started");
    }
    const replace = { sessionId: first.session.id, version: 1, as: "finish" };
    // The new one cannot start, so the old one goes on.
    expect(await refused("start_focus", { taskId: randomUUID(), replace })).toContain(
      "search_tasks",
    );
    expect(
      await refused("start_focus", { kind: "short_break", taskId: work.id, replace }),
    ).toContain("A break has no task");
    expect(await refused("start_focus", { kind: "short_break", minutes: 90, replace })).toContain(
      "minutes",
    );
    expect(await rows()).toEqual([{ id: first.session.id, status: "running" }]);

    const next = await ok("start_focus", { kind: "short_break", replace });
    expect(next).toMatchObject({
      created: true,
      replaced: { sessionId: first.session.id, as: "finish" },
      session: { kind: "short_break", status: "running" },
    });
    // The named one is over: the one that runs now stays.
    expect(await refused("start_focus", { replace })).toContain(next.session.id);
    expect((await rows()).map((row) => row.status)).toEqual(["completed", "running"]);
  });

  it("starts one session for the same key, also with a replacement", async () => {
    const args = { minutes: 50, idempotencyKey: "request-1" };
    const answers = await Promise.all([1, 2, 3].map(() => ok("start_focus", args)));
    expect(new Set(answers.map((answer) => answer.session.id)).size).toBe(1);
    expect(answers.filter((answer) => answer.created)).toHaveLength(1);

    const replacing = {
      replace: { sessionId: answers[0]!.session.id, version: 1, as: "cancel" },
      idempotencyKey: "request-2",
    };
    const both = await Promise.all([1, 2].map(() => ok("start_focus", replacing)));
    expect(both[0]!.session.id).toBe(both[1]!.session.id);
    expect((await rows()).map((row) => row.status)).toEqual(["cancelled", "running"]);

    // The first key again shows its session as it is now.
    const again = await ok("start_focus", args);
    expect(again).toMatchObject({ created: false, session: { status: "cancelled" } });
    expect(await count("focus_sessions")).toBe(2);
  });

  it("does not start a removed session again", async () => {
    const args = { idempotencyKey: "request-1" };
    const { session } = await ok("start_focus", args);
    await ok("stop_focus");
    value((await focus.removeFocus(ui, session.id, {}, db)) as { status: "ok"; value: unknown });

    const message = await refused("start_focus", args);
    expect(message).toContain("was removed");
    expect(message).not.toContain("restore_from_trash");
    expect(await count("focus_sessions")).toBe(0);
  });

  it("finishes or cancels what is active", async () => {
    expect(await ok("stop_focus")).toMatchObject({ session: null, stopped: false });

    const first = (await ok("start_focus")).session;
    const old = await refused("stop_focus", { version: 2, as: "cancel" });
    expect(old).toContain("nothing was changed");
    expect(await ok("stop_focus", { sessionId: first.id, version: 1 })).toMatchObject({
      stopped: true,
      session: { id: first.id, status: "completed" },
    });
    expect((await ok("stop_focus", { sessionId: first.id })).stopped).toBe(false);
    expect(await refused("stop_focus", { sessionId: first.id, as: "cancel" })).toContain(
      "is over already",
    );

    await ok("start_focus");
    expect(await ok("stop_focus", { as: "cancel" })).toMatchObject({
      stopped: true,
      session: { status: "cancelled" },
    });
    expect((await history())[0]).toMatchObject({ actor: "mcp", tokenName: "Helper" });
    expect(await refused("stop_focus", { sessionId: randomUUID() })).toContain("get_focus_status");
  });

  it("says that a session whose time was up was completed by itself", async () => {
    // Without naming it, the sessions of today are looked at.
    await ok("start_focus", { minutes: 1 });
    await mcp.pool.query("update focus_sessions set started_at = now() - interval '61 seconds'");
    const nothing = await ok("stop_focus");
    expect(nothing).toMatchObject({ session: null, stopped: false });
    expect(nothing.note).toContain("completed by itself");

    for (const args of [{ as: "cancel" }, { as: "cancel", version: 1 }, { version: 1 }]) {
      const { session } = await ok("start_focus");
      await overdue();
      const stopped = await ok("stop_focus", { sessionId: session.id, ...args });
      expect(stopped).toMatchObject({ stopped: false, session: { status: "completed" } });
      expect(stopped.note).toContain("completed by itself");
    }
  });
});

describe("complete_event", () => {
  const dentist = () =>
    ok("create_event", { title: "Dentist", start: "2031-03-17T09:00", end: "2031-03-17T09:30" });

  it("completes and reopens an event, which every reading tool says", async () => {
    const { event } = await dentist();
    expect(event.completed).toBe(false);

    const done = await ok("complete_event", { id: event.id, version: event.version });
    expect(done).toMatchObject({ changed: true, event: { completed: true, version: 2 } });
    // The old version: it is so already.
    const again = await ok("complete_event", { id: event.id, version: event.version });
    expect(again).toMatchObject({ changed: false, event: { completed: true, version: 2 } });

    expect(await listed("2031-03-17")).toMatchObject([{ completed: true }]);
    expect((await ok("get_event", { id: event.id })).event.completed).toBe(true);
    const day = await ok("get_day_overview", { date: "2031-03-17" });
    expect(day.entries).toMatchObject([{ completed: true }]);

    const open = await ok("complete_event", { id: event.id, completed: false });
    expect(open).toMatchObject({ changed: true, event: { completed: false } });
    expect((await history())[0]).toMatchObject({ actor: "mcp", items: [{ action: "reopen" }] });
  });

  it("completes one occurrence and no other", async () => {
    const { event } = await weekly();
    const done = await ok("complete_event", { id: event.id, occurrenceDate: "2031-03-24" });

    expect(done).toMatchObject({
      event: { completed: false },
      occurrence: { completed: true, occurrenceDate: "2031-03-24" },
    });
    const entries = await listed("2031-03-17", "2031-03-31");
    expect(entries.map((entry) => entry.completed)).toEqual([false, true, false]);
    const one = await ok("get_event", { id: event.id, occurrenceDate: "2031-03-24" });
    expect(one.occurrence!.completed).toBe(true);
  });

  it("says what to do instead", async () => {
    const single = (await dentist()).event;
    const series = (await weekly()).event;
    const call = (args: Record<string, unknown>) => refused("complete_event", args);

    expect(await call({ id: series.id })).toContain("Give the occurrenceDate");
    expect(await call({ id: single.id, occurrenceDate: "2031-03-17" })).toContain(
      "does not repeat",
    );
    expect(await call({ id: series.id, occurrenceDate: "2031-03-18" })).toContain(
      "no occurrence on this date",
    );
    expect(await call({ id: randomUUID() })).toContain("list_events");
    expect(await call({ id: single.id, version: 7 })).toContain("call again with version 1");
    await ok("update_event", {
      id: series.id,
      version: series.version,
      scope: "occurrence",
      occurrenceDate: "2031-03-24",
      cancel: true,
    });
    expect(await call({ id: series.id, occurrenceDate: "2031-03-24" })).toContain("is cancelled");
  });

  it("is not there for a token that may only read", async () => {
    const { event } = await dentist();
    const reader = await mcp.connect(readToken);
    const names = (await reader.listTools()).tools.map((tool) => tool.name);
    expect(names).not.toContain("complete_event");

    const result = await reader
      .callTool({ name: "complete_event", arguments: { id: event.id } })
      .catch((error: Error) => ({ isError: true, content: error.message }));
    expect(result.isError).toBe(true);
    const found = await reader.callTool({ name: "get_event", arguments: { id: event.id } });
    expect(found.structuredContent).toMatchObject({ event: { completed: false } });
  });
});
