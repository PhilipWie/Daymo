import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { defaultTimeZone } from "@/lib/time-zone";
import * as events from "@/server/services/events";
import { loadItem } from "@/server/services/records";

import { helpers } from "./support/history";
import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const { db, query, done, undo, undone, history, entry, emptyTrash, auditCount } = helpers(
  () => database,
);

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
  value(
    await events.createEvent(
      ui,
      { title: "Course", recurrenceRule: "FREQ=WEEKLY", ...hours, ...input },
      db(),
    ),
  );
const update = (id: string, input: object) => events.updateEvent(ui, id, input, db());
const move = (id: string, date: string, input: object) =>
  events.updateOccurrence(ui, id, date, input, db());
const cancel = (id: string, date: string, input: object = {}) =>
  events.cancelOccurrence(ui, id, date, input, db());
const reset = (id: string, date: string) => events.resetOccurrence(ui, id, date, {}, db());
const stored = async (id: string) => (await loadItem(db(), "event", id))!;
const exceptionsOf = async (id: string) => (await stored(id)).exceptions;
const range = async (from: string, to = from, timeZone?: string) =>
  value(await events.listEvents(ui, { from, to, timeZone }, db()));
const dates = async (from: string, to: string) =>
  (await range(from, to)).map((event) => event.occurrenceDate);
const starts = async (from: string, to: string) =>
  (await range(from, to)).map((event) => event.startsAt!.toISOString());

describe("a series", () => {
  it("keeps its local time across both clock changes, in its own zone", async () => {
    await make();
    expect(await starts("2026-03-23", "2026-04-05")).toEqual([
      "2026-03-23T08:00:00.000Z",
      "2026-03-30T07:00:00.000Z",
    ]);
    expect(await starts("2026-10-19", "2026-11-01")).toEqual([
      "2026-10-19T07:00:00.000Z",
      "2026-10-26T08:00:00.000Z",
    ]);

    await database.clear();
    await make({ timeZone: "America/New_York" });
    // New York changes three weeks before Berlin in spring.
    expect(await starts("2026-03-02", "2026-03-15")).toEqual([
      "2026-03-02T14:00:00.000Z",
      "2026-03-09T13:00:00.000Z",
    ]);
    expect(await starts("2026-10-26", "2026-11-08")).toEqual([
      "2026-10-26T13:00:00.000Z",
      "2026-11-02T14:00:00.000Z",
    ]);
  });

  it("is as long as its local times say, also over a clock change", async () => {
    await make({
      recurrenceRule: "FREQ=DAILY",
      start: "2026-03-28T01:30",
      end: "2026-03-28T03:30",
    });
    const [night] = await range("2026-03-29");
    // One hour of real time, from 01:30 to 03:30.
    expect([night!.startsAt!.toISOString(), night!.endsAt!.toISOString()]).toEqual([
      "2026-03-29T00:30:00.000Z",
      "2026-03-29T01:30:00.000Z",
    ]);
  });

  it("names occurrences by their date in its own zone", async () => {
    // Tuesday in Berlin, Monday evening in New York.
    await make({ start: "2026-03-02T23:00", end: "2026-03-02T23:30", timeZone: "America/New_York" });
    const [first] = await range("2026-03-03");
    expect(first).toMatchObject({ occurrenceDate: "2026-03-02", changed: false });
  });

  it("skips months without day 31 and years without 29 February", async () => {
    await make({
      recurrenceRule: "FREQ=MONTHLY",
      start: "2026-01-31T09:00",
      end: "2026-01-31T10:00",
    });
    expect(await dates("2026-01-01", "2026-04-10")).toEqual(["2026-01-31", "2026-03-31"]);

    await database.clear();
    await make({ recurrenceRule: "FREQ=YEARLY", startDate: "2024-02-29", endDate: "2024-02-29", start: undefined, end: undefined });
    expect(await dates("2027-02-01", "2027-03-10")).toEqual([]);
    expect(await dates("2028-02-01", "2028-03-10")).toEqual(["2028-02-29"]);
  });

  it("ends by COUNT and UNTIL, and counts a start that does not match", async () => {
    await make({ recurrenceRule: "FREQ=WEEKLY;BYDAY=WE;COUNT=3" });
    expect(await dates("2026-03-01", "2026-05-31")).toEqual([
      "2026-03-02",
      "2026-03-04",
      "2026-03-11",
    ]);
    const lastDay = () => query("select recurrence_last_day::text as day from events");
    expect(await lastDay()).toEqual([{ day: "2026-03-11" }]);

    await database.clear();
    await make({ recurrenceRule: "FREQ=WEEKLY;UNTIL=20260316" });
    expect(await dates("2026-03-01", "2026-05-31")).toEqual([
      "2026-03-02",
      "2026-03-09",
      "2026-03-16",
    ]);
    expect(await dates("2026-06-01", "2026-06-30")).toEqual([]);
    expect(await lastDay()).toEqual([{ day: "2026-03-16" }]);
  });

  it("includes an occurrence that reaches into the range", async () => {
    await make({
      recurrenceRule: "FREQ=WEEKLY",
      start: undefined,
      end: undefined,
      startDate: "2026-03-02",
      endDate: "2026-03-04",
    });
    expect(await dates("2026-03-11", "2026-03-12")).toEqual(["2026-03-09"]);
  });

  it("refuses an UNTIL before its start and too long occurrences", async () => {
    const create = (input: object) =>
      events.createEvent(ui, { title: "No", ...hours, ...input }, db());
    expect(await create({ recurrenceRule: "FREQ=DAILY;UNTIL=20260101" })).toMatchObject({
      reason: "recurrence_ends_before_start",
    });
    expect(
      await create({ recurrenceRule: "FREQ=YEARLY", end: "2026-04-10T10:00" }),
    ).toMatchObject({ reason: "series_too_long" });
    expect(await create({ recurrenceRule: "FREQ=HOURLY" })).toMatchObject({
      reason: "invalid_input",
      problem: "frequency",
    });
  });
});

