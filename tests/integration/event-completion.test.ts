// Completing events and single occurrences of a series (M-CAL-02, M-SAFE-02,
// M-SAFE-03), with a real database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { defaultTimeZone } from "@/lib/time-zone";
import * as events from "@/server/services/events";
import { loadItem } from "@/server/services/records";

import { helpers } from "./support/history";
import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const { db, query, done, undo, undone, history, emptyTrash, auditCount } = helpers(
  () => database,
);

beforeAll(async () => {
  database = await openServiceDatabase();
  await query(
    `insert into users (id, username, password_hash) values ('${userId}', 'demo', 'no-login')`,
  );
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await query(`update users set timezone = '${defaultTimeZone}'`);
});

// A Monday, before the clocks change on 2026-03-29.
const hours = { start: "2026-03-16T09:00", end: "2026-03-16T10:00" };
const single = async (input: object = {}) =>
  value(await events.createEvent(ui, { title: "Exam", ...hours, ...input }, db()));
const series = (input: object = {}) =>
  single({ title: "Course", recurrenceRule: "FREQ=WEEKLY", ...input });
const stored = async (id: string) => (await loadItem(db(), "event", id))!;
const completedDates = async (id: string) => Object.keys((await stored(id)).completions).sort();
const isCompleted = async (id: string) => !!(await stored(id)).completedAt;
const update = (id: string, input: object) => done(events.updateEvent(ui, id, input, db()));
const complete = (id: string) => done(events.completeEvent(ui, id, {}, db()));
const reopen = (id: string) => done(events.reopenEvent(ui, id, {}, db()));
const completeOn = (id: string, date: string) =>
  done(events.completeOccurrence(ui, id, date, {}, db()));
const reopenOn = (id: string, date: string) =>
  done(events.reopenOccurrence(ui, id, date, {}, db()));
const cancel = (id: string, date: string) => done(events.cancelOccurrence(ui, id, date, {}, db()));
const states = async (from: string, to: string) =>
  value(await events.listEvents(ui, { from, to }, db())).map((event) => [
    event.occurrenceDate,
    !!event.completedAt,
  ]);

/** Makes the entry of a change one as it was stored before events could be completed. */
const asBefore = (changeId: string) =>
  query(
    `update audit_log set before = before - 'completedAt' - 'completions',
       after = after - 'completedAt' - 'completions' where change_id = '${changeId}'`,
  );

describe("a single event", () => {
  it("is completed and opened again, each time with a new version and an audit entry", async () => {
    const event = await single();
    const completed = await complete(event.id);
    expect(completed.value).toMatchObject({ version: 2, completions: {} });
    expect(await isCompleted(event.id)).toBe(true);
    expect((await history()).entries[0]).toMatchObject({ items: [{ action: "complete" }] });

    const opened = await reopen(event.id);
    expect(opened.value).toMatchObject({ version: 3, completedAt: null });
    expect((await history()).entries[0]).toMatchObject({ items: [{ action: "reopen" }] });
  });

  it("changes nothing when it is so already, also with an old version", async () => {
    const event = await single();
    const opened = await events.reopenEvent(ui, event.id, { expectedVersion: 9 }, db());
    expect(opened).toMatchObject({ status: "ok", changeId: null });
    await complete(event.id);
    const count = await auditCount();

    const again = await events.completeEvent(ui, event.id, { expectedVersion: 1 }, db());
    expect(again).toMatchObject({ status: "ok", changeId: null, value: { version: 2 } });
    expect(await auditCount()).toBe(count);
  });

  it("refuses an old version, a series and what is in the trash", async () => {
    const event = await single();
    await update(event.id, { title: "Oral exam" });
    expect(await events.completeEvent(ui, event.id, { expectedVersion: 1 }, db())).toMatchObject({
      status: "conflict",
      current: { title: "Oral exam" },
    });
    expect(await events.completeEvent(ui, (await series()).id, {}, db())).toMatchObject({
      status: "invalid",
      reason: "event_repeats",
    });
    expect(await events.completeOccurrence(ui, event.id, "2026-03-16", {}, db())).toMatchObject({
      reason: "not_recurring",
    });
    await events.trashEvent(ui, event.id, {}, db());
    expect(await events.completeEvent(ui, event.id, {}, db())).toEqual({ status: "not_found" });
  });

  it("stays completed through changes, the trash and back", async () => {
    const event = await single();
    await complete(event.id);
    const times = { start: "2026-04-01T11:00", end: "2026-04-01T12:00" };
    await update(event.id, { title: "Oral exam", ...times });
    await events.trashEvent(ui, event.id, {}, db());
    await events.restoreEvent(ui, event.id, {}, db());
    expect(await isCompleted(event.id)).toBe(true);
  });

  it("is undone, unless it was changed again", async () => {
    const event = await single();
    const completed = await complete(event.id);
    const back = await undone(completed.changeId);
    expect(await isCompleted(event.id)).toBe(false);
    await undone(back.changeId);
    expect(await isCompleted(event.id)).toBe(true);

    const opened = await reopen(event.id);
    await complete(event.id);
    expect(await undo(opened.changeId)).toMatchObject({
      status: "conflict",
      conflicts: [{ fields: [{ field: "completedAt" }] }],
    });
  });
});

