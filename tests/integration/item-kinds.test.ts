// A kind of item is known to the history, undo and the trash through its
// description alone. This adds an invented one, a note, with a table of its own.
import { eq, isNotNull, sql } from "drizzle-orm";
import { integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runChange, type Change } from "@/server/services/change";
import { listHistory } from "@/server/services/history";
import { kinds, type ItemKind, type KindDescription } from "@/server/services/kinds";
import { isAnyOf, type Reader } from "@/server/services/records";
import { ok } from "@/server/services/results";
import * as trash from "@/server/services/trash";
import { undoChange } from "@/server/services/undo";

import { openServiceDatabase, value } from "./support/services";
import { ui } from "./support/authors";

const moment = () => timestamp({ withTimezone: true });
const notes = pgTable("notes", {
  id: uuid().primaryKey().defaultRandom(),
  title: text().notNull(),
  body: text(),
  deletedAt: moment(),
  version: integer().notNull().default(1),
  createdAt: moment().notNull(),
  updatedAt: moment().notNull(),
});

const plainNote = {
  table: notes,
  load: (read: Reader, ids: string[]) => read.select().from(notes).where(isAnyOf(notes.id, ids)),
  titleField: "title",
} satisfies KindDescription;

const trashableNote: KindDescription = {
  ...plainNote,
  trash: {
    async read(read) {
      const rows = await read.select().from(notes).where(isNotNull(notes.deletedAt));
      return rows.map((row) => ({ ...row, trashedWith: null, previousId: null }));
    },
  },
};

const registry = kinds as unknown as Record<string, KindDescription>;
// The types know the real kinds only.
const note = "note" as ItemKind;

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
beforeAll(async () => {
  database = await openServiceDatabase();
  // Only in this throwaway database. A real kind needs a migration.
  await database.pool.query(`
    alter table audit_log drop constraint audit_log_entity_type_check;
    create table notes (
      id uuid primary key default gen_random_uuid(),
      title text not null,
      body text,
      deleted_at timestamptz,
      version integer not null default 1,
      created_at timestamptz not null,
      updated_at timestamptz not null
    );
    create trigger notes_set_updated_at before update on notes
      for each row execute function set_updated_at('versioned');
  `);
});
afterAll(async () => {
  delete registry.note;
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await database.pool.query("truncate notes");
});

async function write(run: (change: Change) => Promise<unknown>) {
  const result = await runChange(ui, database.db, async (change) => ok(await run(change)));
  if (result.status !== "ok" || !result.changeId) throw new Error("Nothing was written");
  return { id: result.value as string, changeId: result.changeId };
}
const create = () =>
  write((change) => change.insert(note, { title: "Demo note", body: "First draft" } as never));
const edit = (id: string) =>
  write((change) => change.update("update", note, [id], { body: "Second draft" } as never));

const stored = async (id: string) =>
  (await database.db.select().from(notes).where(eq(notes.id, id)))[0];
const newest = async () => value(await listHistory(ui, {}, database.db)).entries[0]!;
const undo = async (changeId: string) => {
  const result = await undoChange(ui, changeId, database.db);
  expect(result.status).toBe("ok");
  return (result as { changeId: string }).changeId;
};

describe("a kind with a trash and no rules of its own", () => {
  beforeAll(() => {
    registry.note = trashableNote;
  });

  it("shows its changes in the history and undoes them", async () => {
    const { id, changeId: created } = await create();
    const { changeId: edited } = await edit(id);

    expect((await newest()).items).toMatchObject([
      {
        kind: "note",
        id,
        title: "Demo note",
        fields: [{ field: "body", before: "First draft", after: "Second draft" }],
      },
    ]);
    await undo(edited);
    expect(await stored(id)).toMatchObject({ body: "First draft", deletedAt: null });

    // Taking back the creation moves it into the trash.
    const conflict = await undoChange(ui, edited, database.db);
    expect(conflict).toMatchObject({ status: "refused", reason: "already_undone" });
    await undo(created);
    expect((await stored(id))!.deletedAt).not.toBeNull();
  });

  it("lists it in the trash and deletes it for good", async () => {
    const { id } = await create();
    const { changeId: trashed } = await write((change) =>
      change.update("trash", note, [id], { deletedAt: sql`now()` } as never),
    );

    const listed = value(await trash.listTrash(ui, {}, database.db));
    expect(listed.entries).toMatchObject([{ kind: "note", id, title: "Demo note" }]);
    const restored = await undo(trashed);
    expect((await stored(id))!.deletedAt).toBeNull();
    await undo(restored);

    const { mark } = value(await trash.listTrash(ui, {}, database.db));
    expect((await trash.emptyTrash(ui, { mark }, database.db)).status).toBe("ok");
    expect(await stored(id)).toBeUndefined();
    const { entries } = value(await listHistory(ui, {}, database.db));
    expect(entries.flatMap((entry) => entry.items)).toSatisfy((items: { purged: boolean }[]) =>
      items.every((item) => item.purged),
    );
    expect(entries.at(-1)!.undo).toEqual({ possible: false, reason: "deleted_for_good" });
  });
});

describe("a kind without a trash", () => {
  beforeAll(() => {
    registry.note = plainNote;
  });

  it("is deleted when its creation is undone, and comes back", async () => {
    const { id, changeId } = await create();

    const undone = await undo(changeId);
    expect(await stored(id)).toBeUndefined();

    await undo(undone);
    expect(await stored(id)).toMatchObject({ title: "Demo note", body: "First draft", version: 2 });
  });
});