describe("one occurrence", () => {
  it("is changed, moved, cancelled and reset", async () => {
    const { id } = await make();
    await done(move(id, "2026-03-09", { title: "Exam" }));
    await done(cancel(id, "2026-03-16"));
    await done(move(id, "2026-03-23", { start: "2026-04-02T12:00", end: "2026-04-02T13:00" }));

    const listed = await range("2026-03-02", "2026-03-29");
    expect(listed.map((e) => [e.occurrenceDate, e.title, e.changed])).toEqual([
      ["2026-03-02", "Course", false],
      ["2026-03-09", "Exam", true],
    ]);
    expect(await dates("2026-03-23", "2026-03-29")).toEqual([]);
    // Moved into a range from outside of it.
    expect((await range("2026-04-02")).map((e) => e.occurrenceDate)).toEqual(["2026-03-23"]);
    expect((await stored(id)).version).toBe(4);

    await done(reset(id, "2026-03-16"));
    expect(await dates("2026-03-16", "2026-03-16")).toEqual(["2026-03-16"]);
  });

  it("becomes all-day and follows the series again when nothing differs", async () => {
    const { id } = await make();
    await done(move(id, "2026-03-09", { startDate: "2026-03-10", endDate: "2026-03-10" }));
    expect((await range("2026-03-10"))[0]).toMatchObject({
      allDay: true,
      startDate: "2026-03-10",
      occurrenceDate: "2026-03-09",
    });

    await done(
      move(id, "2026-03-09", {
        start: "2026-03-09T09:00",
        end: "2026-03-09T10:00",
        timeZone: defaultTimeZone,
      }),
    );
    expect(await exceptionsOf(id)).toEqual({});
  });

  it("is refused if the series does not have it, or with an old version", async () => {
    const { id } = await make();
    expect(await cancel(id, "2026-03-10")).toMatchObject({ reason: "not_an_occurrence" });
    expect(await cancel(id, "tomorrow")).toMatchObject({ reason: "invalid_input" });
    await done(cancel(id, "2026-03-09"));
    expect(await move(id, "2026-03-09", { title: "No" })).toEqual({ status: "not_found" });
    expect(await cancel(id, "2026-03-16", { expectedVersion: 1 })).toMatchObject({
      status: "conflict",
    });
    expect(await update(id, { title: "No", expectedVersion: 1 })).toMatchObject({
      status: "conflict",
    });

    const single = await make({ recurrenceRule: null });
    expect(await cancel(single.id, "2026-03-02")).toMatchObject({ reason: "not_recurring" });
  });

  it("is one of at most 500", async () => {
    const { id } = await make({ recurrenceRule: "FREQ=DAILY" });
    await query(
      `insert into event_exceptions (event_id, occurrence_date, cancelled)
       select '${id}', date '2026-03-02' + n, true from generate_series(1, 500) as n`,
    );
    expect(await cancel(id, "2026-03-02")).toMatchObject({ reason: "too_many_exceptions" });
    // One that there is can still change.
    await done(reset(id, "2026-03-03"));
    await done(cancel(id, "2026-03-02"));
  });
});

