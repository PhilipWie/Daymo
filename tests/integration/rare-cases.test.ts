// An event with a time zone that this server does not know, and limits that only
// matter together.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultTimeZone } from "@/lib/time-zone";
import * as events from "@/server/services/events";
import { loadItem } from "@/server/services/records";
import * as tasks from "@/server/services/tasks";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase, value } from "./support/services";

let database: ServiceDatabase;
const { db, query, done, undo } = helpers(() => database);

beforeAll(async () => {
  database = await openServiceDatabase();
  await query("insert into users (username, password_hash) values ('demo', 'no-login')");
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await query(`update users set timezone = '${defaultTimeZone}'`);
});

// A Monday.
const hours = { start: "2026-03-02T09:00", end: "2026-03-02T10:00" };
const make = async (input: object = {}) =>
  value(await events.createEvent("ui", { title: "Course", ...hours, ...input }, db()));
const weekly = (input: object = {}) => make({ recurrenceRule: "FREQ=WEEKLY", ...input });
const change = (id: string, date: string, input: object) =>
  events.updateOccurrence("ui", id, date, input, db());
const stored = async (id: string) => (await loadItem(db(), "event", id))!;
const march = { from: "2026-03-01", to: "2026-03-31" };

describe("a zone that this server does not know", () => {
  const unknown = "Mars/Olympus_Mons";
  const forget = async (id: string) => {
    await query(`update events set timezone = '${unknown}' where id = '${id}'`);
    await query(`update event_exceptions set timezone = '${unknown}'
      where event_id = '${id}' and timezone is not null`);
  };

  it("means the zone of the user, and leaves the other entries alone", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const series = await weekly({ title: "Lost" });
    await done(
      change(series.id, "2026-03-09", {
        start: "2026-03-09T11:00",
        end: "2026-03-09T12:00",
      }),
    );
    const single = await make({ title: "Once" });
    await make({ title: "Fine", timeZone: "America/New_York" });
    await forget(series.id);
    await forget(single.id);

    for (const zone of [undefined, "Europe/Berlin"]) {
      const listed = value(await events.listEvents("ui", { ...march, timeZone: zone }, db()));
      expect(listed.filter((e) => e.title === "Lost").map((e) => e.timezone)).toEqual(
        Array(5).fill(defaultTimeZone),
      );
      expect(listed.filter((e) => e.title === "Fine")).toHaveLength(1);
      expect(listed.find((e) => e.title === "Once")!.timezone).toBe(defaultTimeZone);
    }
    expect((await stored(series.id)).timezone).toBe(unknown);
    expect(log.mock.calls.length).toBeLessThanOrEqual(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain("Lost");
    log.mockRestore();
  });

  it("can be changed, deleted and brought back", async () => {
    const series = await weekly();
    await done(
      change(series.id, "2026-03-09", {
        start: "2026-03-09T11:00",
        end: "2026-03-09T12:00",
      }),
    );
    await forget(series.id);

    const renamed = await done(events.updateEvent("ui", series.id, { title: "New" }, db()));
    await done(change(series.id, "2026-03-16", { title: "Other" }));
    await done(events.cancelOccurrence("ui", series.id, "2026-03-23", {}, db()));
    expect((await stored(series.id)).timezone).toBe(unknown);
    expect(await undo(renamed.changeId)).toMatchObject({ status: "ok" });
    await done(events.trashEvent("ui", series.id, {}, db()));
    await done(events.restoreEvent("ui", series.id, {}, db()));

    // New times without a zone are in that of the user.
    await done(
      events.updateEvent(
        "ui",
        series.id,
        {
          start: "2026-03-02T08:00",
          end: "2026-03-02T09:00",
          dropExceptions: true,
        },
        db(),
      ),
    );
    expect(await stored(series.id)).toMatchObject({
      timezone: defaultTimeZone,
      startsAt: new Date("2026-03-02T07:00:00Z"),
    });
  });
});

describe("limits in combination", () => {
  const notes = "n".repeat(20_000);
  const day = (index: number) => `2026-03-${String(2 + index).padStart(2, "0")}`;

  it("refuse more than 200,000 characters over the changed dates of one event", async () => {
    const series = await weekly({ recurrenceRule: "FREQ=DAILY" });
    for (let index = 0; index < 9; index += 1) {
      await done(change(series.id, day(index), { notes }));
    }
    const shorter = await done(change(series.id, day(9), { notes }));
    expect(await change(series.id, day(10), { notes: "x" })).toMatchObject({
      status: "invalid",
      reason: "too_much_changed_text",
    });

    // What is above the limit, from before it, can be read and made smaller.
    await query(`insert into event_exceptions (event_id, occurrence_date, notes)
      values ('${series.id}', '${day(10)}', repeat('n', 20000))`);
    expect(value(await events.listEvents("ui", march, db())).length).toBeGreaterThan(10);
    const less = await done(change(series.id, day(0), { notes: "short" }));
    expect(await change(series.id, day(0), { notes })).toMatchObject({
      status: "invalid",
    });
    // Undoing would put the long text back.
    expect(await undo(less.changeId)).toMatchObject({
      status: "refused",
      reason: "event_too_much_text",
    });
    await done(events.resetOccurrence("ui", series.id, day(10), {}, db()));
    expect(await undo(shorter.changeId)).toMatchObject({ status: "ok" });
  });

  it("refuse a range with too many single events or due tasks", async () => {
    await query(`insert into events (calendar_id, title, all_day, start_date, end_date)
      select (select id from calendars limit 1), 'Demo', true, '2026-03-02', '2026-03-02'
      from generate_series(1, ${events.maxListedEntries})`);
    await query(`insert into tasks (title, due_date, position)
      select 'Demo', '2026-03-02', 1 from generate_series(1, ${events.maxListedEntries})`);
    expect(await events.listEvents("ui", march, db())).toMatchObject({
      status: "ok",
    });
    expect(await tasks.listDueTasks("ui", march, db())).toMatchObject({
      status: "ok",
    });

    await make({
      startDate: "2026-03-03",
      endDate: "2026-03-03",
      start: undefined,
      end: undefined,
    });
    await done(tasks.createTask("ui", { title: "One more", dueDate: "2026-03-03" }, db()));
    const tooMany = { status: "invalid", reason: "too_many_entries" };
    expect(await events.listEvents("ui", march, db())).toMatchObject(tooMany);
    expect(await tasks.listDueTasks("ui", march, db())).toMatchObject(tooMany);
  });
});
