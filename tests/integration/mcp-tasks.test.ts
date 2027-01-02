// The MCP tools that change tasks and use the trash, with a real client over HTTP
// and a real database (M-MCP-01, M-MCP-03, M-SAFE-01).
import { randomUUID } from "node:crypto";

import type { Client } from "@modelcontextprotocol/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Database } from "@/server/db/client";
import type { Author } from "@/server/services/actor";
import { revokeApiToken } from "@/server/services/api-tokens";
import type { Session } from "@/server/services/auth";
import { listHistory } from "@/server/services/history";
import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";
import { undoChange } from "@/server/services/undo";

import { openMcp } from "./support/mcp";
import { value } from "./support/services";

// The endpoint takes the database of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));

let mcp: Awaited<ReturnType<typeof openMcp>>;
let db: Database;
let session: Session;
let ui: Author;
let readToken: { token: string; id: string };
let writeToken: { token: string; id: string };

beforeAll(async () => {
  mcp = await openMcp();
  ({ db, session, ui } = mcp);
  app.database = db;
});

afterAll(() => mcp?.close());

beforeEach(async () => {
  await mcp.pool.query(
    "truncate audit_log, time_blocks, task_tags, tags, tasks, projects, api_tokens cascade",
  );
  readToken = await mcp.createToken("read", "reader");
  writeToken = await mcp.createToken("read_write", "Helper");
});

afterEach(() => mcp.disconnect());

const connect = (token = writeToken.token) => mcp.connect(token);

type Result = Awaited<ReturnType<Client["callTool"]>>;
type Item = { id: string; version: number; [key: string]: unknown };
type Answer = {
  task: Item;
  project: Item;
  event: Item;
  [key: string]: unknown;
};

const textOf = (result: Result) => (result.content as { text: string }[])[0]!.text;
const call = (client: Client, name: string, args: Record<string, unknown>) =>
  client.callTool({ name, arguments: args });
/** The answer of a call that must succeed. */
async function ok(client: Client, name: string, args: Record<string, unknown>) {
  const result = await call(client, name, args);
  if (result.isError) throw new Error(textOf(result));
  return result.structuredContent as Answer;
}
/** The message of a call that must be refused. */
async function refused(client: Client, name: string, args: Record<string, unknown>) {
  const result = await call(client, name, args);
  expect(result.isError).toBe(true);
  return textOf(result);
}

const count = async (table: "tasks" | "projects") =>
  (await mcp.pool.query(`select count(*)::int as count from ${table}`)).rows[0].count as number;

const changing = [
  "create_task",
  "update_task",
  "complete_task",
  "move_to_trash",
  "restore_from_trash",
];

describe("who may change", () => {
  it("lists the tools with their annotations", async () => {
    const listed = (await (await connect()).listTools()).tools;
    const hints = Object.fromEntries(
      listed
        .filter((tool) => changing.includes(tool.name))
        .map(({ name, annotations }) => [
          name,
          [annotations?.readOnlyHint, annotations?.destructiveHint, annotations?.idempotentHint],
        ]),
    );

    expect(hints).toEqual({
      create_task: [false, false, false],
      update_task: [false, true, true],
      complete_task: [false, false, true],
      move_to_trash: [false, true, true],
      restore_from_trash: [false, false, true],
    });
    expect(listed.filter((tool) => /delete|purge|empty/.test(tool.name))).toEqual([]);
  });

  it("neither lists nor calls them for a token that may only read", async () => {
    const task = value(await tasks.createTask(ui, { title: "Keep" }, db));
    const client = await connect(readToken.token);

    const names = (await client.listTools()).tools.map((tool) => tool.name);
    for (const name of changing) {
      expect(names).not.toContain(name);
      await expect(call(client, name, { type: "task", id: task.id })).rejects.toThrow(
        `Tool ${name} not found`,
      );
    }
    expect(await count("tasks")).toBe(1);
  });
});