describe("changing the series", () => {
  it("applies to all occurrences without an own value, and keeps them", async () => {
    const { id } = await make();
    await done(move(id, "2026-03-09", { title: "Exam" }));
    await done(
      update(id, { title: "Seminar", start: "2026-03-02T11:00", end: "2026-03-02T12:00" }),
    );
    const listed = await range("2026-03-02", "2026-03-10");
    expect(listed.map((e) => [e.title, e.startsAt!.toISOString()])).toEqual([
      ["Seminar", "2026-03-02T10:00:00.000Z"],
      ["Exam", "2026-03-09T10:00:00.000Z"],
    ]);
  });

  it("names the changed dates that would be lost, and removes them only if told", async () => {
    const { id } = await make();
    await done(move(id, "2026-03-09", { title: "Exam" }));
    const later = { start: "2026-03-03T09:00", end: "2026-03-03T10:00" };
    const named = {
      status: "invalid",
      reason: "exceptions_without_occurrence",
      dates: ["2026-03-09"],
    };
    const before = await auditCount();
    expect(await update(id, later)).toEqual(named);
    expect(await update(id, { recurrenceRule: "FREQ=MONTHLY" })).toEqual(named);
    expect(await update(id, { recurrenceRule: null })).toEqual(named);
    expect(await auditCount()).toBe(before);

    const { changeId } = await done(update(id, { ...later, dropExceptions: true }));
    expect(await exceptionsOf(id)).toEqual({});
    await undone(changeId);
    expect(await exceptionsOf(id)).toEqual({ "2026-03-09": { title: "Exam" } });
  });

  it("makes the changed first occurrence the single event when the rule ends", async () => {
    const { id } = await make();
    await done(move(id, "2026-03-02", { title: "Kick-off" }));
    const { changeId } = await done(update(id, { recurrenceRule: null }));
    expect(await stored(id)).toMatchObject({
      title: "Kick-off",
      recurrenceRule: null,
      exceptions: {},
    });
    await undone(changeId);
    expect(await stored(id)).toMatchObject({
      title: "Course",
      exceptions: { "2026-03-02": { title: "Kick-off" } },
    });
  });
});