describe("an occurrence", () => {
  it("is completed alone, on both sides of the clock change", async () => {
    const event = await series();
    const completed = await completeOn(event.id, "2026-03-30");
    expect(completed.value).toMatchObject({ version: 2, completedAt: null, exceptions: {} });

    expect(await states("2026-03-23", "2026-04-06")).toEqual([
      ["2026-03-23", false],
      ["2026-03-30", true],
      ["2026-04-06", false],
    ]);
    const [after] = value(
      await events.listEvents(ui, { from: "2026-03-30", to: "2026-03-30" }, db()),
    );
    expect(after!.startsAt!.toISOString()).toBe("2026-03-30T07:00:00.000Z");
  });

  it("changes nothing when it is so already, and refuses what is not there", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    const count = await auditCount();
    const mark = (date: string, input: object = {}) =>
      events.completeOccurrence(ui, event.id, date, input, db());

    expect(await mark("2026-03-23", { expectedVersion: 1 })).toMatchObject({ changeId: null });
    expect(await events.reopenOccurrence(ui, event.id, "2026-03-30", {}, db())).toMatchObject({
      status: "ok",
      changeId: null,
    });
    expect(await auditCount()).toBe(count);
    expect(await mark("2026-03-30", { expectedVersion: 1 })).toMatchObject({ status: "conflict" });
    expect(await mark("2026-03-24")).toMatchObject({ reason: "not_an_occurrence" });
    expect(await mark("soon")).toMatchObject({ reason: "invalid_input" });
    await cancel(event.id, "2026-03-30");
    expect(await mark("2026-03-30")).toEqual({ status: "not_found" });
  });

  it("keeps its completion when it is moved far away, changed or trashed", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    const times = { start: "2026-09-01T09:00", end: "2026-09-01T10:00" };
    await done(events.updateOccurrence(ui, event.id, "2026-03-23", times, db()));
    await update(event.id, { title: "Seminar" });
    await update(event.id, { end: "2026-03-16T11:00" });
    await events.trashEvent(ui, event.id, {}, db());
    await events.restoreEvent(ui, event.id, {}, db());

    // Its date in the series is far from the range that is read.
    expect(await states("2026-09-01", "2026-09-01")).toContainEqual(["2026-03-23", true]);
  });

  it("loses it when cancelled, and gets it back by undo", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    const cancelled = await cancel(event.id, "2026-03-23");
    expect(await completedDates(event.id)).toEqual([]);
    await undone(cancelled.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);
  });

  it("is undone by date, and conflicts only with its own date", async () => {
    const event = await series();
    const first = await completeOn(event.id, "2026-03-23");
    const second = await completeOn(event.id, "2026-03-30");
    await undone(first.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-30"]);

    await reopenOn(event.id, "2026-03-30");
    expect(await undo(second.changeId)).toMatchObject({
      status: "conflict",
      conflicts: [{ fields: [{ field: "completions" }] }],
    });
  });

  it("does not come back for a date that is cancelled by now", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    const opened = await reopenOn(event.id, "2026-03-23");
    await cancel(event.id, "2026-03-23");
    expect(await undo(opened.changeId)).toEqual({
      status: "refused",
      reason: "event_completion_without_occurrence",
    });
  });

  it("is limited in number", async () => {
    const event = await series({ recurrenceRule: "FREQ=DAILY" });
    await query(
      `insert into event_completions (event_id, occurrence_date, completed_at)
       select '${event.id}', date '2027-01-01' + n, now() from generate_series(1, 5000) n`,
    );
    expect(await events.completeOccurrence(ui, event.id, "2026-03-16", {}, db())).toMatchObject({
      status: "invalid",
      reason: "too_many_completions",
    });
  });

  it("goes with the series when it is deleted for good", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    await events.trashEvent(ui, event.id, {}, db());
    await emptyTrash();
    expect(await query("select 1 from event_completions")).toEqual([]);
  });
});

