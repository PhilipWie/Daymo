import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { defaultTimeZone } from "@/lib/time-zone";
import * as events from "@/server/services/events";
import * as projects from "@/server/services/projects";
import { loadItem } from "@/server/services/records";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";

import { helpers } from "./support/history";
import { openServiceDatabase, value } from "./support/services";
import { mcp, ui, userId } from "./support/authors";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const { db, query, done, task, undo, undone, history, emptyTrash } = helpers(() => database);

const setUserZone = (zone: string) => query(`update users set timezone = '${zone}'`);

beforeAll(async () => {
  database = await openServiceDatabase();
  await query(`insert into users (id, username, password_hash) values ('${userId}', 'demo', 'no-login')`);
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await setUserZone(defaultTimeZone);
});

const hours = { start: "2026-06-01T09:00", end: "2026-06-01T10:00" };
const make = async (input: object) =>
  value(await events.createEvent(ui, { title: "Event", ...input }, db()));
const change = (id: string, input: object) => events.updateEvent(ui, id, input, db());
const stored = async (id: string) => (await loadItem(db(), "event", id))!;
const range = async (from: string, to = from, timeZone?: string) =>
  value(await events.listEvents(ui, { from, to, timeZone }, db())).map((event) => event.title);
const times = (event: { startsAt: Date | null; endsAt: Date | null }) => [
  event.startsAt?.toISOString(),
  event.endsAt?.toISOString(),
];

