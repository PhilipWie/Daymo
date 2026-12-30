// Every written row must have its audit row. Triggers that only exist here record
// what each service function really writes.
import { readdirSync } from "node:fs";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as schema from "@/server/db/schema";
import * as projects from "@/server/services/projects";
import { loadItems } from "@/server/services/records";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";

import { openServiceDatabase, value } from "./support/services";

// The modules whose functions write through `change.ts` or only read.
const modules = { projects, tags, tasks };
// The other services. None of them touches an audited table.
const others = [
  "actor",
  "auth",
  "change",
  "health",
  "initial-user",
  "login-limit",
  "position",
  "query-error",
  "records",
  "results",
  "user-settings",
];
const auditedTables = ["projects", "tasks", "tags", "task_tags"];
const unauditedTables = ["users", "sessions", "login_failures"];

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
        coalesce(item->>'entity_id', item->>'task_id', item->>'id')::uuid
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
  value(await tasks.createTask("ui", { title: "Task", ...input }, db()));
const project = async (input: object = {}) =>
  value(await projects.createProject("ui", { name: "Project", ...input }, db()));
const tag = async (name: string) => value(await tags.createTag("ui", { name }, db()));
const done = async (id: string) => value(await tasks.completeTask("ui", id, {}, db()));
const trash = async (id: string) => value(await tasks.trashTask("ui", id, {}, db()));

/** A parent with two subtasks in a project, all with a tag. */
async function family() {
  const home = await project();
  const label = await tag("label");
  const parent = await task({ projectId: home.id, tagIds: [label.id] });
  const one = await task({ parentId: parent.id, tagIds: [label.id] });
  const two = await task({ parentId: parent.id });
  return { home, label, parent, one, two };
}

/** Prepares data and returns the call, and how many items it must change. */
type Scenario = () => Promise<[changes: number, run: () => Promise<{ status: string }>]>;

const scenarios: Record<string, Scenario[]> = {
  "tasks.createTask": [
    async () => [1, () => tasks.createTask("ui", { title: "New" }, db())],
    // A tagged subtask of a completed task, which reopens it.
    async () => {
      const parent = await task();
      await done(parent.id);
      const label = await tag("new");
      const input = { title: "New", parentId: parent.id, tagIds: [label.id] };
      return [2, () => tasks.createTask("ui", input, db())];
    },
  ],
  "tasks.updateTask": [
    async () => {
      const one = await task({ dueDate: "2027-03-01", dueTime: "09:00" });
      return [1, () => tasks.updateTask("ui", one.id, { dueDate: null }, db())];
    },
    async () => {
      const one = await task();
      return [0, () => tasks.updateTask("ui", one.id, { title: one.title }, db())];
    },
  ],
  "tasks.completeTask": [
    async () => {
      const { parent } = await family();
      return [3, () => tasks.completeTask("ui", parent.id, {}, db())];
    },
  ],
  "tasks.reopenTask": [
    async () => {
      const { parent, one } = await family();
      await done(parent.id);
      return [2, () => tasks.reopenTask("ui", one.id, {}, db())];
    },
  ],
  "tasks.moveTask": [
    // Into another project, with the subtasks, one of them in the trash.
    async () => {
      const { parent, one } = await family();
      await trash(one.id);
      const other = await project();
      return [3, () => tasks.moveTask("ui", parent.id, { projectId: other.id }, db())];
    },
    // Under a completed task. The trashed subtask becomes a normal task.
    async () => {
      const child = await task();
      const trashed = await task({ parentId: child.id });
      await trash(trashed.id);
      const target = await task();
      await done(target.id);
      return [3, () => tasks.moveTask("ui", child.id, { parentId: target.id }, db())];
    },
  ],
  "tasks.trashTask": [
    async () => {
      const { parent } = await family();
      return [3, () => tasks.trashTask("ui", parent.id, {}, db())];
    },
  ],
  "tasks.restoreTask": [
    async () => {
      const { parent } = await family();
      await trash(parent.id);
      return [3, () => tasks.restoreTask("ui", parent.id, {}, db())];
    },
  ],
  "tasks.getTask": [
    async () => {
      const one = await task();
      return [0, () => tasks.getTask("ui", one.id, db())];
    },
  ],
  "tasks.listTasks": [
    async () => {
      await task();
      return [0, () => tasks.listTasks("ui", { projectId: null }, db())];
    },
  ],
  "projects.createProject": [
    async () => [1, () => projects.createProject("ui", { name: "New" }, db())],
  ],
  "projects.updateProject": [
    async () => {
      const home = await project();
      return [1, () => projects.updateProject("ui", home.id, { name: "Renamed" }, db())];
    },
  ],
  "projects.archiveProject": [
    async () => {
      const home = await project();
      return [1, () => projects.archiveProject("ui", home.id, {}, db())];
    },
  ],
  "projects.unarchiveProject": [
    async () => {
      const home = await project();
      await projects.archiveProject("ui", home.id, {}, db());
      return [1, () => projects.unarchiveProject("ui", home.id, {}, db())];
    },
  ],
  "projects.moveProject": [
    async () => {
      await project();
      const second = await project();
      return [1, () => projects.moveProject("ui", second.id, { after: null }, db())];
    },
  ],
  "projects.trashProject": [
    async () => {
      const { home } = await family();
      return [4, () => projects.trashProject("ui", home.id, {}, db())];
    },
  ],
  "projects.restoreProject": [
    async () => {
      const { home } = await family();
      await projects.trashProject("ui", home.id, {}, db());
      return [4, () => projects.restoreProject("ui", home.id, {}, db())];
    },
  ],
  "projects.listProjects": [async () => [0, () => projects.listProjects("ui", {}, db())]],
  "tags.createTag": [async () => [1, () => tags.createTag("ui", { name: "new" }, db())]],
  "tags.renameTag": [
    async () => {
      const label = await tag("old");
      return [1, () => tags.renameTag("ui", label.id, { name: "new" }, db())];
    },
  ],
  "tags.deleteTag": [
    // Also from a task in the trash.
    async () => {
      const { label, one } = await family();
      await trash(one.id);
      return [3, () => tags.deleteTag("ui", label.id, {}, db())];
    },
  ],
  "tags.assignTags": [
    async () => {
      const { label, parent } = await family();
      const other = await tag("other");
      const input = { tagIds: [other.id] };
      expect(parent.tagIds).toEqual([label.id]);
      return [1, () => tags.assignTags("ui", parent.id, input, db())];
    },
  ],
  "tags.listTags": [async () => [0, () => tags.listTags("ui", db())]],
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
  ] as const) {
    const ids = (await query<{ id: string }>(`select id from ${table}`)).map((row) => row.id);
    for (const item of await loadItems(db(), entity, ids)) {
      items.set(item.id, JSON.parse(JSON.stringify(item)));
    }
  }
  return items;
}

