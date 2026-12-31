import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { SearchSort, SortOrder } from "@/lib/task-search";
import * as projects from "@/server/services/projects";
import * as tags from "@/server/services/tags";
import { recheckTasks, searchTasks, type TaskSearchPage } from "@/server/services/task-search";
import * as tasks from "@/server/services/tasks";
import { undoChange } from "@/server/services/undo";

import { openServiceDatabase, value } from "./support/services";
import { ui, userId } from "./support/authors";

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;

beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await database.pool.query("delete from users");
});

// Friday noon in Berlin, the zone without a user.
const now = new Date("2027-01-15T11:00:00Z");

const task = async (title: string, input: object = {}) =>
  value(await tasks.createTask(ui, { title, ...input }, db()));
const project = async (name: string) =>
  value(await projects.createProject(ui, { name }, db()));
const tag = async (name: string) => value(await tags.createTag(ui, { name }, db()));
const done = async (id: string) => value(await tasks.completeTask(ui, id, {}, db()));
const userIn = (zone: string) =>
  database.pool.query(
    "insert into users (id, username, password_hash, timezone) values ($1, 'u', 'h', $2)",
    [userId, zone],
  );

const search = async (input: object = {}, at = now): Promise<TaskSearchPage> =>
  value(await searchTasks(ui, input, db(), at));
const titles = async (input: object = {}, at = now) =>
  (await search(input, at)).items.map((item) => item.title);
const found = async (input: object = {}, at = now) => (await titles(input, at)).sort();

describe("an undone change", () => {
  it("is searched as it was before, and the log never holds the search text", async () => {
    const { id } = await task("Gartenschlauch");
    const renamed = await tasks.updateTask(ui, id, { title: "Rasensprenger" }, db());
    if (renamed.status !== "ok" || !renamed.changeId) throw new Error("not renamed");
    expect(await titles({ text: "sprenger" })).toEqual(["Rasensprenger"]);

    expect(await undoChange(ui, renamed.changeId, db())).toMatchObject({ status: "ok" });

    expect(await titles({ text: "schlauch" })).toEqual(["Gartenschlauch"]);
    expect(await titles({ text: "sprenger" })).toEqual([]);
    const { rows } = await database.pool.query(
      "select 1 from audit_log where before ?| $1 or after ?| $1",
      [["searchText", "search_text"]],
    );
    expect(rows).toEqual([]);
  });
});

describe("text search", () => {
  beforeEach(async () => {
    await task("Zahnarzt anrufen", { notes: "Termin für die Kontrolle" });
    await task("Straßenfest planen", { notes: "ÄPFEL und Öl kaufen" });
    await task("Report", { notes: "100% sure, file_name, C:\\temp" });
    await task("Other", { notes: "100 percent, filename" });
  });

  it.each([
    ["narz", ["Zahnarzt anrufen"]],
    ["ZAHN", ["Zahnarzt anrufen"]],
    ["kontroll", ["Zahnarzt anrufen"]],
    ["äpfel", ["Straßenfest planen"]],
    ["ÖL", ["Straßenfest planen"]],
    ["FÜR", ["Zahnarzt anrufen"]],
    ["STRASSE", ["Straßenfest planen"]],
    ["straße", ["Straßenfest planen"]],
    ["STRAẞE", ["Straßenfest planen"]],
    // The same letters as two code points each.
    ["A\u0308pfel", ["Straßenfest planen"]],
    // All words, in any order, across title and notes.
    ["kaufen fest", ["Straßenfest planen"]],
    ["fest zahnarzt", []],
    // No special meaning.
    ["100%", ["Report"]],
    ["%", ["Report"]],
    ["e_n", ["Report"]],
    ["_", ["Report"]],
    ["C:\\temp", ["Report"]],
    ["\\", ["Report"]],
    ["'; drop table tasks; --", []],
    // Not across the end of the title.
    ["anrufentermin", []],
  ])("finds %j", async (text, expected) => {
    expect(await found({ text })).toEqual(expected);
  });

  it("finds all without a text", async () => {
    expect((await search({ text: "  " })).total).toBe(4);
  });

  it("follows a change of the title and the notes", async () => {
    const item = await task("before", { notes: "old" });
    value(await tasks.updateTask(ui, item.id, { title: "after", notes: "Ärger" }, db()));
    expect(await found({ text: "before" })).toEqual([]);
    expect(await found({ text: "after ärger" })).toEqual(["after"]);
  });

  it("is not part of a task or its history", async () => {
    const item = await task("plain");
    expect(item).not.toHaveProperty("searchText");
    const { rows } = await database.pool.query(
      "select count(*)::int as count from audit_log where after ? 'searchText'",
    );
    expect(rows[0].count).toBe(0);
  });
});