describe("create_task", () => {
  it("creates a task with everything that it takes", async () => {
    const project = value(await projects.createProject(ui, { name: "Garden" }, db));
    const client = await connect();

    const made = await ok(client, "create_task", {
      title: "Water the plants",
      notes: "All of them",
      projectId: project.id,
      dueDate: "2030-05-06",
      dueTime: "09:30",
      priority: "high",
      tagNames: ["outside"],
      estimateMinutes: 20,
      subtasks: ["Fill the can", "Front bed"],
      recurrenceRule: "FREQ=WEEKLY;BYDAY=MO",
    });

    expect(made).toMatchObject({
      created: true,
      timeZone: "Europe/Berlin",
      task: {
        title: "Water the plants",
        notes: "All of them",
        priority: "high",
        dueDate: "2030-05-06",
        dueTime: "09:30",
        overdue: false,
        project: { id: project.id, name: "Garden" },
        parent: null,
        tags: [{ name: "outside" }],
        repeats: true,
        version: 1,
      },
      subtasks: [{ title: "Fill the can" }, { title: "Front bed" }],
    });
    const tagId = (made.task.tags as { id: string }[])[0]!.id;
    const sub = await ok(client, "create_task", {
      title: "Check the hose",
      parentId: made.task.id,
      tagIds: [tagId],
    });
    expect(sub.task).toMatchObject({
      parent: { id: made.task.id, title: "Water the plants" },
      project: { id: project.id },
      tags: [{ id: tagId }],
    });
  });

  it("says what to do about what it refuses", async () => {
    const client = await connect();
    const create = (args: object) =>
      refused(client, "create_task", { title: "A", ...args });

    expect(await create({ projectId: randomUUID() })).toContain("list_projects");
    expect(await create({ parentId: randomUUID() })).toContain("search_tasks");
    expect(await create({ dueTime: "09:00" })).toContain("dueDate");
    expect(await create({ recurrenceRule: "FREQ=DAILY" })).toContain("needs a due date");
    expect(await create({ dueDate: "2030-01-01", recurrenceRule: "FREQ=HOURLY" })).toContain(
      "recurrence rule is not accepted",
    );
    expect(await count("tasks")).toBe(0);
  });

  it("creates one task for the same key, also in parallel", async () => {
    const client = await connect();
    const args = { title: "Once", idempotencyKey: "request-1", subtasks: ["Part"] };

    const answers = await Promise.all(
      [1, 2, 3, 4].map(() => ok(client, "create_task", args)),
    );

    expect(new Set(answers.map((answer) => answer.task.id)).size).toBe(1);
    expect(answers.filter((answer) => answer.created)).toHaveLength(1);
    expect(await count("tasks")).toBe(2);
    // Version 8 of RFC 9562.
    expect(answers[0]!.task.id).toMatch(/^.{8}-.{4}-8.{3}-[89ab].{3}-.{12}$/);

    // As it is now, not as it was asked for.
    value(await tasks.updateTask(ui, answers[0]!.task.id, { title: "Renamed" }, db));
    const again = await ok(client, "create_task", { ...args, title: "Other" });
    expect(again).toMatchObject({ created: false, task: { title: "Renamed" } });

    const other = await mcp.createToken("read_write", "Second");
    const second = await ok(await connect(other.token), "create_task", args);
    expect(second.created).toBe(true);
    expect(second.task.id).not.toBe(answers[0]!.task.id);

    // Without a key nothing is derived.
    await ok(client, "create_task", { title: "Twice" });
    await ok(client, "create_task", { title: "Twice" });
    expect(await count("tasks")).toBe(6);
  });

  it("does not bring back what the user trashed or deleted for good", async () => {
    const client = await connect();
    const args = { title: "Once", idempotencyKey: "request-1" };
    const { id } = (await ok(client, "create_task", args)).task;

    value(await tasks.trashTask(ui, id, {}, db));
    expect(await refused(client, "create_task", args)).toContain("is in the trash");

    const listed = value(await trash.listTrash(ui, {}, db));
    value(await trash.deleteTaskForGood(ui, id, { mark: listed.entries[0]!.mark }, db));
    expect(await refused(client, "create_task", args)).toContain("deleted for good");
    expect(await count("tasks")).toBe(0);
  });

  it("says the same when the history of it is older than it is kept", async () => {
    const client = await connect();
    const args = { title: "Once", idempotencyKey: "request-1" };
    const { id } = (await ok(client, "create_task", args)).task;
    const age = () =>
      mcp.pool.query("update audit_log set created_at = created_at - interval '7 months'");

    value(await tasks.trashTask(ui, id, {}, db));
    await age();
    expect(await refused(client, "create_task", args)).toContain("is in the trash");

    const listed = value(await trash.listTrash(ui, {}, db));
    value(await trash.deleteTaskForGood(ui, id, { mark: listed.entries[0]!.mark }, db));
    await age();
    expect(await refused(client, "create_task", args)).toContain("deleted for good");
    expect(await count("tasks")).toBe(0);
  });

  it("refuses a key whose ID an item of another kind has", async () => {
    const client = await connect();
    const args = { title: "Once", idempotencyKey: "request-1" };
    const { id } = (await ok(client, "create_task", args)).task;
    await mcp.pool.query("truncate audit_log, task_tags, tasks cascade");
    value(await projects.createProject(ui, { id, name: "Taken" }, db));

    expect(await refused(client, "create_task", args)).toContain("Send another one");
    expect(await count("tasks")).toBe(0);
  });
});