type AuditRow = {
  entity_id: string;
  change_id: string;
  actor: string;
  before: unknown;
  after: unknown;
  created_at: Date;
};

async function forget() {
  await database.pool.query("truncate test_writes");
  await database.pool.query("truncate audit_log");
}

/** The items that were written, those that were audited, and the transactions. */
async function recorded() {
  const writes = await query<{ table_name: string; item_id: string; txid: string }>(
    "select table_name, item_id, txid::text from test_writes",
  );
  const rows = await query<AuditRow>("select * from audit_log order by id");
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

    expect(Object.keys(scenarios).sort()).toEqual(functions.sort());
  });

  it("knows every service module and table", async () => {
    const files = readdirSync("src/server/services").map((file) => file.replace(/\.ts$/, ""));
    expect(files.sort()).toEqual([...others, ...Object.keys(modules)].sort());

    const tables = await query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' and tablename <> 'test_writes'",
    );
    expect(tables.map((row) => row.tablename).sort()).toEqual(
      [...auditedTables, ...unauditedTables, "audit_log"].sort(),
    );
    expect(Object.keys(schema)).toContain("auditLog");
  });

  it.each(cases)("records exactly what %s writes", async (_, scenario) => {
    const [changes, run] = await scenario();
    await forget();
    const before = await state();
    const result = (await run()) as { status: string; changeId?: string | null };
    const after = await state();
    const { written, audited, transactions, rows } = await recorded();

    expect(result.status).toBe("ok");
    expect(written).toHaveLength(changes);
    // One row for each written item, and none for anything else.
    expect(audited).toEqual(written);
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
      expect(row.before).toEqual(before.get(row.entity_id) ?? null);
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
      const [changes, run] = await scenario();
      const before = await state();
      await failAudit(true);
      try {
        if (changes === 0) return;
        await expect(run()).rejects.toThrow(/^Database query failed \(P0001\)\.$/);
        expect(await state()).toEqual(before);
      } finally {
        await failAudit(false);
      }
    });
  });

  it("names the actor and the token", async () => {
    const tokenId = "0198a000-0000-7000-8000-000000000001";
    value(await tasks.createTask({ actor: "mcp", tokenId }, { title: "From an agent" }, db()));
    value(await tasks.createTask("system", { title: "From the system" }, db()));

    expect(await query("select actor, token_id, action from audit_log order by id")).toEqual([
      { actor: "mcp", token_id: tokenId, action: "create" },
      { actor: "system", token_id: null, action: "create" },
    ]);
  });
});