describe("filters", () => {
  let ids: { home: string; work: string; red: string; blue: string; parent: string };

  beforeEach(async () => {
    const home = await project("Home");
    const work = await project("Work");
    const red = await tag("red");
    const blue = await tag("blue");
    await task("inbox", { priority: "low" });
    const parent = await task("home both", {
      projectId: home.id,
      tagIds: [red.id, blue.id],
      priority: "high",
      dueDate: "2027-01-15",
    });
    await task("child", { parentId: parent.id, tagIds: [red.id], dueDate: "2027-01-20" });
    const finished = await task("work done", {
      projectId: work.id,
      tagIds: [blue.id],
      priority: "high",
      dueDate: "2027-01-01",
    });
    await done(finished.id);
    await task("work late", { projectId: work.id, dueDate: "2027-01-14" });
    ids = { home: home.id, work: work.id, red: red.id, blue: blue.id, parent: parent.id };
  });

  const all = ["child", "home both", "inbox", "work late"];

  it("shows open tasks, completed ones or both", async () => {
    expect(await found()).toEqual(all);
    expect(await found({ status: "completed" })).toEqual(["work done"]);
    expect(await found({ status: "all" })).toEqual([...all, "work done"].sort());
  });

  it("takes one or several projects and the Inbox", async () => {
    expect(await found({ projects: ["inbox"] })).toEqual(["inbox"]);
    expect(await found({ projects: [ids.home] })).toEqual(["child", "home both"]);
    expect(await found({ projects: [ids.work, "inbox"] })).toEqual(["inbox", "work late"]);
  });

  it("needs all of the tags", async () => {
    expect(await found({ tags: [ids.red] })).toEqual(["child", "home both"]);
    expect(await found({ tags: [ids.red, ids.blue] })).toEqual(["home both"]);
    expect(await found({ tags: [ids.blue, ids.blue], status: "all" })).toEqual([
      "home both",
      "work done",
    ]);
  });

  it("takes one of the priorities", async () => {
    expect(await found({ priorities: ["high"] })).toEqual(["home both"]);
    expect(await found({ priorities: ["low", "none"] })).toEqual(["child", "inbox", "work late"]);
  });

  it("filters by due date", async () => {
    expect(await found({ due: "today" })).toEqual(["home both"]);
    expect(await found({ due: "none" })).toEqual(["inbox"]);
    expect(await found({ due: "overdue" })).toEqual(["work late"]);
    // A completed task is never overdue.
    expect(await found({ due: "overdue", status: "all" })).toEqual(["work late"]);
    expect(await found({ dueFrom: "2027-01-15" })).toEqual(["child", "home both"]);
    expect(await found({ dueTo: "2027-01-14" })).toEqual(["work late"]);
    expect(await found({ dueFrom: "2027-01-15", dueTo: "2027-01-15" })).toEqual(["home both"]);
    expect(await found({ due: "none", dueFrom: "2027-01-01" })).toEqual([]);
  });

  it("combines all of them", async () => {
    const input = {
      text: "HOME",
      projects: [ids.home, ids.work],
      tags: [ids.blue],
      priorities: ["high"],
      status: "open",
      due: "today",
      dueFrom: "2027-01-01",
      dueTo: "2027-01-31",
    };
    expect(await found(input)).toEqual(["home both"]);
    for (const other of [
      { text: "work" },
      { projects: [ids.work] },
      { priorities: ["low"] },
      { status: "completed" },
      { due: "overdue" },
      { dueTo: "2027-01-14" },
    ]) {
      expect(await found({ ...input, ...other }), JSON.stringify(other)).toEqual([]);
    }
  });

  it("returns what a list needs, with the parent of a subtask", async () => {
    const { items } = await search({ text: "child" });
    expect(items).toEqual([
      {
        id: expect.any(String),
        title: "child",
        status: "open",
        priority: "none",
        dueDate: "2027-01-20",
        dueTime: null,
        recurrenceRule: null,
        recurrenceStart: null,
        projectId: ids.home,
        parent: { id: ids.parent, title: "home both" },
        tagIds: [ids.red],
        overdue: false,
        version: 1,
      },
    ]);
    expect((await search({ text: "inbox" })).items[0]).toMatchObject({ parent: null, tagIds: [] });
  });

  it("names the field of a project or tag that does not exist", async () => {
    const unknown = "0198a000-0000-7000-8000-000000000001";
    expect(await searchTasks(ui, { projects: [unknown, "inbox"] }, db())).toEqual({
      status: "invalid",
      reason: "project_not_found",
      fields: ["projects"],
    });
    expect(await searchTasks(ui, { tags: [ids.red, unknown] }, db())).toEqual({
      status: "invalid",
      reason: "tag_not_found",
      fields: ["tags"],
    });
    expect(await searchTasks(ui, { limit: 0, sort: "size" }, db())).toMatchObject({
      reason: "invalid_input",
      fields: ["sort", "limit"],
    });
  });

  it("never finds the trash", async () => {
    value(await tasks.trashTask(ui, ids.parent, {}, db()));
    expect(await found({ status: "all" })).toEqual(["inbox", "work done", "work late"]);
    value(await projects.trashProject(ui, ids.work, {}, db()));
    expect(await found({ status: "all" })).toEqual(["inbox"]);
    expect((await search({ status: "all" })).total).toBe(1);
    expect(await searchTasks(ui, { projects: [ids.work] }, db())).toMatchObject({
      reason: "project_not_found",
    });
  });

  it("hides tasks of a trashed project that are not marked themselves", async () => {
    await database.pool.query("update projects set deleted_at = now() where id = $1", [ids.work]);
    expect(await found({ status: "all" })).toEqual(["child", "home both", "inbox"]);
  });

  it("finds tasks of an archived project", async () => {
    value(await projects.archiveProject(ui, ids.work, {}, db()));
    expect(await found({ projects: [ids.work] })).toEqual(["work late"]);
  });
});

