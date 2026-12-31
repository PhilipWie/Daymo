// The route of the history, against a real database.
import { createTranslator } from "next-intl";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";
import * as projects from "@/server/services/projects";
import * as tags from "@/server/services/tags";
import * as tasks from "@/server/services/tasks";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase } from "./support/services";
import { mcp, ui, userId } from "./support/authors";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown, loggedIn: true }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => (app.loggedIn ? { userId } : null),
  requireSession: async () => ({ userId }),
}));

// The words, as the app would take them from the request. A missing one throws.
vi.mock("next-intl/server", () => ({
  getLocale: async () => "de",
  getTranslations: async (namespace: string) =>
    createTranslator({
      locale: "de",
      messages: de,
      namespace,
      onError: (error: Error) => {
        throw error;
      },
    } as never),
}));
vi.mock("@/server/services/user-settings", () => ({
  getUserTimeZone: async () => "Europe/Berlin",
  readTimeZone: async () => "Europe/Berlin",
}));

let database: ServiceDatabase;
beforeAll(async () => {
  database = await openServiceDatabase();
  app.database = database.db;
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  app.loggedIn = true;
});

const h = helpers(() => database);
const { db, done, task } = h;

describe("/api/history", () => {
  const origin = "http://daymo.test";
  const get = async (query = "") => {
    const { GET } = await import("@/app/api/history/route");
    return GET(new Request(`${origin}/api/history${query}`));
  };
  const post = async (body: unknown, from = origin) => {
    const { POST } = await import("@/app/api/history/route");
    const headers = { Origin: from, Host: "daymo.test", "Content-Type": "application/json" };
    return POST(
      new Request(`${origin}/api/history`, { method: "POST", headers, body: JSON.stringify(body) }),
    );
  };

  const read = async (query = "") => (await get(query)).json();
  const undo = async (changeId: string) =>
    (await post({ type: "undo", changeId, pages: 1 })).json();

  it("says what happened, and undoes with the lists and the history in the answer", async () => {
    const project = await h.project({ name: "Haus" });
    const one = await task({ title: "A", dueDate: "2027-03-01", tagNames: ["t"] });
    const moved = await done(
      tasks.updateTask(ui, one.id, { projectId: project.id, priority: "high" }, db()),
    );

    const page = await read();
    expect(page).toMatchObject({ pages: 1, hasMore: false });
    expect(page.entries[0]).toEqual({
      changeId: moved.changeId,
      text: "„A“ geändert",
      title: "A",
      createdAt: expect.any(String),
      day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      dayLabel: expect.any(String),
      timeLabel: expect.any(String),
      actor: "Du",
      actorKind: "ui",
      items: [
        {
          id: one.id,
          text: "„A“ geändert",
          fields: expect.arrayContaining([
            { label: "Liste", before: "Eingang", after: "Haus" },
            { label: "Priorität", before: "Keine", after: "Hoch" },
          ]),
        },
      ],
      moreItems: 0,
      undoOf: null,
      undoneBy: null,
      undo: { state: "possible" },
    });
    // A new task with its new tag is about the task.
    expect(page.entries[1].text).toBe("„A“ angelegt, mit einem weiteren Eintrag");
    expect(page.entries[1].items[1].fields).toContainEqual({ label: "Tags", after: "t" });

    const { version } = moved.value as { version: number };
    const answer = await post({ type: "undo", changeId: moved.changeId, pages: 1 });
    expect(answer.headers.get("Cache-Control")).toBe("no-store");
    const reply = await answer.json();
    expect(reply.result).toEqual({
      status: "ok",
      changeId: expect.any(String),
      versions: [{ id: one.id, from: version, to: version + 1 }],
    });
    // The list it left and the one it went back to.
    expect(Object.keys(reply.tasks.lists).sort()).toEqual([project.id, "inbox"].sort());
    expect(reply.history.entries[0]).toMatchObject({
      undoOf: { changeId: moved.changeId, label: expect.stringContaining("(Du)") },
    });
    expect(reply.history.entries[1]).toMatchObject({
      undoneBy: reply.result.changeId,
      undo: { state: "done" },
    });
    expect((await undo(moved.changeId)).result).toEqual({ status: "already" });
  });

  it("words a conflict and a refusal", async () => {
    const one = await task({ title: "A" });
    const renamed = await done(tasks.updateTask(ui, one.id, { title: "B" }, db()));
    await done(tasks.updateTask(ui, one.id, { title: "C" }, db()));

    expect((await read()).entries[1].undo).toEqual({ state: "changed" });
    expect((await undo(renamed.changeId)).result).toEqual({
      status: "conflict",
      items: [
        { id: one.id, title: "C", fields: [{ label: "Titel", written: "B", current: "C" }] },
      ],
      moreItems: 0,
    });

    const project = await h.project({ name: "Haus" });
    const moved = await done(tasks.updateTask(ui, one.id, { projectId: project.id }, db()));
    const back = await done(tasks.updateTask(ui, one.id, { projectId: null }, db()));
    await done(projects.trashProject(ui, project.id, {}, db()));
    expect((await undo(back.changeId)).result).toEqual({
      status: "refused",
      reason: expect.stringContaining("Das Projekt liegt im Papierkorb."),
    });
    expect(moved.changeId).toBeTruthy();
  });

  it("names the next occurrence of a repeating task", async () => {
    const one = await task({ title: "A", dueDate: "2027-03-01", recurrenceRule: "FREQ=DAILY" });
    const completed = await done(tasks.completeTask(ui, one.id, {}, db()));

    const [entry] = (await read()).entries;
    expect(entry.text).toBe("„A“ erledigt, mit einem weiteren Eintrag");
    expect(entry.items.map((item: { text: string }) => item.text)).toContain(
      "Nächste Wiederholung von „A“ angelegt",
    );

    await undo(completed.changeId);
    const [undone] = (await read()).entries;
    expect(undone.text).toContain("„A“ wieder geöffnet");
    expect(undone.items.map((item: { text: string }) => item.text)).toContain(
      "Nächste Wiederholung von „A“ zurückgenommen",
    );
  });

  /** The lines of each item of a conflict, and nothing that is not words. */
  async function conflictOf(changeId: string) {
    const { result } = await undo(changeId);
    expect(result.status).toBe("conflict");
    const text = JSON.stringify(
      result.items.map((item: { fields: unknown; note?: string }) => [item.fields, item.note]),
    );
    expect(text).not.toMatch(/Weitere Angabe|\d{4}-\d\d-\d\d|[0-9a-f]{8}-[0-9a-f]{4}/);
    for (const item of result.items) {
      const labels = item.fields.map((field: { label: string }) => field.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
    return result.items as { title: string; fields: object[]; note?: string }[];
  }
  const inTrash = { label: "Papierkorb", written: "im Papierkorb", current: "nicht im Papierkorb" };

  it("words a conflict about the trash, also of a subtask", async () => {
    const one = await task({ title: "A", subtasks: [{ title: "B" }] });
    const trashed = await done(tasks.trashTask(ui, one.id, {}, db()));
    await done(tasks.restoreTask(ui, one.id, {}, db()));

    const items = await conflictOf(trashed.changeId);
    expect(items.map((item) => item.fields)).toEqual([[inTrash], [inTrash]]);
  });

  it("words a conflict about the time of completion", async () => {
    const one = await task({ title: "A" });
    const completed = await done(tasks.completeTask(ui, one.id, {}, db()));
    await done(tasks.reopenTask(ui, one.id, {}, db()));
    await done(tasks.completeTask(ui, one.id, {}, db()));

    const [item] = await conflictOf(completed.changeId);
    expect(item!.fields).toEqual([
      { label: "Erledigt am", written: expect.any(String), current: expect.any(String) },
    ]);
  });

  it("words a conflict about a creation that is in the trash", async () => {
    const made = await done(tasks.createTask(ui, { title: "A" }, db()));
    await done(tasks.trashTask(ui, (made.value as { id: string }).id, {}, db()));

    const [item] = await conflictOf(made.changeId);
    expect(item!.fields).toEqual([
      { label: "Papierkorb", written: "nicht im Papierkorb", current: "im Papierkorb" },
    ]);
  });

  it("words a conflict about the archive", async () => {
    const project = await h.project({ name: "Haus" });
    const archived = await done(projects.archiveProject(ui, project.id, {}, db()));
    await done(projects.unarchiveProject(ui, project.id, {}, db()));

    const [item] = await conflictOf(archived.changeId);
    expect(item!.fields).toEqual([{ label: "Archiviert", written: "Ja", current: "Nein" }]);
  });

  const heads = async () => {
    const { entries } = await read();
    return { text: entries[0].text as string, title: entries[0].title as string };
  };

  it("heads the undo of a creation with the task, not with its new tag", async () => {
    const made = await done(tasks.createTask(ui, { title: "A", tagNames: ["neu"] }, db()));
    const undoing = (await undo(made.changeId)).result;
    expect(await heads()).toEqual({
      text: "„A“ in den Papierkorb gelegt, mit einem weiteren Eintrag",
      title: "A",
    });
    await undo(undoing.changeId);
    expect((await heads()).title).toBe("A");
  });

  it("heads the undo of a tag deletion with the tag", async () => {
    await task({ title: "A", tagNames: ["neu"] });
    const [made] = await h.query<{ id: string }>("select id from tags");
    const deleted = await done(tags.deleteTag(ui, made!.id, {}, db()));
    expect((await heads()).title).toBe("neu");
    await undo(deleted.changeId);
    expect(await heads()).toEqual({
      text: "Tag „neu“ angelegt, mit einem weiteren Eintrag",
      title: "neu",
    });
  });

  it("does not offer an undo that would write nothing", async () => {
    await task({ title: "A" });
    const second = await task({ title: "B" });
    const moved = await done(tasks.moveTask(ui, second.id, { after: null }, db()));
    const project = await h.project({ name: "Haus" });
    await done(tasks.moveTask(ui, second.id, { projectId: project.id }, db()));

    const { entries } = await read();
    const found = entries.find((entry: { changeId: string }) => entry.changeId === moved.changeId);
    expect(found.undo).toEqual({ state: "never", reason: expect.stringContaining("Liste") });
    expect((await undo(moved.changeId)).result).toMatchObject({ status: "ok", changeId: null });
  });

  it("answers with an empty list for a project that is in the trash", async () => {
    const project = await h.project({ name: "Haus" });
    await task({ title: "B", projectId: project.id });
    await done(projects.trashProject(ui, project.id, {}, db()));
    const one = await done(tasks.createTask(ui, { title: "A" }, db()));

    const reply = await (
      await post({ type: "undo", changeId: one.changeId, pages: 1, lists: [project.id, "inbox"] })
    ).json();
    expect(Object.keys(reply.tasks.lists).sort()).toEqual([project.id, "inbox"].sort());
    expect(reply.tasks.lists[project.id]).toEqual({ open: [], completed: [], completedTotal: 0 });
  });

  it("names the agent, and nothing of what was deleted for good", async () => {
    const one = await task({ title: "Geheim" });
    await done(tasks.updateTask(mcp(), one.id, { priority: "low" }, db()));
    expect((await read()).entries[0].actor).toBe("Agent");

    await done(tasks.trashTask(ui, one.id, {}, db()));
    await h.emptyTrash();
    const page = await read();
    expect(JSON.stringify(page)).not.toContain("Geheim");
    expect(page.entries.at(-1)).toMatchObject({
      text: "Aufgabe angelegt, inzwischen endgültig gelöscht",
      undo: { state: "never", reason: expect.stringContaining("Endgültig Gelöschtes") },
    });
  });

  it("gives as many pages of changes as are asked for", async () => {
    for (let n = 1; n <= 31; n++) await task({ title: `${n}` });
    expect(await read()).toMatchObject({ pages: 1, hasMore: true });
    const { readHistorySnapshot } = await import("@/features/history/snapshot");
    const two = await readHistorySnapshot({ userId } as never, 2);
    expect(two.entries).toHaveLength(31);
    expect(two.hasMore).toBe(false);
  });

  it("says when a list of the answer cannot be read, without failing", async () => {
    const made = await done(projects.createProject(ui, { name: "Haus" }, db()));
    const { id } = made.value as { id: string };
    const reply = await (
      await post({ type: "undo", changeId: made.changeId, pages: 1, lists: [id] })
    ).json();
    expect(reply.result.status).toBe("ok");
    expect(reply.tasks.meta.projects).toEqual([]);
  });

  it("refuses other origins, other bodies and requests without a session", async () => {
    const { changeId } = await done(tasks.createTask(ui, { title: "A" }, db()));
    expect((await post({ type: "undo", changeId, pages: 1 }, "http://evil.test")).status).toBe(403);
    expect((await post({ type: "redo", changeId, pages: 1 })).status).toBe(400);
    app.loggedIn = false;
    expect((await get()).status).toBe(401);
    expect((await post({ type: "undo", changeId, pages: 1 })).status).toBe(401);
    expect(await h.auditCount()).toBe(1);
  });
});
