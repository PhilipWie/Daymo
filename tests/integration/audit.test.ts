// Every written row must have its audit row. Triggers that only exist here record
// what each service function really writes.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as schema from "@/server/db/schema";
import type { AuditAction, AuditedEntity } from "@/lib/task-values";
import * as events from "@/server/services/events";
import * as focus from "@/server/services/focus";
import * as history from "@/server/services/history";
import * as projects from "@/server/services/projects";
import { loadItems } from "@/server/services/records";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";
import * as blocks from "@/server/services/time-blocks";
import * as trashService from "@/server/services/trash";
import * as undo from "@/server/services/undo";

import { openServiceDatabase, value } from "./support/services";
import { mcp, system, ui } from "./support/authors";

// The modules whose functions write through `change.ts` or only read.
const modules = {
  events,
  focus,
  history,
  projects,
  tags,
  tasks,
  "time-blocks": blocks,
  trash: trashService,
  undo,
};
// Reads the audited tables. Its functions get read access only.
const readers = [
  "free-slots",
  "history-values",
  "item-states",
  "queries",
  "records",
  "task-search",
  "undo-links",
];
// Parts of an action of another module. They write only through its `Change`.
const parts = [
  "occurrences",
  "kinds/index",
  "kinds/kind",
  "kinds/event",
  "kinds/project",
  "kinds/tag",
  "kinds/task",
  "kinds/time-block",
  "kinds/focus-session",
];
// The other services. They must not import an audited table: a write of theirs
// would not be seen here. Nor the kinds, which hand out their tables.
const others = [
  "actor",
  "api-tokens",
  "auth",
  "health",
  "initial-user",
  "login-limit",
  "login-log",
  "position",
  "query-error",
  "recurrence-preview",
  "results",
  "series",
  "snapshot",
  "trash-content",
  "user-settings",
];
const auditedImports = ["projects", "tasks", "tags", "taskTags", "events", "eventExceptions", "eventCompletions", "timeBlocks", "focusSessions", "auditLog"];