describe("overdue and today", () => {
  const due = (title: string, dueDate: string, dueTime: string | null = null) =>
    task(title, { dueDate, dueTime });

  it("passes a time at its instant and a day after its end", async () => {
    await due("yesterday", "2027-01-14");
    await due("today", "2027-01-15");
    await due("this morning", "2027-01-15", "11:59");
    await due("now", "2027-01-15", "12:00");
    await due("tonight", "2027-01-15", "23:00");
    await due("late yesterday", "2027-01-14", "23:59");

    const overdue = ["late yesterday", "this morning", "yesterday"];
    expect(await found({ due: "overdue" })).toEqual(overdue);
    expect((await search({})).items.filter((item) => item.overdue).map((item) => item.title).sort())
      .toEqual(overdue);
    expect(await found({ due: "today" })).toEqual(["now", "this morning", "today", "tonight"]);
  });

  it("uses the time zone of the user", async () => {
    await userIn("Pacific/Auckland");
    await due("friday", "2027-01-15");
    await due("saturday", "2027-01-16");
    // Already Saturday 00:00 in Auckland.
    const later = new Date("2027-01-15T11:00:00Z");
    expect((await search({}, later)).timeZone).toBe("Pacific/Auckland");
    expect(await found({ due: "overdue" }, later)).toEqual(["friday"]);
    expect(await found({ due: "today" }, later)).toEqual(["saturday"]);
  });

  it.each([
    // The skipped 02:30 is 03:30, so it passes after 03:10.
    ["2027-03-28", "2027-03-28T01:15:00Z", ["03:10"]],
    ["2027-03-28", "2027-03-28T01:31:00Z", ["02:30", "03:10"]],
    // The repeated 02:30 is the first one.
    ["2027-10-31", "2027-10-31T00:29:00Z", []],
    ["2027-10-31", "2027-10-31T01:10:00Z", ["02:30"]],
    ["2027-10-31", "2027-10-31T02:11:00Z", ["02:30", "03:10"]],
  ])("reads the changed hours of %s at %s", async (date, at, expected) => {
    await due("02:30", date, "02:30");
    await due("03:10", date, "03:10");
    expect(await found({ due: "overdue" }, new Date(at))).toEqual(expected);
  });

  it("marks nothing in a time zone that is not known", async () => {
    await userIn("Mars/Olympus");
    await due("old", "2020-01-01");
    expect(await found({ due: "overdue" })).toEqual([]);
    expect(await found({ due: "today" })).toEqual([]);
    expect((await search()).items[0]!.overdue).toBe(false);
  });
});