describe("undo and trash of a series", () => {
  it("takes back one date and leaves the others", async () => {
    const { id } = await make();
    const first = await done(move(id, "2026-03-09", { title: "Exam", notes: "Room 2" }));
    await done(cancel(id, "2026-03-16"));

    const back = await undone(first.changeId);
    expect(await exceptionsOf(id)).toEqual({ "2026-03-16": { cancelled: true } });
    // And again.
    await undone(back.changeId);
    expect(Object.keys(await exceptionsOf(id))).toEqual(["2026-03-09", "2026-03-16"]);
  });

  it("conflicts only if the same date changed later", async () => {
    const { id } = await make();
    const first = await done(move(id, "2026-03-09", { title: "Exam" }));
    await done(move(id, "2026-03-09", { title: "Test" }));
    expect(await undo(first.changeId)).toMatchObject({
      status: "conflict",
      conflicts: [{ fields: [{ field: "exceptions" }] }],
    });
    expect((await entry(first.changeId)).undo).toEqual({
      possible: false,
      reason: "changed_since",
    });
  });

  // The exceptions that the rows of a change store.
  const storedDates = async (changeId: string) => {
    const [row] = await query<{ before: { exceptions: object }; after: { exceptions: object } }>(
      `select before, after from audit_log where change_id = '${changeId}'`,
    );
    return [row!.before.exceptions, row!.after.exceptions];
  };
  const exam = { title: "Exam" };
  const off = { cancelled: true };

  it("stores only the date of a change, and undo and redo keep the others", async () => {
    const { id } = await make();
    await done(cancel(id, "2026-03-02"));
    const added = await done(move(id, "2026-03-09", exam));
    await done(cancel(id, "2026-03-16"));
    expect(await storedDates(added.changeId)).toEqual([{}, { "2026-03-09": exam }]);
    const changed = await done(move(id, "2026-03-09", { title: "Test" }));
    expect(await storedDates(changed.changeId)).toEqual([
      { "2026-03-09": exam },
      { "2026-03-09": { title: "Test" } },
    ]);
    const removed = await done(reset(id, "2026-03-09"));
    expect(await storedDates(removed.changeId)).toEqual([{ "2026-03-09": { title: "Test" } }, {}]);
    // Later changes of this date stand against it, those of other dates do not.
    expect(await undo(added.changeId)).toMatchObject({ status: "conflict" });

    const others = { "2026-03-02": off, "2026-03-16": off };
    const all = { ...others, "2026-03-09": { title: "Test" } };
    const back = await undone(removed.changeId);
    expect(await exceptionsOf(id)).toEqual(all);
    expect(await storedDates(back.changeId)).toEqual([{}, { "2026-03-09": { title: "Test" } }]);
    const again = await undone(back.changeId);
    expect(await exceptionsOf(id)).toEqual(others);
    await undone(again.changeId);
    expect(await exceptionsOf(id)).toEqual(all);
  });

  it("stores no dates for a change of the series itself", async () => {
    const { id } = await make();
    await done(cancel(id, "2026-03-09"));
    const renamed = await done(update(id, { title: "Renamed" }));
    expect(await storedDates(renamed.changeId)).toEqual([{}, {}]);
    const trashed = await done(events.trashEvent(ui, id, {}, db()));
    expect(await storedDates(trashed.changeId)).toEqual([{}, {}]);
    await undone(trashed.changeId);
    await undone(renamed.changeId);
    expect(await stored(id)).toMatchObject({ title: "Course", exceptions: { "2026-03-09": off } });
  });

  describe("a row from before, which stores all dates", () => {
    const old = { "2026-03-02": { title: "Start" } };
    async function oldRow() {
      const { id } = await make();
      await done(move(id, "2026-03-02", { title: "Start" }));
      const { changeId } = await done(move(id, "2026-03-09", exam));
      await query(
        `update audit_log set
           before = jsonb_set(before, '{exceptions}', '${JSON.stringify(old)}'),
           after = jsonb_set(after, '{exceptions}', '${JSON.stringify({ ...old, "2026-03-09": exam })}')
         where change_id = '${changeId}'`,
      );
      return { id, changeId };
    }

    it("is taken back and made again beside later changes of other dates", async () => {
      const { id, changeId } = await oldRow();
      await done(cancel(id, "2026-03-16"));
      // Also a date that the row stores, but did not touch.
      await done(move(id, "2026-03-02", { title: "Kick-off" }));
      const others = { "2026-03-02": { title: "Kick-off" }, "2026-03-16": off };
      const back = await undone(changeId);
      expect(await exceptionsOf(id)).toEqual(others);
      await undone(back.changeId);
      expect(await exceptionsOf(id)).toEqual({ ...others, "2026-03-09": exam });
    });

    it("conflicts with a later change of its date", async () => {
      const { id, changeId } = await oldRow();
      await done(move(id, "2026-03-09", { title: "Test" }));
      expect(await undo(changeId)).toMatchObject({ status: "conflict" });
    });
  });

  it("shows only the dates of a change", async () => {
    const { id } = await make();
    await done(cancel(id, "2026-03-09"));
    const { changeId } = await done(cancel(id, "2026-03-16"));
    const [item] = (await entry(changeId)).items;
    expect(item!.fields).toEqual([
      { field: "exceptions", before: {}, after: { "2026-03-16": { cancelled: true } } },
    ]);
    // The creation cannot be undone, the two cancelled dates since stand against it.
    const possible = (await history()).entries.map((found) => found.undo.possible);
    expect(possible).toEqual([true, true, false]);
  });

  it("takes back a change of the series and its creation", async () => {
    const created = await done<{ id: string }>(
      events.createEvent(
        ui,
        { title: "Course", recurrenceRule: "FREQ=DAILY;COUNT=2", ...hours },
        db(),
      ),
    );
    const { id } = created.value;
    const changed = await done(update(id, { recurrenceRule: "FREQ=DAILY;COUNT=5" }));
    await undone(changed.changeId);
    expect(await dates("2026-03-01", "2026-03-31")).toEqual(["2026-03-02", "2026-03-03"]);
    expect(await query("select recurrence_last_day::text as day from events")).toEqual([
      { day: "2026-03-03" },
    ]);
  });

  it("does not leave a changed date outside the series", async () => {
    const { id } = await make();
    const changed = await done(update(id, { recurrenceRule: "FREQ=DAILY" }));
    await done(cancel(id, "2026-03-03"));
    expect(await undo(changed.changeId)).toEqual({
      status: "refused",
      reason: "event_exception_without_occurrence",
    });
  });

  it("goes to the trash and back, and leaves no text when deleted for good", async () => {
    const { id } = await make();
    await done(move(id, "2026-03-09", { title: "Secret exam", notes: "Secret room" }));
    await done(events.trashEvent(ui, id, {}, db()));
    expect(await range("2026-03-09")).toEqual([]);
    expect(await cancel(id, "2026-03-16")).toEqual({ status: "not_found" });
    await done(events.restoreEvent(ui, id, {}, db()));
    expect((await range("2026-03-09"))[0]!.title).toBe("Secret exam");

    await done(events.trashEvent(ui, id, {}, db()));
    await emptyTrash();
    expect(await query("select 1 from event_exceptions")).toEqual([]);
    const log = await query("select before, after from audit_log");
    expect(JSON.stringify(log)).not.toContain("Secret");
  });

  // Invented load: the limit is far above what it takes.
  it("reads ranges with old series quickly", async () => {
    await make({
      recurrenceRule: "FREQ=DAILY",
      start: "1900-01-01T09:00",
      end: "1900-01-01T10:00",
    });
    await range("2999-01-01");
    const before = performance.now();
    expect(await range("2999-01-01", "2999-04-10")).toHaveLength(100);
    expect(performance.now() - before).toBeLessThan(1000);
  });
});