describe("events", () => {
  it("stores a timed event in the zone of the user or the given one", async () => {
    const home = await make(hours);
    expect(home).toMatchObject({ allDay: false, timezone: "Europe/Berlin", version: 1 });
    expect(home).toMatchObject({ startDate: null, endDate: null, recurrenceRule: null });
    expect(times(home)).toEqual(["2026-06-01T07:00:00.000Z", "2026-06-01T08:00:00.000Z"]);

    const away = await make({ ...hours, timeZone: "America/New_York" });
    expect(times(away)).toEqual(["2026-06-01T13:00:00.000Z", "2026-06-01T14:00:00.000Z"]);
    expect(value(await events.getEvent(ui, away.id, db()))).toEqual(away);
  });

  it("creates an event only once for an ID", async () => {
    const id = "01900000-0000-7000-8000-000000000001";
    await make({ id, ...hours });
    await make({ id, ...hours });
    expect(await range("2026-06-01")).toHaveLength(1);
  });

  it("does not bring back an event that was deleted for good", async () => {
    const id = "01900000-0000-7000-8000-000000000002";
    await make({ id, ...hours });
    await done(events.trashEvent(ui, id, {}, db()));
    await emptyTrash();

    const again = await events.createEvent(ui, { id, title: "Event", ...hours }, db());

    expect(again).toEqual({ status: "not_found" });
    expect(await query("select 1 from events")).toEqual([]);
  });

  it("refuses an ID that an item of another kind has, also in the trash", async () => {
    const chore = await task();
    const project = value(await projects.createProject(ui, { name: "Project" }, db()));
    const taken = { status: "invalid", reason: "invalid_input", fields: ["id"] };
    const event = await make(hours);

    for (const id of [chore.id, project.id]) {
      expect(await events.createEvent(ui, { id, title: "No", ...hours }, db())).toEqual(taken);
    }
    await done(projects.trashProject(ui, project.id, {}, db()));
    for (const id of [project.id, event.id]) {
      expect(await tasks.createTask(ui, { id, title: "No" }, db())).toEqual(taken);
    }
    const subtasks = [{ id: event.id, title: "No" }];
    expect(await tasks.createTask(ui, { title: "No", subtasks }, db())).toEqual(taken);
    expect(await projects.createProject(ui, { id: event.id, name: "No" }, db())).toEqual(taken);
    expect(await query("select 1 from tasks where title = 'No'")).toEqual([]);
  });

  it("moves a skipped time forward and takes the first of a doubled one", async () => {
    // The clock goes from 02:00 to 03:00, and in October from 03:00 back to 02:00.
    const spring = await make({ start: "2026-03-29T02:30", end: "2026-03-29T04:00" });
    expect(times(spring)).toEqual(["2026-03-29T01:30:00.000Z", "2026-03-29T02:00:00.000Z"]);
    const autumn = await make({ start: "2026-10-25T02:30", end: "2026-10-25T03:00" });
    expect(times(autumn)).toEqual(["2026-10-25T00:30:00.000Z", "2026-10-25T02:00:00.000Z"]);
    expect(await range("2026-03-29")).toHaveLength(1);
    expect(await range("2026-10-25")).toHaveLength(1);
  });

  it("keeps the second of a doubled hour when its local time is given again", async () => {
    const event = await make({ start: "2026-10-25T02:30", end: "2026-10-25T04:00" });
    await query("update events set starts_at = '2026-10-25T01:30:00Z'");
    const same = await done<{ startsAt: Date }>(change(event.id, { title: "Renamed" }));
    const again = value(
      await change(event.id, { start: "2026-10-25T02:30", end: "2026-10-25T04:00" }),
    );
    expect(again.startsAt).toEqual(same.value.startsAt);
    expect(again.startsAt!.toISOString()).toBe("2026-10-25T01:30:00.000Z");
  });

  it("is as long as its local times say when a clock change turns them around", async () => {
    const spring = await make({ start: "2026-03-29T02:30", end: "2026-03-29T03:00" });
    expect(times(spring)).toEqual(["2026-03-29T01:30:00.000Z", "2026-03-29T02:00:00.000Z"]);

    const autumn = await make({ start: "2026-10-25T02:30", end: "2026-10-25T04:00" });
    await query(`update events set starts_at = '2026-10-25T01:30:00Z' where id = '${autumn.id}'`);
    const shorter = value(await change(autumn.id, { end: "2026-10-25T02:45" }));
    expect(times(shorter)).toEqual(["2026-10-25T01:30:00.000Z", "2026-10-25T01:45:00.000Z"]);
    expect(await change(autumn.id, { end: "2026-10-25T02:15" })).toMatchObject({
      reason: "end_before_start",
    });
  });

  it("takes an earlier local end that is in the second pass of a doubled hour", async () => {
    const event = await make({ start: "2026-10-25T02:45", end: "2026-10-25T04:00" });
    await query("update events set ends_at = '2026-10-25T01:15:00Z'");
    const kept = value(await change(event.id, { start: "2026-10-25T02:45", end: "2026-10-25T02:15" }));
    expect(times(kept)).toEqual(["2026-10-25T00:45:00.000Z", "2026-10-25T01:15:00.000Z"]);
  });

  it("changes only what is given and refuses an end before the start", async () => {
    const event = await make(hours);
    const later = value(await change(event.id, { start: "2026-06-01T09:30" }));
    expect(later.endsAt).toEqual(event.endsAt);
    expect(await change(event.id, { start: "2026-06-01T11:00" })).toEqual({
      status: "invalid",
      reason: "end_before_start",
      fields: ["end"],
    });
    // A new zone alone keeps the instants.
    const moved = value(await change(event.id, { timeZone: "Asia/Tokyo" }));
    expect(moved.timezone).toBe("Asia/Tokyo");
    expect(times(moved)).toEqual(times(later));
  });

  it("changes the form only with both ends", async () => {
    const event = await make(hours);
    expect(await change(event.id, { startDate: "2026-06-02" })).toMatchObject({
      status: "invalid",
      fields: ["endDate"],
    });
    const days = value(await change(event.id, { startDate: "2026-06-02", endDate: "2026-06-04" }));
    expect(days).toMatchObject({ allDay: true, startsAt: null, endsAt: null, timezone: null });
    expect(await change(event.id, { end: "2026-06-03T10:00" })).toMatchObject({
      status: "invalid",
      fields: ["start"],
    });
    expect(await change(event.id, { endDate: "2026-06-01" })).toMatchObject({
      reason: "end_before_start",
      fields: ["endDate"],
    });
    const back = value(await change(event.id, hours));
    expect(back).toMatchObject({ allDay: false, startDate: null, timezone: "Europe/Berlin" });
  });

  it("keeps the days of an all-day event in every zone", async () => {
    const event = await make({ title: "Trip", startDate: "2026-07-01", endDate: "2026-07-03" });
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
      await setUserZone(zone);
      expect(await stored(event.id)).toEqual(event);
      expect(await range("2026-06-30")).toEqual([]);
      expect(await range("2026-07-01")).toEqual(["Trip"]);
      expect(await range("2026-07-03")).toEqual(["Trip"]);
      expect(await range("2026-07-04")).toEqual([]);
    }
  });

  it("reads what touches the days of a range, by start", async () => {
    const on = (title: string, start: string, end: string) => make({ title, start, end });
    await on("ends at the start", "2026-05-31T23:00", "2026-06-01T00:00");
    await on("starts at the end", "2026-06-02T00:00", "2026-06-02T01:00");
    await on("noon", "2026-06-01T12:00", "2026-06-01T13:00");
    await on("moment", "2026-06-01T00:00", "2026-06-01T00:00");
    await on("over", "2026-05-30T12:00", "2026-06-03T12:00");
    await make({ title: "day", startDate: "2026-06-01", endDate: "2026-06-01" });

    const found = await range("2026-06-01");
    expect(found[0]).toBe("over");
    expect(found.slice(1, 3).sort()).toEqual(["day", "moment"]);
    expect(found.slice(3)).toEqual(["noon"]);
    // One hour further east, the day starts and ends earlier.
    expect(await range("2026-06-01", "2026-06-01", "Europe/Moscow")).toContain("ends at the start");
  });

  it("has days of 25 and of 23 hours where the clock changes", async () => {
    const on = (title: string, date: string, start: string, end: string) =>
      make({ title, start: `${date}T${start}`, end: `${date}T${end}` });
    await on("late", "2026-10-25", "23:15", "23:45");
    await on("next night", "2026-03-30", "00:30", "01:00");

    expect(await range("2026-10-25")).toEqual(["late"]);
    expect(await range("2026-10-26")).toEqual([]);
    expect(await range("2026-03-29")).toEqual([]);
    expect(await range("2026-03-30")).toEqual(["next night"]);
  });

  it("never overwrites a newer version", async () => {
    const event = await make(hours);
    await done(change(event.id, { title: "Other device", expectedVersion: 1 }));
    const late = await change(event.id, { title: "Late", expectedVersion: 1 });
    expect(late).toMatchObject({ status: "conflict", current: { title: "Other device" } });
    for (const action of [events.trashEvent, events.restoreEvent]) {
      const result = await action(ui, event.id, { expectedVersion: 1 }, db());
      // Restoring what is not in the trash writes nothing.
      expect(result.status).toBe(action === events.trashEvent ? "conflict" : "ok");
    }
    expect((await stored(event.id)).deletedAt).toBeNull();
  });

  it("refuses a stale restore, change of form and deletion for good", async () => {
    const event = await make(hours);
    await done(change(event.id, { title: "Other device" }));
    const days = { startDate: "2026-06-02", endDate: "2026-06-02", expectedVersion: 1 };
    expect(await change(event.id, days)).toMatchObject({ status: "conflict" });

    await done(events.trashEvent(ui, event.id, {}, db()));
    const old = { expectedVersion: 1 };
    expect(await events.restoreEvent(ui, event.id, old, db())).toMatchObject({
      status: "conflict",
    });

    const { mark } = value(await trash.listTrash(ui, {}, db())).entries[0]!;
    await done(events.restoreEvent(ui, event.id, {}, db()));
    await done(events.trashEvent(ui, event.id, {}, db()));
    expect(await trash.deleteEventForGood(ui, event.id, { mark }, db())).toMatchObject({
      status: "conflict",
    });
    expect((await stored(event.id)).deletedAt).not.toBeNull();
  });

  it("hides a trashed event until it is restored", async () => {
    const event = await make(hours);
    await done(events.trashEvent(ui, event.id, {}, db()));
    expect(await range("2026-06-01")).toEqual([]);
    expect(await events.getEvent(ui, event.id, db())).toEqual({ status: "not_found" });
    expect(await change(event.id, { title: "No" })).toEqual({ status: "not_found" });
    await done(events.restoreEvent(ui, event.id, {}, db()));
    expect(await range("2026-06-01")).toEqual(["Event"]);
  });

  it("is listed and counted in the trash and deleted for good by the user only", async () => {
    const event = await make({ ...hours, title: "Secret meeting", notes: "Secret notes" });
    const other = await make(hours);
    const chore = await task();
    await query(`update tasks set deleted_at = now() where id = '${chore.id}'`);
    for (const id of [event.id, other.id]) await events.trashEvent(mcp(), id, {}, db());

    const { listTrash, deleteEventForGood, emptyTrash: empty } = await import(
      "@/server/services/trash"
    );
    const list = value(await listTrash(ui, {}, db()));
    expect(list.total).toEqual({ projects: 0, tasks: 1, events: 2 });
    const entry = list.entries.find((found) => found.id === event.id)!;
    expect(entry).toMatchObject({ kind: "event", tasks: 0, projectId: null, projectColor: null });
    expect(entry.when).toEqual({
      allDay: false,
      startsAt: new Date("2026-06-01T07:00:00Z"),
      endsAt: new Date("2026-06-01T08:00:00Z"),
    });
    expect(list.entries.find((found) => found.id === chore.id)?.when ?? null).toBeNull();

    const forbidden = { status: "forbidden" };
    expect(await deleteEventForGood(mcp(), event.id, { mark: entry.mark }, db())).toEqual(
      forbidden,
    );
    expect(await empty(mcp(), { mark: list.mark }, db())).toEqual(forbidden);

    const gone = await done(deleteEventForGood(ui, event.id, { mark: entry.mark }, db()));
    expect(gone.value).toMatchObject({ projects: 0, tasks: 0, events: 1 });
    expect((await emptyTrash()).value).toMatchObject({ tasks: 1, events: 1 });
    expect(await query("select 1 from events")).toEqual([]);
    const log = JSON.stringify(await query("select before, after from audit_log"));
    expect(log).not.toContain("Secret");
  });

  it("shows its history without technical fields", async () => {
    const created = await done<{ id: string }>(
      events.createEvent(mcp(), { title: "Event", ...hours }, db()),
    );
    const [entry] = (await history()).entries;
    expect(entry).toMatchObject({ actor: "mcp", undo: { possible: true } });
    expect(entry!.items[0]).toMatchObject({ kind: "event", action: "create", title: "Event" });
    expect(entry!.items[0]!.fields.map((field) => field.field).sort()).toEqual([
      "endsAt",
      "startsAt",
      "timezone",
      "title",
    ]);
    const item = { kind: "event", id: created.value.id };
    expect((await history({ item })).entries).toHaveLength(1);
  });

  it("undoes creating, changing, changing the form and trashing", async () => {
    const created = await done<{ id: string }>(
      events.createEvent(ui, { title: "Event", ...hours }, db()),
    );
    const { id } = created.value;
    const first = await stored(id);

    const moved = await done(change(id, { end: "2026-06-01T12:00" }));
    await undone(moved.changeId);
    expect(times(await stored(id))).toEqual(times(first));

    const formed = await done(change(id, { startDate: "2026-06-02", endDate: "2026-06-03" }));
    const back = await undone(formed.changeId);
    expect(await stored(id)).toMatchObject({ allDay: false, startDate: null });
    expect(times(await stored(id))).toEqual(times(first));
    await undone(back.changeId);
    expect(await stored(id)).toMatchObject({ allDay: true, endDate: "2026-06-03" });

    const trashed = await done(events.trashEvent(ui, id, {}, db()));
    await undone(trashed.changeId);
    expect((await stored(id)).deletedAt).toBeNull();

    // Changed since it was created, so taking the creation back would lose that.
    expect(await undo(created.changeId)).toMatchObject({ status: "conflict" });
  });

  it("undoes a creation by moving the event into the trash", async () => {
    const created = await done<{ id: string }>(
      events.createEvent(ui, { title: "Event", ...hours }, db()),
    );
    await undone(created.changeId);
    expect((await stored(created.value.id)).deletedAt).not.toBeNull();
  });

  it("refuses an undo over a later change, or one that would end before its start", async () => {
    const event = await make(hours);
    const longer = await done(change(event.id, { end: "2026-06-01T15:00" }));
    await done(change(event.id, { start: "2026-06-01T12:00" }));
    expect(await undo(longer.changeId)).toEqual({
      status: "refused",
      reason: "event_end_before_start",
    });
    await done(change(event.id, { end: "2026-06-01T16:00" }));
    expect(await undo(longer.changeId)).toMatchObject({
      status: "conflict",
      conflicts: [{ kind: "event", fields: [{ field: "endsAt" }] }],
    });
  });
});