describe("sorting", () => {
  beforeEach(async () => {
    await task("Item 10", { dueDate: "2027-02-01", priority: "low" });
    await task("item 2", { dueDate: "2027-02-01", dueTime: "09:00", priority: "high" });
    await task("Äpfel", { priority: "medium" });
    await task("Apfel", { dueDate: "2027-03-01" });
    await task("zebra", { dueDate: "2027-01-01", priority: "high" });
  });

  it.each<[SearchSort, SortOrder, string[]]>([
    ["due", "asc", ["zebra", "item 2", "Item 10", "Apfel", "Äpfel"]],
    ["due", "desc", ["Apfel", "Item 10", "item 2", "zebra", "Äpfel"]],
    ["priority", "desc", ["zebra", "item 2", "Äpfel", "Item 10", "Apfel"]],
    ["priority", "asc", ["Apfel", "Item 10", "Äpfel", "zebra", "item 2"]],
    ["title", "asc", ["Apfel", "Äpfel", "item 2", "Item 10", "zebra"]],
    ["title", "desc", ["zebra", "Item 10", "item 2", "Äpfel", "Apfel"]],
    ["created", "asc", ["Item 10", "item 2", "Äpfel", "Apfel", "zebra"]],
    ["created", "desc", ["zebra", "Apfel", "Äpfel", "item 2", "Item 10"]],
  ])("sorts by %s %s", async (sort, order, expected) => {
    expect(await titles({ sort, order })).toEqual(expected);
  });
});

describe("pages", () => {
  it("has each task once, also when all are alike, and counts all", async () => {
    const created = [];
    for (let i = 0; i < 7; i++) created.push((await task("same")).id);
    for (const sort of ["due", "priority", "title", "created"]) {
      const seen: string[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const page: TaskSearchPage = await search({ sort, limit: 3, offset });
        expect(page.total).toBe(7);
        seen.push(...page.items.map((item) => item.id));
        offset = page.nextOffset;
      }
      expect(seen.sort(), sort).toEqual([...created].sort());
    }
  });

  it("has no next page after the last one", async () => {
    await task("one");
    await task("two");
    expect(await search({ limit: 2 })).toMatchObject({ total: 2, nextOffset: null });
    expect(await search({ offset: 9 })).toMatchObject({ items: [], total: 2, nextOffset: null });
    await database.clear();
    expect(await search()).toEqual({
      dropped: { projects: 0, tags: 0 },
      items: [],
      total: 0,
      nextOffset: null,
      timeZone: "Europe/Berlin",
    });
  });
});