describe("changed dates that lie far apart", () => {
  const first = { start: "2026-01-01T09:00", end: "2026-01-01T10:00" };
  const daily = { recurrenceRule: "FREQ=DAILY", ...first };

  it("survive a change, its undo, the trash and the way back", async () => {
    const { id } = await make(daily);
    await done(cancel(id, "2026-03-09"));
    await done(cancel(id, "2060-03-09"));
    const before = await exceptionsOf(id);

    const renamed = await done(update(id, { title: "Renamed" }));
    expect(await exceptionsOf(id)).toEqual(before);
    await undone(renamed.changeId);
    expect(await stored(id)).toMatchObject({ title: "Course", exceptions: before });

    const trashed = await done(events.trashEvent(ui, id, {}, db()));
    await undone(trashed.changeId);
    expect(await stored(id)).toMatchObject({ deletedAt: null, exceptions: before });
    expect(await dates("2060-03-08", "2060-03-10")).toEqual(["2060-03-08", "2060-03-10"]);
  });

  it("does not let one occurrence end more than 31 days after it starts", async () => {
    const { id } = await make();
    const refused = { status: "invalid", reason: "series_too_long", fields: ["end"] };
    expect(await move(id, "2026-03-09", { end: "2226-03-09T10:00" })).toMatchObject(refused);
    expect(await move(id, "2026-03-09", { end: "2026-04-10T10:00" })).toMatchObject(refused);
    await done(move(id, "2026-03-09", { end: "2026-04-09T10:00" }));
    const days = { startDate: "2026-03-09", endDate: "2026-04-10" };
    expect(await move(id, "2026-03-16", days)).toMatchObject({ fields: ["endDate"] });
  });

  it("refuses an undo that would bring back a longer occurrence", async () => {
    const { id } = await make();
    await done(move(id, "2026-03-09", { title: "Exam" }));
    const removed = await done(reset(id, "2026-03-09"));
    // As saved before the limit applied to single occurrences.
    const longer = `{"allDay": true, "startDate": "2026-03-09", "endDate": "2026-05-09"}`;
    await query(
      `update audit_log set before = jsonb_set(before, '{exceptions,2026-03-09}', '${longer}')
       where change_id = '${removed.changeId}'`,
    );
    expect(await undo(removed.changeId)).toMatchObject({ reason: "event_series_too_long" });
  });

  // Invented load: the limits are far above what it takes.
  it("reads many series quickly and refuses too many", async () => {
    const insert = (count: number) =>
      query(
        `insert into events (calendar_id, title, notes, all_day, starts_at, ends_at, timezone, recurrence_rule)
         select (select id from calendars limit 1), 'x', '', false, '2026-01-01 08:00Z',
           '2026-01-01 09:00Z', 'Europe/Berlin', 'FREQ=DAILY' from generate_series(1, ${count})`,
      );
    await insert(events.maxExpandedSeries);
    const before = performance.now();
    expect(await range("2026-03-02", "2026-03-04")).toHaveLength(3 * events.maxExpandedSeries);
    expect(performance.now() - before).toBeLessThan(5000);

    await insert(1);
    const day = { from: "2026-03-02", to: "2026-03-02" };
    expect(await events.listEvents(ui, day, db())).toMatchObject({
      status: "invalid",
      reason: "too_many_entries",
    });
  });
});