/** The audited tables that this source can reach at run time. */
function auditedTablesImported(source: string): string[] {
  const imports = /\b(?:import|export)\s+(type\s+)?([^;"']*?)\s*from\s+["']([^"']+)["']/g;
  return [...source.matchAll(imports)]
    .filter(([, type, , from]) => !type && from!.endsWith("db/schema"))
    .flatMap(([, , names]) => {
      // `* as schema` reaches all of them.
      if (names!.includes("*")) return auditedImports;
      const imported = names!.replace(/[{}]/g, "").split(",");
      return imported
        .map((name) => name.trim().split(/\s+/)[0]!)
        .filter((name) => auditedImports.includes(name));
    });
}
const auditedTables = [
  "projects",
  "tasks",
  "tags",
  "task_tags",
  "events",
  "event_exceptions",
  "event_completions",
  "time_blocks",
  "focus_sessions",
];
const unauditedTables = ["users", "sessions", "login_failures", "api_tokens", "calendars"];

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
const db = () => database.db;
const query = async <T extends object>(text: string) => (await database.pool.query<T>(text)).rows;

beforeAll(async () => {
  database = await openServiceDatabase();
  await database.pool.query(`
    create table test_writes (
      table_name text, operation text, item_id uuid, txid xid8 default pg_current_xact_id()
    );
    create function test_record() returns trigger language plpgsql as $$
    declare
      item jsonb := to_jsonb(case when TG_OP = 'DELETE' then OLD else NEW end);
    begin
      insert into test_writes (table_name, operation, item_id) values (
        TG_TABLE_NAME, TG_OP,
        -- These are items of their own, their task is not written with them.
        case when TG_TABLE_NAME in ('time_blocks', 'focus_sessions') then (item->>'id')::uuid else
          coalesce(item->>'entity_id', item->>'task_id', item->>'event_id', item->>'id')::uuid
        end
      );
      return null;
    end $$;
  `);
  for (const table of [...auditedTables, "audit_log"]) {
    await database.pool.query(
      `create trigger test_record after insert or update or delete on ${table}
       for each row execute function test_record()`,
    );
  }
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
});

// Fixtures, made through the services.
const task = async (input: object = {}) =>
  value(await tasks.createTask(ui, { title: "Task", ...input }, db()));
const project = async (input: object = {}) =>
  value(await projects.createProject(ui, { name: "Project", ...input }, db()));
const tag = async (name: string) => value(await tags.createTag(ui, { name }, db()));
const done = async (id: string) => value(await tasks.completeTask(ui, id, {}, db()));
const trash = async (id: string) => value(await tasks.trashTask(ui, id, {}, db()));

const everyDay = { dueDate: "2027-03-01", recurrenceRule: "FREQ=DAILY" };
const reopenIt = async (id: string) => value(await tasks.reopenTask(ui, id, {}, db()));

/** A repeating task with one subtask and a tag. */
async function repeating() {
  const label = await tag("repeating");
  const parent = await task({ ...everyDay, tagIds: [label.id] });
  const child = await task({ parentId: parent.id, tagIds: [label.id] });
  return { parent, child };
}

/** The next occurrence of a task and its subtask. */
async function nextOf(id: string) {
  const [next] = await query<{ id: string }>(`select id from tasks where previous_id = '${id}'`);
  const [child] = await query<{ id: string }>(`select id from tasks where parent_id = '${next!.id}'`);
  return { next: next!, child: child! };
}

/** A parent with two subtasks in a project, all with a tag. */
async function family() {
  const home = await project();
  const label = await tag("label");
  const parent = await task({ projectId: home.id, tagIds: [label.id] });
  const one = await task({ parentId: parent.id, tagIds: [label.id] });
  const two = await task({ parentId: parent.id });
  return { home, label, parent, one, two };
}

/** An audit row: the changed item, or "new" for a created one, its kind and the action. */
type Expected = `${string} ${AuditedEntity} ${AuditAction}`;
function the(
  item: { id: string } | "new",
  entity: AuditedEntity,
  action: AuditAction,
): Expected {
  return `${item === "new" ? item : item.id} ${entity} ${action}`;
}

type Done = { changeId: string };

// What the user saw of the trash.
const listed = async () => value(await trashService.listTrash(ui, {}, db()));
const markFor = async (id: string) => (await listed()).entries.find((e) => e.id === id)!.mark;

/** Prepares data and returns the call, and the audit rows that it must write. */
type Scenario = () => Promise<[expected: Expected[], run: () => Promise<{ status: string }>]>;

const times = { start: "2027-03-01T09:00", end: "2027-03-01T10:00" };
const event = async () =>
  value(await events.createEvent(ui, { title: "Event", ...times }, db()));
const series = async () =>
  value(
    await events.createEvent(
      ui,
      { title: "Event", ...times, recurrenceRule: "FREQ=DAILY" },
      db(),
    ),
  );
const trashedEvent = async () => {
  const one = await event();
  return value(await events.trashEvent(ui, one.id, {}, db()));
};

const range = { from: "2027-03-01", to: "2027-03-02" };
/** A task with a block, and another task. */
async function planned() {
  const one = await task();
  const input = { taskId: one.id, start: "2027-03-01T09:00", minutes: 60 };
  const block = value(await blocks.createBlock(ui, input, db()));
  return { one, block };
}

const start = async (input: object = {}) =>
  value(await focus.startFocus(ui, { kind: "focus", ...input }, db()));
const over = async (input: object = {}) => {
  const one = await start(input);
  return value(await focus.finishFocus(ui, one.id, {}, db()));
};
/** One action on a running session, or on a paused one. */
const onSession = (
  run: typeof focus.pauseFocus,
  action: AuditAction,
  paused = false,
): Scenario =>
  async () => {
    const one = await start();
    if (paused) await focus.pauseFocus(ui, one.id, {}, db());
    return [[the(one, "focus_session", action)], () => run(ui, one.id, {}, db())];
  };

const scenarios: Record<string, Scenario[]> = {
  "focus.startFocus": [
    async () => [
      [the("new", "focus_session", "create")],
      () => focus.startFocus(ui, { kind: "focus" }, db()),
    ],
  ],
  "focus.pauseFocus": [onSession(focus.pauseFocus, "update")],
  "focus.resumeFocus": [onSession(focus.resumeFocus, "update", true)],
  "focus.finishFocus": [
    onSession(focus.finishFocus, "complete"),
    onSession(focus.finishFocus, "complete", true),
  ],
  "focus.cancelFocus": [onSession(focus.cancelFocus, "update")],
  "focus.removeFocus": [
    async () => {
      const one = await over();
      return [
        [the(one, "focus_session", "delete")],
        () => focus.removeFocus(ui, one.id, {}, db()),
      ];
    },
  ],
  "focus.checkStart": [
    async () => {
      const one = await task();
      return [[], () => focus.checkStart(ui, { kind: "focus", taskId: one.id }, db())];
    },
  ],
  "focus.getSession": [
    async () => {
      const one = await over();
      return [[], () => focus.getSession(ui, one.id, db())];
    },
  ],
  "focus.getFocus": [
    async () => {
      await start();
      return [[], () => focus.getFocus(ui, db())];
    },
  ],
  "focus.listFocus": [
    async () => {
      await start();
      return [[], () => focus.listFocus(ui, { date: "2027-03-01" }, db())];
    },
  ],
  "focus.focusStats": [
    async () => {
      await over();
      return [[], () => focus.focusStats(ui, { period: "this_week" }, db())];
    },
  ],
  "focus.focusTotals": [
    async () => {
      const one = await task();
      await over({ taskId: one.id });
      return [[], () => focus.focusTotals(ui, { taskIds: [one.id] }, db())];
    },
  ],
  "time-blocks.createBlock": [
    async () => {
      const one = await task();
      const input = { taskId: one.id, start: "2027-03-01T09:00", minutes: 60 };
      return [[the("new", "time_block", "create")], () => blocks.createBlock(ui, input, db())];
    },
  ],
  "time-blocks.createTaskWithBlock": [
    async () => {
      const taskId = randomUUID();
      const input = {
        task: { id: taskId, title: "Plan" },
        block: { id: randomUUID(), start: "2027-03-01T09:00", minutes: 60 },
      };
      return [
        [the("new", "task", "create"), the("new", "time_block", "create")],
        () => blocks.createTaskWithBlock(ui, input, db()),
      ];
    },
  ],
  "time-blocks.updateBlock": [
    async () => {
      const { block } = await planned();
      return [
        [the(block, "time_block", "update")],
        () => blocks.updateBlock(ui, block.id, { minutes: 5 }, db()),
      ];
    },
  ],
  "time-blocks.postponeTask": [
    async () => {
      const one = await task({ dueDate: "2027-03-01" });
      const input = { taskId: one.id, start: "2027-03-01T09:00", minutes: 60 };
      const block = value(await blocks.createBlock(ui, input, db()));
      const seen = { id: block.id, version: block.version };
      const request = { to: "2027-03-02", expectedVersion: one.version, blocks: [seen] };
      const at = new Date("2027-03-01T00:00:00Z");
      return [
        [the(one, "task", "update"), the(block, "time_block", "update")],
        () => blocks.postponeTask(ui, one.id, request, db(), at),
      ];
    },
  ],
  "time-blocks.removeBlock": [
    async () => {
      const { block } = await planned();
      return [[the(block, "time_block", "delete")], () => blocks.removeBlock(ui, block.id, {}, db())];
    },
  ],
  "time-blocks.listBlocks": [
    async () => {
      await planned();
      return [[], () => blocks.listBlocks(ui, range, db())];
    },
  ],
  "time-blocks.listUnplanned": [
    async () => {
      await planned();
      return [[], () => blocks.listUnplanned(ui, {}, db())];
    },
  ],
  "time-blocks.nextBlockEnd": [
    async () => {
      await planned();
      return [[], () => blocks.nextBlockEnd(ui, {}, db())];
    },
  ],
  "time-blocks.plannedTimes": [
    async () => {
      const { one } = await planned();
      return [[], () => blocks.plannedTimes(ui, { taskIds: [one.id] }, db())];
    },
  ],
  "events.createEvent": [
    async () => [
      [the("new", "event", "create")],
      () => events.createEvent(ui, { title: "New", ...times }, db()),
    ],
  ],
  "events.updateEvent": [
    async () => {
      const one = await event();
      const input = { end: "2027-03-01T11:00" };
      return [[the(one, "event", "update")], () => events.updateEvent(ui, one.id, input, db())];
    },
    // The same times again write nothing.
    async () => {
      const one = await event();
      return [[], () => events.updateEvent(ui, one.id, times, db())];
    },
  ],
  "events.updateOccurrence": [
    async () => {
      const one = await series();
      const input = { title: "Other" };
      return [
        [the(one, "event", "update")],
        () => events.updateOccurrence(ui, one.id, "2027-03-02", input, db()),
      ];
    },
  ],
  "events.cancelOccurrence": [
    async () => {
      const one = await series();
      return [
        [the(one, "event", "update")],
        () => events.cancelOccurrence(ui, one.id, "2027-03-02", {}, db()),
      ];
    },
  ],
  "events.resetOccurrence": [
    async () => {
      const one = await series();
      await events.cancelOccurrence(ui, one.id, "2027-03-02", {}, db());
      return [
        [the(one, "event", "update")],
        () => events.resetOccurrence(ui, one.id, "2027-03-02", {}, db()),
      ];
    },
  ],
  "events.completeEvent": [
    async () => {
      const one = await event();
      return [[the(one, "event", "complete")], () => events.completeEvent(ui, one.id, {}, db())];
    },
    async () => {
      const one = await event();
      await events.completeEvent(ui, one.id, {}, db());
      return [[], () => events.completeEvent(ui, one.id, {}, db())];
    },
  ],
  "events.reopenEvent": [
    async () => {
      const one = await event();
      await events.completeEvent(ui, one.id, {}, db());
      return [[the(one, "event", "reopen")], () => events.reopenEvent(ui, one.id, {}, db())];
    },
  ],
  "events.completeOccurrence": [
    async () => {
      const one = await series();
      return [
        [the(one, "event", "complete")],
        () => events.completeOccurrence(ui, one.id, "2027-03-02", {}, db()),
      ];
    },
  ],
  "events.reopenOccurrence": [
    async () => {
      const one = await series();
      await events.completeOccurrence(ui, one.id, "2027-03-02", {}, db());
      return [
        [the(one, "event", "reopen")],
        () => events.reopenOccurrence(ui, one.id, "2027-03-02", {}, db()),
      ];
    },
  ],
  "events.trashEvent": [
    async () => {
      const one = await event();
      return [[the(one, "event", "trash")], () => events.trashEvent(ui, one.id, {}, db())];
    },
  ],
  "events.restoreEvent": [
    async () => {
      const one = await trashedEvent();
      return [[the(one, "event", "restore")], () => events.restoreEvent(ui, one.id, {}, db())];
    },
  ],
  "events.getEvent": [
    async () => {
      const one = await event();
      return [[], () => events.getEvent(ui, one.id, db())];
    },
  ],
  "events.listEvents": [
    async () => [
      [],
      () => events.listEvents(ui, { from: "2027-03-01", to: "2027-03-02" }, db()),
    ],
  ],
  "events.listCalendar": [
    async () => [
      [],
      () => events.listCalendar(ui, { from: "2027-03-01", to: "2027-03-02" }, db()),
    ],
  ],
  "trash.deleteEventForGood": [
    async () => {
      const one = await trashedEvent();
      const mark = await markFor(one.id);
      return [
        [the(one, "event", "delete")],
        () => trashService.deleteEventForGood(ui, one.id, { mark }, db()),
      ];
    },
  ],
  "tasks.createTask": [
    async () => [[the("new", "task", "create")], () => tasks.createTask(ui, { title: "New" }, db())],
    // A tagged subtask of a completed task, which reopens it.
    async () => {
      const parent = await task();
      await done(parent.id);
      const label = await tag("new");
      const input = { title: "New", parentId: parent.id, tagIds: [label.id] };
      return [[the("new", "task", "create"), the(parent, "task", "reopen")], () => tasks.createTask(ui, input, db())];
    },
  ],
  "tasks.updateTask": [
    async () => {
      const one = await task({ dueDate: "2027-03-01", dueTime: "09:00" });
      return [[the(one, "task", "update")], () => tasks.updateTask(ui, one.id, { dueDate: null }, db())];
    },
    async () => {
      const one = await task();
      return [[], () => tasks.updateTask(ui, one.id, { title: one.title }, db())];
    },
  ],
  "tasks.completeTask": [
    async () => {
      const { parent, one, two } = await family();
      return [[parent, one, two].map((item) => the(item, "task", "complete")), () => tasks.completeTask(ui, parent.id, {}, db())];
    },
    // Creates the next occurrence with its subtask.
    async () => {
      const { parent, child } = await repeating();
      return [[the(parent, "task", "complete"), the(child, "task", "complete"), the("new", "task", "create"), the("new", "task", "create")], () => tasks.completeTask(ui, parent.id, {}, db())];
    },
    // Brings the same one back, with one subtask more.
    async () => {
      const { parent } = await repeating();
      await done(parent.id);
      const again = await nextOf(parent.id);
      await reopenIt(parent.id);
      const added = await task({ parentId: parent.id });
      return [[the(parent, "task", "complete"), the(added, "task", "complete"), the(again.next, "task", "restore"), the(again.child, "task", "restore"), the("new", "task", "create")], () => tasks.completeTask(ui, parent.id, {}, db())];
    },
    // Brings it back with one subtask less.
    async () => {
      const { parent, child } = await repeating();
      await done(parent.id);
      const again = await nextOf(parent.id);
      await reopenIt(parent.id);
      await trash(child.id);
      return [[the(parent, "task", "complete"), the(again.next, "task", "restore"), the(again.child, "task", "update")], () => tasks.completeTask(ui, parent.id, {}, db())];
    },
  ],
  "tasks.reopenTask": [
    async () => {
      const { parent, one } = await family();
      await done(parent.id);
      return [[the(one, "task", "reopen"), the(parent, "task", "reopen")], () => tasks.reopenTask(ui, one.id, {}, db())];
    },
    // Takes the next occurrence back.
    async () => {
      const { parent, child } = await repeating();
      await done(parent.id);
      const again = await nextOf(parent.id);
      return [[the(child, "task", "reopen"), the(parent, "task", "reopen"), the(again.next, "task", "trash"), the(again.child, "task", "trash")], () => tasks.reopenTask(ui, child.id, {}, db())];
    },
  ],
  "tasks.moveTask": [
    // Into another project, with the subtasks, one of them in the trash.
    async () => {
      const { parent, one, two } = await family();
      await trash(one.id);
      const other = await project();
      return [[parent, one, two].map((item) => the(item, "task", "move")), () => tasks.moveTask(ui, parent.id, { projectId: other.id }, db())];
    },
    // Under a completed task. The trashed subtask becomes a normal task.
    async () => {
      const child = await task();
      const trashed = await task({ parentId: child.id });
      await trash(trashed.id);
      const target = await task();
      await done(target.id);
      return [[the(child, "task", "move"), the(trashed, "task", "move"), the(target, "task", "reopen")], () => tasks.moveTask(ui, child.id, { parentId: target.id }, db())];
    },
    // After an occurrence that shares its position with the next one.
    async () => {
      const first = await task(everyDay);
      const other = await task();
      await done(first.id);
      const [next] = await query<{ id: string }>(`select id from tasks where previous_id = '${first.id}'`);
      return [[the(next!, "task", "move"), the(other, "task", "move")], () => tasks.moveTask(ui, other.id, { after: first.id }, db())];
    },
  ],
  "tasks.trashTask": [
    async () => {
      const { parent, one, two } = await family();
      return [[parent, one, two].map((item) => the(item, "task", "trash")), () => tasks.trashTask(ui, parent.id, {}, db())];
    },
  ],
  "tasks.restoreTask": [
    async () => {
      const { parent, one, two } = await family();
      await trash(parent.id);
      return [[parent, one, two].map((item) => the(item, "task", "restore")), () => tasks.restoreTask(ui, parent.id, {}, db())];
    },
  ],
  "tasks.getTask": [
    async () => {
      const one = await task();
      return [[], () => tasks.getTask(ui, one.id, db())];
    },
  ],
  "tasks.countInbox": [async () => [[], () => tasks.countInbox(ui, db())]],
  "tasks.listTasksByStatus": [
    async () => [[], () => tasks.listTasksByStatus(ui, { projectId: null }, db())],
  ],
  "tasks.listAllTasks": [async () => [[], () => tasks.listAllTasks(ui, {}, db())]],
  "tasks.listDueTasks": [
    async () => [[], () => tasks.listDueTasks(ui, { from: "2027-03-01", to: "2027-03-02" }, db())],
  ],
  "tasks.listToday": [async () => [[], () => tasks.listToday(ui, {}, db())]],
  "tasks.listTasks": [
    async () => {
      await task();
      return [[], () => tasks.listTasks(ui, { projectId: null }, db())];
    },
  ],
  "projects.createProject": [
    async () => [[the("new", "project", "create")], () => projects.createProject(ui, { name: "New" }, db())],
  ],
  "projects.updateProject": [
    async () => {
      const home = await project();
      return [[the(home, "project", "update")], () => projects.updateProject(ui, home.id, { name: "Renamed" }, db())];
    },
  ],
  "projects.archiveProject": [
    async () => {
      const home = await project();
      return [[the(home, "project", "archive")], () => projects.archiveProject(ui, home.id, {}, db())];
    },
  ],
  "projects.unarchiveProject": [
    async () => {
      const home = await project();
      await projects.archiveProject(ui, home.id, {}, db());
      return [[the(home, "project", "unarchive")], () => projects.unarchiveProject(ui, home.id, {}, db())];
    },
  ],
  "projects.moveProject": [
    async () => {
      await project();
      const second = await project();
      return [[the(second, "project", "move")], () => projects.moveProject(ui, second.id, { after: null }, db())];
    },
  ],
  "projects.trashProject": [
    async () => {
      const { home, parent, one, two } = await family();
      return [[the(home, "project", "trash"), ...[parent, one, two].map((item) => the(item, "task", "trash"))], () => projects.trashProject(ui, home.id, {}, db())];
    },
  ],
  "projects.restoreProject": [
    async () => {
      const { home, parent, one, two } = await family();
      await projects.trashProject(ui, home.id, {}, db());
      return [[the(home, "project", "restore"), ...[parent, one, two].map((item) => the(item, "task", "restore"))], () => projects.restoreProject(ui, home.id, {}, db())];
    },
  ],
  "projects.listProjects": [async () => [[], () => projects.listProjects(ui, {}, db())]],
  "projects.listProjectsWithCounts": [
    async () => [[], () => projects.listProjectsWithCounts(ui, db())],
  ],
  "tags.createTag": [async () => [[the("new", "tag", "create")], () => tags.createTag(ui, { name: "new" }, db())]],
  "tags.renameTag": [
    async () => {
      const label = await tag("old");
      return [[the(label, "tag", "update")], () => tags.renameTag(ui, label.id, { name: "new" }, db())];
    },
  ],
  "tags.deleteTag": [
    // Also from a task in the trash.
    async () => {
      const { label, parent, one } = await family();
      await trash(one.id);
      return [[the(label, "tag", "delete"), the(parent, "task", "update"), the(one, "task", "update")], () => tags.deleteTag(ui, label.id, {}, db())];
    },
  ],
  "tags.assignTags": [
    async () => {
      const { label, parent } = await family();
      const other = await tag("other");
      const input = { tagIds: [other.id] };
      expect(parent.tagIds).toEqual([label.id]);
      return [[the(parent, "task", "update")], () => tags.assignTags(ui, parent.id, input, db())];
    },
  ],
  "tags.listTags": [async () => [[], () => tags.listTags(ui, db())]],
  "tags.listTagsWithCounts": [async () => [[], () => tags.listTagsWithCounts(ui, db())]],
  "history.changedVersions": [
    async () => {
      const one = await task();
      const { changeId } = (await tasks.completeTask(ui, one.id, {}, db())) as Done;
      return [[], () => history.changedVersions(ui, changeId, db())];
    },
  ],
  "history.changedLists": [
    async () => {
      const one = await task();
      const { changeId } = (await tasks.completeTask(ui, one.id, {}, db())) as Done;
      return [[], () => history.changedLists(ui, changeId, db())];
    },
  ],
  "history.listHistory": [
    async () => {
      await family();
      return [[], () => history.listHistory(ui, {}, db())];
    },
  ],
  "undo.undoChange": [
    async () => {
      const { parent, one, two } = await family();
      const { changeId } = (await tasks.completeTask(ui, parent.id, {}, db())) as Done;
      return [[parent, one, two].map((item) => the(item, "task", "reopen")), () => undo.undoChange(ui, changeId, db())];
    },
    // Bringing a deleted tag back.
    async () => {
      const { label, parent, one } = await family();
      const { changeId } = (await tags.deleteTag(ui, label.id, {}, db())) as Done;
      return [
        [the("new", "tag", "create"), the(parent, "task", "update"), the(one, "task", "update")],
        () => undo.undoChange(ui, changeId, db()),
      ];
    },
  ],
  "trash.listTrash": [
    async () => {
      const { parent } = await family();
      await trash(parent.id);
      return [[], () => trashService.listTrash(ui, {}, db())];
    },
  ],
  "trash.isDeletedForGood": [
    async () => {
      const { parent } = await family();
      return [[], () => trashService.isDeletedForGood(ui, "task", parent.id, db())];
    },
  ],
  "trash.deleteTaskForGood": [
    // Its block goes with it.
    async () => {
      const { one, block } = await planned();
      await trash(one.id);
      const input = { mark: await markFor(one.id) };
      return [
        [the(one, "task", "delete"), the(block, "time_block", "delete")],
        () => trashService.deleteTaskForGood(ui, one.id, input, db()),
      ];
    },
    // With a subtask that was put into the trash earlier, which stays.
    async () => {
      const { parent, one, two } = await family();
      await trash(one.id);
      await trash(parent.id);
      const input = { mark: await markFor(parent.id) };
      return [
        [the(parent, "task", "delete"), the(two, "task", "delete"), the(one, "task", "move")],
        () => trashService.deleteTaskForGood(ui, parent.id, input, db()),
      ];
    },
  ],
  "trash.deleteProjectForGood": [
    async () => {
      const { home, parent, one, two } = await family();
      await projects.trashProject(ui, home.id, {}, db());
      const input = { mark: await markFor(home.id) };
      const gone = [parent, one, two].map((item) => the(item, "task", "delete"));
      return [
        [the(home, "project", "delete"), ...gone],
        () => trashService.deleteProjectForGood(ui, home.id, input, db()),
      ];
    },
  ],
  "trash.emptyTrash": [
    // The session of a deleted task stays, without it.
    async () => {
      const one = await task();
      const session = await over({ taskId: one.id });
      await trash(one.id);
      const input = { mark: (await listed()).mark };
      return [
        [the(one, "task", "delete"), the(session, "focus_session", "update")],
        () => trashService.emptyTrash(ui, input, db()),
      ];
    },
    // The next occurrence stays and no longer follows the deleted one.
    async () => {
      const first = await task(everyDay);
      await done(first.id);
      const [next] = await query<{ id: string }>(`select id from tasks where previous_id = '${first.id}'`);
      await trash(first.id);
      const input = { mark: (await listed()).mark };
      return [[the(first, "task", "delete"), the(next!, "task", "update")], () => trashService.emptyTrash(ui, input, db())];
    },
    async () => {
      const { home, parent, one, two } = await family();
      await projects.trashProject(ui, home.id, {}, db());
      const alone = await task();
      await trash(alone.id);
      const input = { mark: (await listed()).mark };
      const gone = [parent, one, two, alone].map((item) => the(item, "task", "delete"));
      return [
        [the(home, "project", "delete"), ...gone],
        () => trashService.emptyTrash(ui, input, db()),
      ];
    },
  ],
};

const cases = Object.entries(scenarios).flatMap(([name, list]) =>
  list.map((scenario, index) => [`${name} #${index + 1}`, scenario] as const),
);

/** All items as the audit log stores them, by ID. */
async function state() {
  const items = new Map<string, unknown>();
  for (const [entity, table] of [
    ["task", "tasks"],
    ["project", "projects"],
    ["tag", "tags"],
    ["event", "events"],
    ["time_block", "time_blocks"],
    ["focus_session", "focus_sessions"],
  ] as const) {
    const ids = (await query<{ id: string }>(`select id from ${table}`)).map((row) => row.id);
    for (const item of await loadItems(db(), entity, ids)) {
      items.set(item.id, JSON.parse(JSON.stringify(item)));
    }
  }
  return items;
}

type AuditRow = {
  entity_type: string;
  entity_id: string;
  action: string;
  change_id: string;
  actor: string;
  before: unknown;
  after: unknown;
  created_at: Date;
};

// Reopening reads the history, so the rows of the fixtures stay.
let mark = "0";

async function forget() {
  await database.pool.query("truncate test_writes");
  const [last] = await query<{ seq: string }>(
    "select coalesce(max(seq), 0)::text as seq from audit_log",
  );
  mark = last!.seq;
}

/** The items that were written, those that were audited, and the transactions. */
async function recorded() {
  const writes = await query<{ table_name: string; item_id: string; txid: string }>(
    "select table_name, item_id, txid::text from test_writes",
  );
  const rows = await query<AuditRow>(`select * from audit_log where seq > ${mark} order by seq`);
  const unique = (ids: string[]) => [...new Set(ids)].sort();
  return {
    written: unique(writes.filter((w) => w.table_name !== "audit_log").map((w) => w.item_id)),
    audited: rows.map((row) => row.entity_id).sort(),
    transactions: unique(writes.map((w) => w.txid)),
    rows,
  };
}

describe("audit log", () => {
  it("covers every service function", () => {
    const functions = Object.entries(modules).flatMap(([module, exports]) =>
      Object.entries(exports)
        .filter(([, member]) => typeof member === "function")
        .map(([name]) => `${module}.${name}`),
    );
    // Not actions of their own: they work within the change of their caller.
    const steps = ["tasks.insertTask", "tasks.writeUpdate"];

    expect([...Object.keys(scenarios), ...steps].sort()).toEqual(functions.sort());
  });

  it("knows every service module and table", async () => {
    const files = readdirSync("src/server/services", { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .map((file) => file.replace(/\.ts$/, ""));
    const known = ["change", ...readers, ...parts, ...others, ...Object.keys(modules)];
    expect(files.sort()).toEqual(known.sort());

    const tables = await query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' and tablename <> 'test_writes'",
    );
    expect(tables.map((row) => row.tablename).sort()).toEqual(
      [...auditedTables, ...unauditedTables, "audit_log"].sort(),
    );
    expect(Object.keys(schema)).toContain("auditLog");
  });

  const source = (name: string) => readFileSync(`src/server/services/${name}.ts`, "utf8");

  it("lets no other service reach the audited tables", () => {
    for (const name of others) {
      expect(auditedTablesImported(source(name)), name).toEqual([]);
      expect(source(name), name).not.toMatch(/["']\.\/kinds\b/);
    }
    for (const name of parts) {
      // Without these it has no database and no transaction of its own.
      expect(source(name), name).not.toMatch(/getDb|runChange|changeItem|db\/client/);
    }
    for (const name of readers) {
      expect(source(name)).not.toMatch(/\.(insert|update|delete|execute)\(/);
    }
  });

  it.each([
    ['import { tasks } from "../db/schema";', ["tasks"]],
    ['import {\n  users,\n  tags as other,\n} from "../db/schema";', ["tags"]],
    ['import * as schema from "../db/schema";', auditedImports],
    ['export { auditLog } from "../db/schema";', ["auditLog"]],
    ['import { users } from "../db/schema";', []],
    ['import type { tasks } from "../db/schema";', []],
  ])("finds the audited tables in %j", (code, found) => {
    expect(auditedTablesImported(code)).toEqual(found);
  });

  it.each(cases)("records exactly what %s writes", async (name, scenario) => {
    const [expected, run] = await scenario();
    const changes = expected.length;
    await forget();
    const before = await state();
    const result = (await run()) as { status: string; changeId?: string | null };
    const after = await state();
    const { written, audited, transactions, rows } = await recorded();

    expect(result.status).toBe("ok");
    expect(written).toHaveLength(changes);
    // One row for each written item, and none for anything else.
    expect(audited).toEqual(written);
    // Permanent deletion leaves no content, also not in its own rows.
    const created = (row: AuditRow) => row.before === null && row.action !== "delete";
    const purged = (row: AuditRow) => !after.has(row.entity_id) && row.action === "delete";
    const described = rows.map(
      (row) => `${created(row) ? "new" : row.entity_id} ${row.entity_type} ${row.action}`,
    );
    expect(described.sort()).toEqual([...expected].sort());
    if (changes === 0) {
      expect(result.changeId ?? null).toBeNull();
      expect(after).toEqual(before);
      return;
    }
    expect(transactions).toHaveLength(1);
    for (const row of rows) {
      expect(row.change_id).toBe(result.changeId);
      expect(row.actor).toBe("ui");
      expect(row.created_at).toBeInstanceOf(Date);
      // Removing a tag or a time block keeps its content, unlike deleting for good.
      const removal =
        row.entity_type === "tag" ||
        (row.entity_type === "time_block" && !name.startsWith("trash.")) ||
        row.entity_type === "focus_session";
      const kept = purged(row) && !removal ? undefined : before.get(row.entity_id);
      // The session of a task that is deleted for good loses it also here.
      const cleared = row.entity_type === "focus_session" && name.startsWith("trash.");
      expect(row.before).toEqual(cleared ? { ...(kept as object), taskId: null } : (kept ?? null));
      expect(row.after).toEqual(after.get(row.entity_id) ?? null);
    }
  });

  it("notices a write without an audit row", async () => {
    await forget();
    await database.pool.query(
      "insert into tags (name) values ('written past the services')",
    );

    const { written, audited } = await recorded();
    expect(written).toHaveLength(1);
    expect(audited).not.toEqual(written);
  });

  describe("when the audit row fails", () => {
    beforeAll(async () => {
      await database.pool.query(`
        create function test_fail() returns trigger language plpgsql as $$
        begin
          if current_setting('daymo.fail_audit', true) = 'on' then
            raise exception 'audit failed';
          end if;
          return new;
        end $$;
        create trigger test_fail before insert on audit_log
          for each row execute function test_fail();
      `);
    });
    const failAudit = async (on: boolean) => {
      await database.pool.query(
        `do $$ begin execute format('alter database %I set daymo.fail_audit = %L',
           current_database(), '${on ? "on" : "off"}'); end $$`,
      );
      // The setting applies to new connections.
      const clients = await Promise.all(
        Array.from({ length: database.pool.totalCount }, () => database.pool.connect()),
      );
      for (const client of clients) client.release(true);
    };

    it.each(cases)("rolls %s back", async (_, scenario) => {
      const [expected, run] = await scenario();
      const before = await state();
      await failAudit(true);
      try {
        if (expected.length === 0) return;
        await expect(run()).rejects.toThrow(/^Database query failed \(P0001\)\.$/);
        expect(await state()).toEqual(before);
      } finally {
        await failAudit(false);
      }
    });
  });

  it("names the actor and the token", async () => {
    const tokenId = "0198a000-0000-7000-8000-000000000001";
    value(await tasks.createTask(mcp(tokenId), { title: "From an agent" }, db()));
    value(await tasks.createTask(system, { title: "From the system" }, db()));

    expect(await query("select actor, token_id, action from audit_log order by seq")).toEqual([
      { actor: "mcp", token_id: tokenId, action: "create" },
      { actor: "system", token_id: null, action: "create" },
    ]);
  });
});