describe("a change of the repetition", () => {
  it("drops the completions of dates that are gone, which undo brings back", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    await completeOn(event.id, "2026-03-30");
    const changed = await update(event.id, { recurrenceRule: "FREQ=WEEKLY;INTERVAL=2" });
    expect(await completedDates(event.id)).toEqual(["2026-03-30"]);
    await undone(changed.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23", "2026-03-30"]);

    await update(event.id, { start: "2026-03-30T09:00", end: "2026-03-30T10:00" });
    expect(await completedDates(event.id)).toEqual(["2026-03-30"]);
  });

  it("passes the completion of a single event to its first occurrence and back", async () => {
    const event = await single();
    await complete(event.id);
    const repeated = await update(event.id, { recurrenceRule: "FREQ=WEEKLY" });
    expect(await isCompleted(event.id)).toBe(false);
    expect(await completedDates(event.id)).toEqual(["2026-03-16"]);
    expect(await query("select completed_at from events")).toEqual([{ completed_at: null }]);

    const back = await undone(repeated.changeId);
    expect(await isCompleted(event.id)).toBe(true);
    expect(await completedDates(event.id)).toEqual([]);
    await undone(back.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-16"]);

    await completeOn(event.id, "2026-03-23");
    const ended = await update(event.id, { recurrenceRule: null });
    expect(await isCompleted(event.id)).toBe(true);
    expect(await completedDates(event.id)).toEqual([]);
    await undone(ended.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-16", "2026-03-23"]);
  });

  it("keeps a completion that was set after the change which is undone", async () => {
    const event = await single();
    const repeated = await update(event.id, { recurrenceRule: "FREQ=WEEKLY" });
    await completeOn(event.id, "2026-03-16");
    await undone(repeated.changeId);
    expect(await isCompleted(event.id)).toBe(true);
  });

  it("does not bring back the completion of a date that the series lost", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    const opened = await reopenOn(event.id, "2026-03-23");
    await update(event.id, { recurrenceRule: "FREQ=WEEKLY;INTERVAL=2" });
    expect(await undo(opened.changeId)).toMatchObject({
      status: "refused",
      reason: "event_completion_without_occurrence",
    });
  });
});

describe("undo of a reopening, after the completion moved to the other place", () => {
  it("completes the event that the series of the occurrence became", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-16");
    const opened = await reopenOn(event.id, "2026-03-16");
    await update(event.id, { recurrenceRule: null });
    await undone(opened.changeId);
    expect(await isCompleted(event.id)).toBe(true);
    expect(await completedDates(event.id)).toEqual([]);

    const other = await series();
    await completeOn(other.id, "2026-03-23");
    const later = await reopenOn(other.id, "2026-03-23");
    await update(other.id, { recurrenceRule: null });
    expect(await undo(later.changeId)).toMatchObject({
      status: "refused",
      reason: "event_completion_without_occurrence",
    });
  });

  it("completes the first occurrence of the series that the event became", async () => {
    const event = await single();
    await complete(event.id);
    const opened = await reopen(event.id);
    await update(event.id, { recurrenceRule: "FREQ=WEEKLY" });
    await undone(opened.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-16"]);
    expect(await isCompleted(event.id)).toBe(false);

    const other = await single();
    await complete(other.id);
    const later = await reopen(other.id);
    await update(other.id, { recurrenceRule: "FREQ=WEEKLY" });
    await cancel(other.id, "2026-03-16");
    expect(await undo(later.changeId)).toMatchObject({
      status: "refused",
      reason: "event_completion_without_occurrence",
    });
  });

  it("keeps the later time of the first occurrence", async () => {
    const event = await single();
    await complete(event.id);
    const opened = await reopen(event.id);
    await update(event.id, { recurrenceRule: "FREQ=WEEKLY" });
    await completeOn(event.id, "2026-03-16");
    const later = (await stored(event.id)).completions;
    // There is nothing to write, as the occurrence is completed.
    expect(await undo(opened.changeId)).toMatchObject({ status: "ok", changeId: null });
    expect((await stored(event.id)).completions).toEqual(later);
  });
});

describe("two requests at once", () => {
  it("complete a date once, and two dates both", async () => {
    const event = await series();
    const mark = (date: string) => events.completeOccurrence(ui, event.id, date, {}, db());

    const same = await Promise.all([mark("2026-03-23"), mark("2026-03-23")]);
    expect(same.map((result) => result.status)).toEqual(["ok", "ok"]);
    expect(same.filter((result) => result.status === "ok" && result.changeId)).toHaveLength(1);

    await Promise.all([mark("2026-03-30"), mark("2026-04-06")]);
    expect(await completedDates(event.id)).toEqual(["2026-03-23", "2026-03-30", "2026-04-06"]);
  });
});

describe("other changes of a series with completions", () => {
  it("are undone with later completions, and the undo can be undone", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    const changed = await update(event.id, { recurrenceRule: "FREQ=DAILY" });
    await completeOn(event.id, "2026-03-24");
    await completeOn(event.id, "2026-03-30");

    const back = await undone(changed.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23", "2026-03-30"]);
    await undone(back.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23", "2026-03-24", "2026-03-30"]);
  });

  it("keep the other completions in a zone that the server does not know", async () => {
    const event = await series({ start: "2026-03-16T00:30", end: "2026-03-16T01:00" });
    await query(`update events set timezone = 'Mars/Olympus_Mons' where id = '${event.id}'`);
    await completeOn(event.id, "2026-03-23");
    await completeOn(event.id, "2026-03-30");
    const opened = await reopenOn(event.id, "2026-03-30");
    const renamed = await update(event.id, { title: "Seminar" });
    const last = await completeOn(event.id, "2026-04-06");
    // There the series counts from a Sunday, so no Monday is a date of it.
    await query(`update users set timezone = 'America/New_York'`);

    await undone(last.changeId);
    await undone(renamed.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);
    // A date that would come back has to be one of the series.
    expect(await undo(opened.changeId)).toMatchObject({
      status: "refused",
      reason: "event_completion_without_occurrence",
    });
    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);
  });

  it("keep them between timed and all-day on the same days", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    await update(event.id, { startDate: "2026-03-16", endDate: "2026-03-16" });
    expect(await states("2026-03-23", "2026-03-23")).toEqual([["2026-03-23", true]]);
    await update(event.id, hours);
    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);
  });

  it("drop them when another zone moves the start date, which undo brings back", async () => {
    const event = await series({ start: "2026-03-16T23:00", end: "2026-03-16T23:30" });
    await completeOn(event.id, "2026-03-23");
    const moved = await update(event.id, { timeZone: "Pacific/Auckland" });
    // It is Tuesday there.
    expect(await completedDates(event.id)).toEqual([]);
    await undone(moved.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);
  });

  it("drop those after the end of a COUNT", async () => {
    const event = await series({ recurrenceRule: "FREQ=WEEKLY;COUNT=3" });
    await completeOn(event.id, "2026-03-23");
    await completeOn(event.id, "2026-03-30");
    const after = events.completeOccurrence(ui, event.id, "2026-04-06", {}, db());
    expect(await after).toMatchObject({ reason: "not_an_occurrence" });

    const shorter = await update(event.id, { recurrenceRule: "FREQ=WEEKLY;COUNT=2" });
    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);
    await undone(shorter.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23", "2026-03-30"]);
  });
});