describe("get_task", () => {
  const notes = `${"🌱".repeat(250)}\nThe last line.`;

  it("returns one task completely, also to a token that may only read", async () => {
    const task = value(
      await tasks.createTask(
        ui,
        {
          title: "Plan",
          notes,
          dueDate: "2030-01-07",
          recurrenceRule: "FREQ=WEEKLY",
          estimateMinutes: 45,
          subtasks: [{ title: "First" }, { title: "Second" }],
        },
        db,
      ),
    );
    const client = await connect(readToken.token);

    const found = await ok(client, "get_task", { id: task.id });

    expect(found).toMatchObject({
      task: {
        id: task.id,
        notes,
        notesTruncated: false,
        estimateMinutes: 45,
        recurrenceRule: "FREQ=WEEKLY",
        version: task.version,
      },
      subtasks: [
        { title: "First", status: "open", version: 1 },
        { title: "Second", status: "open", version: 1 },
      ],
      timeZone: "Europe/Berlin",
    });
    expect(found.task).not.toHaveProperty("completedAt");

    value(await tasks.completeTask(ui, task.id, { wholeSeries: true }, db));
    const done = await ok(client, "get_task", { id: task.id });
    expect(done.task.completedAt).toEqual(expect.any(String));
  });

  it("does not find a task in the trash", async () => {
    const task = value(await tasks.createTask(ui, { title: "Gone" }, db));
    value(await tasks.trashTask(ui, task.id, {}, db));

    expect(await refused(await connect(), "get_task", { id: task.id })).toContain(
      "search_tasks",
    );
  });

  it("lets the notes be changed without losing any of them", async () => {
    const task = value(await tasks.createTask(ui, { title: "Plan", notes }, db));
    const client = await connect();

    const read = (await ok(client, "get_task", { id: task.id })).task;
    await ok(client, "update_task", {
      id: task.id,
      version: read.version,
      notes: `${read.notes as string}\nAdded.`,
    });

    expect(value(await tasks.getTask(ui, task.id, db)).notes).toBe(`${notes}\nAdded.`);
  });
});

describe("update_task", () => {
  it("changes only the given fields, and null removes a value", async () => {
    const project = value(await projects.createProject(ui, { name: "Office" }, db));
    const client = await connect();
    const { task } = await ok(client, "create_task", {
      title: "Report",
      notes: "Draft",
      dueDate: "2030-01-02",
      dueTime: "10:00",
      estimateMinutes: 30,
      tagNames: ["work"],
      subtasks: ["Numbers"],
    });

    const moved = await ok(client, "update_task", {
      id: task.id,
      version: task.version,
      projectId: project.id,
      priority: "low",
      tagNames: ["later"],
    });
    expect(moved).toMatchObject({
      changed: true,
      task: {
        title: "Report",
        notes: "Draft",
        dueTime: "10:00",
        priority: "low",
        project: { name: "Office" },
        tags: [{ name: "later" }],
      },
    });
    expect(
      (await ok(client, "update_task", { id: task.id, version: moved.task.version })).changed,
    ).toBe(false);

    const cleared = await ok(client, "update_task", {
      id: task.id,
      version: moved.task.version,
      projectId: null,
      dueDate: null,
      estimateMinutes: null,
    });
    expect(cleared.task).toMatchObject({ project: null, dueDate: null, dueTime: null });
  });

  it("overwrites nothing on an old version, and shows the present state", async () => {
    const task = value(await tasks.createTask(ui, { title: "Mine" }, db));
    value(await tasks.updateTask(ui, task.id, { title: "Newer" }, db));
    const client = await connect();

    for (const [name, args] of [
      ["update_task", { title: "Old" }],
      ["complete_task", {}],
      ["move_to_trash", { type: "task" }],
    ] as const) {
      const message = await refused(client, name, {
        id: task.id,
        version: task.version,
        ...args,
      });
      expect(message).toContain("nothing was changed");
      expect(message).toContain('"title":"Newer"');
      expect(message).toContain(`version ${task.version + 1}.`);
    }
    expect(value(await tasks.getTask(ui, task.id, db))).toMatchObject({
      title: "Newer",
      status: "open",
      version: task.version + 1,
    });

    expect(
      await refused(client, "update_task", { id: randomUUID(), version: 1, title: "A" }),
    ).toContain("search_tasks");
  });
});

