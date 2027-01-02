// An event with a time zone that this server does not know, and limits that only
// matter together.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { defaultTimeZone } from "@/lib/time-zone";
import * as events from "@/server/services/events";
import { loadItem } from "@/server/services/records";
import * as tasks from "@/server/services/tasks";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

let database: ServiceDatabase;
const { db, query, done, undo } = helpers(() => database);

beforeAll(async () => {
  database = await openServiceDatabase();
  await query(`insert into users (id, username, password_hash) values ('${userId}', 'demo', 'no-login')`);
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
  value(await events.createEvent(ui, { title: "Course", ...hours, ...input }, db()));
const weekly = (input: object = {}) => make({ recurrenceRule: "FREQ=WEEKLY", ...input });
const change = (id: string, date: string, input: object) =>
  events.updateOccurrence(ui, id, date, input, db());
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
      const listed = value(await events.listEvents(ui, { ...march, timeZone: zone }, db()));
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

    const renamed = await done(events.updateEvent(ui, series.id, { title: "New" }, db()));
    await done(change(series.id, "2026-03-16", { title: "Other" }));
    await done(events.cancelOccurrence(ui, series.id, "2026-03-23", {}, db()));
    expect((await stored(series.id)).timezone).toBe(unknown);
    expect(await undo(renamed.changeId)).toMatchObject({ status: "ok" });
    await done(events.trashEvent(ui, series.id, {}, db()));
    await done(events.restoreEvent(ui, series.id, {}, db()));

    // New times without a zone are in that of the user.
    await done(
      events.updateEvent(
        ui,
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

describe("replacing a zone that this server does not know", () => {
  const unknown = "Mars/Olympus_Mons";
  const forget = (id: string) =>
    query(`update events set timezone = '${unknown}' where id = '${id}'`);
  const exceptionRows = (id: string) =>
    query(`select occurrence_date::text, title, notes, all_day, starts_at, ends_at, timezone
      from event_exceptions where event_id = '${id}'`);

  // Tuesday there, Monday in Berlin.
  async function tuesdayInAuckland() {
    const series = await weekly({
      start: "2026-03-03T09:00",
      end: "2026-03-03T10:00",
      timeZone: "Pacific/Auckland",
    });
    await done(events.cancelOccurrence(ui, series.id, "2026-03-10", {}, db()));
    await forget(series.id);
    return series;
  }

  it("asks about the dates that the zone of the user does not have", async () => {
    const series = await tuesdayInAuckland();
    const times = {
      start: "2026-03-02T22:00",
      end: "2026-03-02T23:00",
      timeZone: "Europe/Berlin",
    };
    expect(await events.updateEvent(ui, series.id, times, db())).toMatchObject({
      status: "invalid",
      reason: "exceptions_without_occurrence",
      dates: ["2026-03-10"],
    });
    await done(events.updateEvent(ui, series.id, { title: "New" }, db()));
  });

  it("lets a rename and a move to the trash be undone", async () => {
    const series = await tuesdayInAuckland();
    const renamed = await done(events.updateEvent(ui, series.id, { title: "New" }, db()));
    expect(await undo(renamed.changeId)).toMatchObject({ status: "ok" });
    const trashed = await done(events.trashEvent(ui, series.id, {}, db()));
    expect(await undo(trashed.changeId)).toMatchObject({ status: "ok" });
  });

  it.each([
    // The series is unknown, and the date has its own zone.
    ["America/New_York", "Europe/Berlin", false],
    // Both are unknown.
    ["Europe/Berlin", "America/New_York", true],
  ])("keeps the times of a moved date on a new title (%s, %s)", async (zone, own, both) => {
    const series = await weekly({
      start: "2026-03-02T03:00",
      end: "2026-03-02T04:00",
      timeZone: zone,
    });
    await done(
      change(series.id, "2026-03-09", {
        start: "2026-03-09T09:00",
        end: "2026-03-09T10:00",
        timeZone: own,
      }),
    );
    await forget(series.id);
    if (both) {
      await query(`update event_exceptions set timezone = '${unknown}'
        where event_id = '${series.id}'`);
    }
    const before = await exceptionRows(series.id);
    await done(change(series.id, "2026-03-09", { title: "Other" }));
    expect(await exceptionRows(series.id)).toEqual([{ ...before[0], title: "Other" }]);
  });

  it("does not end a counted series by another zone than the one that reads it", async () => {
    await query("update users set timezone = 'America/Los_Angeles'");
    // 31 March in Los Angeles, 1 April in Berlin.
    const series = await make({
      start: "2026-04-01T01:00",
      end: "2026-04-01T02:00",
      timeZone: "Europe/Berlin",
      recurrenceRule: "FREQ=MONTHLY;COUNT=3",
    });
    await forget(series.id);
    await done(events.updateEvent(ui, series.id, { title: "New" }, db()));
    const july = { from: "2026-07-20", to: "2026-07-31" };
    const listed = value(await events.listEvents(ui, july, db()));
    expect(listed.map((event) => event.occurrenceDate)).toEqual(["2026-07-31"]);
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
    expect(value(await events.listEvents(ui, march, db())).length).toBeGreaterThan(10);
    const less = await done(change(series.id, day(0), { notes: "short" }));
    expect(await change(series.id, day(0), { notes })).toMatchObject({
      status: "invalid",
    });
    // Undoing puts back no more than there was.
    const back = await done(undo(less.changeId));
    await done(undo(back.changeId));
    // With what another date got since, it would be more.
    await query(`update event_exceptions set notes = notes || 'x'
      where event_id = '${series.id}' and occurrence_date = '${day(1)}'`);
    expect(await undo(less.changeId)).toMatchObject({
      status: "refused",
      reason: "event_too_much_text",
    });
    await done(events.resetOccurrence(ui, series.id, day(10), {}, db()));
    expect(await undo(shorter.changeId)).toMatchObject({ status: "ok" });
  });

  it.each(["FREQ=MONTHLY", null])(
    "give back long text from before the limit after the rule became %s",
    async (recurrenceRule) => {
      const series = await weekly({ recurrenceRule: "FREQ=DAILY" });
      await query(`insert into event_exceptions (event_id, occurrence_date, notes)
        select '${series.id}', date '2026-03-02' + n, repeat('n', 20000)
        from generate_series(0, 14) n`);
      const changed = await done(
        events.updateEvent(ui, series.id, { recurrenceRule, dropExceptions: true }, db()),
      );
      expect(await undo(changed.changeId)).toMatchObject({ status: "ok" });
    },
  );

  it("refuse a range with too many single events or due tasks", async () => {
    await query(`insert into events (calendar_id, title, all_day, start_date, end_date)
      select (select id from calendars limit 1), 'Demo', true, '2026-03-02', '2026-03-02'
      from generate_series(1, ${events.maxListedEntries})`);
    await query(`insert into tasks (title, due_date, position)
      select 'Demo', '2026-03-02', 1 from generate_series(1, ${events.maxListedEntries})`);
    expect(await events.listEvents(ui, march, db())).toMatchObject({
      status: "ok",
    });
    expect(await tasks.listDueTasks(ui, march, db())).toMatchObject({
      status: "ok",
    });

    await make({
      startDate: "2026-03-03",
      endDate: "2026-03-03",
      start: undefined,
      end: undefined,
    });
    await done(tasks.createTask(ui, { title: "One more", dueDate: "2026-03-03" }, db()));
    const tooMany = { status: "invalid", reason: "too_many_entries" };
    expect(await events.listEvents(ui, march, db())).toMatchObject(tooMany);
    expect(await tasks.listDueTasks(ui, march, db())).toMatchObject(tooMany);

    // Completed ones are left out instead.
    await query(`update tasks set status = 'completed', completed_at = now()
      where title = 'One more'`);
    const withDone = await tasks.listDueTasks(ui, march, db(), { completed: true });
    expect(value(withDone)).toHaveLength(events.maxListedEntries);
  });
});