describe("what an older version of the app leaves behind", () => {
  const leftover = (id: string, date: string) =>
    query(
      `insert into event_completions (event_id, occurrence_date, completed_at)
       values ('${id}', '${date}', now())`,
    );

  it("does not count completed_at of a series", async () => {
    const event = await series();
    await query(`update events set completed_at = now() where id = '${event.id}'`);
    expect((await stored(event.id)).completedAt).toBeNull();
    expect(await states("2026-03-16", "2026-03-16")).toEqual([["2026-03-16", false]]);

    await update(event.id, { recurrenceRule: null });
    expect(await isCompleted(event.id)).toBe(false);
    expect(await query("select completed_at from events")).toEqual([{ completed_at: null }]);
  });

  it("keeps the completions of a series whose repetition it ended, on undo", async () => {
    const event = await series();
    await completeOn(event.id, "2026-03-23");
    const ended = await update(event.id, { recurrenceRule: null });
    // As the older version does it: the rows stay, and its entry knows of none.
    await asBefore(ended.changeId);
    await leftover(event.id, "2026-03-23");

    await undone(ended.changeId);

    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);
  });

  it("does not complete a single event by rows of the series that it was", async () => {
    const event = await single();
    await leftover(event.id, "2026-03-23");
    const times = { start: "2026-03-23T09:00", end: "2026-03-23T10:00" };
    const moved = await update(event.id, times);
    expect(await isCompleted(event.id)).toBe(false);
    await undone(moved.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);

    // Becoming a series removes them, and undo puts them back as they were.
    const repeated = await update(event.id, { ...times, recurrenceRule: "FREQ=WEEKLY" });
    expect(await completedDates(event.id)).toEqual([]);
    await undone(repeated.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-23"]);
    expect(await isCompleted(event.id)).toBe(false);
  });
});