describe("notes that the agent has not seen", () => {
  const notes = "🌱".repeat(250);

  it("are whole in the conflict of update_task, with what else it could overwrite", async () => {
    const task = value(await tasks.createTask(ui, { title: "Plan", notes }, db));
    const client = await connect();
    value(await tasks.updateTask(ui, task.id, { notes: `${notes}\nAppended.` }, db));

    const message = await refused(client, "update_task", {
      id: task.id,
      version: task.version,
      notes: "Mine",
    });

    expect(message).toContain("Appended.");
    expect(message).toContain('"estimateMinutes":null');
    expect(message).toContain('"recurrenceRule":null');
    expect(message).toContain("merge yours");
    expect(value(await tasks.getTask(ui, task.id, db)).notes).toBe(`${notes}\nAppended.`);
  });

  it("are announced by the other conflicts, if get_task can read them", async () => {
    const task = value(await tasks.createTask(ui, { title: "Plan", notes }, db));
    value(await tasks.updateTask(ui, task.id, { title: "Newer" }, db));
    const client = await connect();
    const old = { id: task.id, version: task.version };

    expect(await refused(client, "complete_task", old)).toContain("get_task");
    expect(await refused(client, "move_to_trash", { type: "task", ...old })).toContain(
      "get_task",
    );
    value(await tasks.trashTask(ui, task.id, {}, db));
    expect(await refused(client, "restore_from_trash", { type: "task", ...old })).not.toContain(
      "get_task",
    );
  });

  it("are an empty text in get_task if there are none", async () => {
    const task = value(await tasks.createTask(ui, { title: "Bare" }, db));

    const found = await ok(await connect(), "get_task", { id: task.id });

    expect(found.task).toMatchObject({ notes: "", notesTruncated: false });
  });
});

describe("a repeating task", () => {
  const daily = async (client: Client) =>
    (
      await ok(client, "create_task", {
        title: "Daily",
        dueDate: "2030-01-01",
        recurrenceRule: "FREQ=DAILY",
        subtasks: ["Step"],
      })
    ).task;

  it("completes one date, and does nothing the second time", async () => {
    const client = await connect();
    const task = await daily(client);
    const args = { id: task.id, version: task.version, occurrenceDate: "2030-01-01" };

    const done = await ok(client, "complete_task", args);
    expect(done).toMatchObject({
      task: { id: task.id, status: "open", dueDate: "2030-01-02" },
      occurrence: { date: "2030-01-01" },
    });
    expect(done).not.toHaveProperty("note");

    const rows = await count("tasks");
    const again = await ok(client, "complete_task", args);
    expect(again.note).toContain("nothing was changed");
    expect(again.occurrence).toEqual(done.occurrence);
    expect(await count("tasks")).toBe(rows);
  });

  it("needs a date or the whole series to be completed", async () => {
    const client = await connect();
    const task = await daily(client);

    expect(await refused(client, "complete_task", { id: task.id })).toContain("occurrenceDate");
    const done = await ok(client, "complete_task", { id: task.id, wholeSeries: true });
    expect(done.task).toMatchObject({ status: "completed" });
  });

  it("changes and removes one date alone", async () => {
    const client = await connect();
    const task = await daily(client);

    const moved = await ok(client, "update_task", {
      id: task.id,
      version: task.version,
      occurrenceDate: "2030-01-02",
      title: "Only once",
      dueTime: "08:00",
    });
    expect(moved.task).toMatchObject({ seriesId: task.id, occurrenceDate: "2030-01-02" });
    const gone = await ok(client, "move_to_trash", {
      type: "task",
      id: task.id,
      occurrenceDate: "2030-01-03",
    });
    expect(gone).toMatchObject({ inTrash: true });
    expect(gone.id).not.toBe(task.id);

    const again = await ok(client, "move_to_trash", {
      type: "task",
      id: task.id,
      occurrenceDate: "2030-01-03",
    });
    expect(again).toMatchObject({ id: gone.id, inTrash: true });
    expect(again.note).toContain("already");
    await ok(client, "complete_task", { id: task.id, occurrenceDate: "2030-01-01" });

    const range = { from: "2030-01-01", to: "2030-01-04" };
    const listed = await ok(client, "list_calendar", range);
    const entries = listed.entries as { title: string; date: string }[];
    expect(entries.map((entry) => [entry.date, entry.title]))
      .toEqual([
        ["2030-01-01", "Daily"],
        ["2030-01-02", "Only once"],
        ["2030-01-04", "Daily"],
      ]);
  });
});