describe("recheck", () => {
  it("says which of the tasks on screen still match, and what is gone", async () => {
    const parent = await task("parent");
    const child = await task("child", { parentId: parent.id });
    const gone = await task("gone");
    const stays = await task("stays");
    await done(parent.id);
    value(await tasks.trashTask(ui, gone.id, {}, db()));

    const ids = [parent.id, child.id, gone.id, stays.id];
    const result = value(await recheckTasks(ui, {}, ids, db(), now));
    expect(result.matching).toEqual([stays.id]);
    expect(result.total).toBe(1);
    expect(result.items.map((item) => [item.title, item.status]).sort()).toEqual([
      ["child", "completed"],
      ["parent", "completed"],
      ["stays", "open"],
    ]);
  });

  it("names the field of input that it cannot use", async () => {
    expect(await recheckTasks(ui, {}, ["nope"], db())).toMatchObject({ fields: ["0"] });
    expect(await recheckTasks(ui, { status: "x" }, [], db())).toMatchObject({
      fields: ["status"],
    });
  });
});

describe("what a further page leaves out", () => {
  it("continues with the others, wherever a change has moved them", async () => {
    const made = [];
    for (const day of [1, 2, 3, 4, 5]) {
      made.push(await task(`day ${day}`, { dueDate: `2027-02-0${day}` }));
    }
    const first = await search({ limit: 2 });
    const shown = first.items.map((item) => item.id);
    // The first one now comes last. By offset, "day 3" would be skipped.
    value(await tasks.updateTask(ui, made[0]!.id, { dueDate: "2027-03-01" }, db()));

    const second = await search({ limit: 2, exclude: shown });
    expect(second.items.map((item) => item.title)).toEqual(["day 3", "day 4"]);
    expect(second).toMatchObject({ total: 5, nextOffset: 2 });
    const rest = await search({ exclude: [...shown, ...second.items.map((item) => item.id)] });
    expect(rest.items.map((item) => item.title)).toEqual(["day 5"]);
    expect(rest).toMatchObject({ total: 5, nextOffset: null });
    const none = await search({ exclude: made.map((one) => one.id) });
    expect(none).toMatchObject({ items: [], total: 5, nextOffset: null });
  });
});

describe("projects and tags that do not exist", () => {
  it("are refused, or left out and counted on request", async () => {
    const home = await project("home");
    await task("at home", { projectId: home.id });
    const gone = "0198a000-0000-7000-8000-000000000001";
    const input = { projects: [home.id, gone], tags: [gone] };

    expect(await searchTasks(ui, input, db(), now)).toMatchObject({
      reason: "project_not_found",
    });
    const page = value(await searchTasks(ui, input, db(), now, { dropUnknown: true }));
    expect(page.dropped).toEqual({ projects: 1, tags: 1 });
    expect(page.items.map((item) => item.title)).toEqual(["at home"]);
    const again = value(await recheckTasks(ui, input, [], db(), now, { dropUnknown: true }));
    expect(again.dropped).toEqual({ projects: 1, tags: 1 });
  });
});

describe("repeating tasks", () => {
  it("counts the next occurrence, leaves no gap, and never finds a withdrawn one", async () => {
    await userIn("Europe/Berlin");
    const water = await task("water", { dueDate: "2031-01-06", recurrenceRule: "FREQ=WEEKLY" });
    await task("other", { dueDate: "2031-01-07" });
    const first = await search();
    expect(first.items.map((item) => [item.title, item.recurrenceRule])).toEqual([
      ["water", "FREQ=WEEKLY"],
      ["other", null],
    ]);
    expect(first.items[0]!.recurrenceStart).toBe("2031-01-06");
    const shown = first.items.map((item) => item.id);

    const completed = await tasks.completeTask(ui, water.id, {}, db());
    const next = completed.status === "ok" ? completed.nextOccurrence! : undefined;
    const rest = await search({ exclude: shown });
    expect(rest.items.map((item) => item.id)).toEqual([next!.id]);
    expect(rest.total).toBe(2);

    value(await tasks.reopenTask(ui, water.id, {}, db()));
    expect((await search({ status: "all" })).items.map((item) => item.id)).not.toContain(next!.id);
    const recheck = value(await recheckTasks(ui, {}, [water.id, next!.id], db(), now));
    expect(recheck).toMatchObject({ matching: [water.id], total: 2 });
    expect(recheck.items.map((item) => item.id)).toEqual([water.id]);
  });
});