describe("undo of an entry from before completions", () => {
  it("leaves a later completion as it is", async () => {
    const event = await single();
    const renamed = await update(event.id, { title: "Oral exam" });
    await asBefore(renamed.changeId);
    await complete(event.id);
    await undone(renamed.changeId);
    expect(await stored(event.id)).toMatchObject({ title: "Exam" });
    expect(await isCompleted(event.id)).toBe(true);

    const course = await series();
    const other = await update(course.id, { title: "Seminar" });
    await asBefore(other.changeId);
    await completeOn(course.id, "2026-03-23");
    await undone(other.changeId);
    expect(await completedDates(course.id)).toEqual(["2026-03-23"]);
  });

  it("carries a later completion through the start and the end of a repetition", async () => {
    const event = await series();
    const ended = await update(event.id, { recurrenceRule: null });
    await asBefore(ended.changeId);
    await complete(event.id);
    await undone(ended.changeId);
    expect(await completedDates(event.id)).toEqual(["2026-03-16"]);

    const other = await single();
    const repeated = await update(other.id, { recurrenceRule: "FREQ=WEEKLY" });
    await asBefore(repeated.changeId);
    await completeOn(other.id, "2026-03-16");
    await undone(repeated.changeId);
    expect(await isCompleted(other.id)).toBe(true);
  });

  it("is shown, and can take back the creation", async () => {
    const event = await single();
    const [created] = (await history()).entries;
    await asBefore(created!.changeId);
    expect((await history()).entries[0]!.undo).toEqual({ possible: true });
    await undone(created!.changeId);
    expect((await stored(event.id)).deletedAt).toBeTruthy();
  });
});