describe("the trash", () => {
  it("takes tasks and projects and gives them back, without deleting", async () => {
    const project = value(await projects.createProject(ui, { name: "Garden" }, db));
    const task = value(
      await tasks.createTask(ui, { title: "Dig", projectId: project.id }, db),
    );
    value(await tasks.createTask(ui, { title: "Spade", parentId: task.id }, db));
    const client = await connect();

    for (const [type, id, along] of [
      ["task", task.id, 1],
      ["project", project.id, 2],
    ] as const) {
      const gone = await ok(client, "move_to_trash", { type, id });
      expect(gone).toMatchObject({ type, id, inTrash: true, tasksAlsoMoved: along });
      expect(gone[type]).toMatchObject({ id });
      const again = await ok(client, "move_to_trash", { type, id, version: 1 });
      expect(again.note).toContain("nothing was changed");

      const back = await ok(client, "restore_from_trash", { type, id });
      expect(back).toMatchObject({ type, id, inTrash: false });
      expect((await ok(client, "restore_from_trash", { type, id })).note).toContain(
        "not in the trash",
      );
      expect(
        await refused(client, "move_to_trash", { type, id, version: 1 }),
      ).toContain("nothing was changed");
    }
    expect(await refused(client, "restore_from_trash", { type: "task", id: randomUUID() })).toContain(
      "search_tasks",
    );

    expect(value(await trash.listTrash(ui, {}, db)).entries).toEqual([]);
    expect([await count("tasks"), await count("projects")]).toEqual([2, 1]);
    const { rows } = await mcp.pool.query(
      "select 1 from audit_log where before is null and after is null",
    );
    expect(rows).toEqual([]);
  });
});

describe("the history", () => {
  const entries = async (by = ui) => value(await listHistory(by, {}, db)).entries;

  it("names the token of a change, also a revoked one, only to its user", async () => {
    await ok(await connect(), "create_task", { title: "A" });

    const named = { actor: "mcp", tokenId: writeToken.id, tokenName: "Helper" };
    expect((await entries())[0]).toMatchObject(named);
    await revokeApiToken(session, writeToken.id, db);
    expect((await entries())[0]).toMatchObject(named);
    expect((await entries({ actor: "ui", userId: randomUUID() }))[0]!.tokenName).toBeNull();
    await mcp.pool.query("delete from api_tokens where id = $1", [writeToken.id]);
    expect((await entries())[0]).toMatchObject({ actor: "mcp", tokenName: null });
  });

  it("names the token of the change that an undo takes back", async () => {
    await ok(await connect(), "create_task", { title: "A" });
    expect((await undoChange(ui, (await entries())[0]!.changeId, db)).status).toBe("ok");

    expect((await entries())[0]).toMatchObject({
      actor: "ui",
      tokenName: null,
      undoOf: { actor: "mcp", tokenName: "Helper" },
    });
    const stranger = await entries({ actor: "ui", userId: randomUUID() });
    expect(stranger[0]!.undoOf!.tokenName).toBeNull();
  });

  it("lets the user undo what an agent did", async () => {
    const client = await connect();
    const { task } = await ok(client, "create_task", { title: "Before" });
    await ok(client, "update_task", { id: task.id, version: 1, title: "After" });
    await ok(client, "complete_task", { id: task.id });
    await ok(client, "move_to_trash", { type: "task", id: task.id });

    // The newest first: trashing, completing, changing, creating.
    for (const entry of await entries()) {
      expect(entry).toMatchObject({ actor: "mcp", tokenName: "Helper" });
      expect((await undoChange(ui, entry.changeId, db)).status).toBe("ok");
    }
    expect((await ok(client, "restore_from_trash", { type: "task", id: task.id })).task).toMatchObject(
      { title: "Before", status: "open" },
    );
  });
});
