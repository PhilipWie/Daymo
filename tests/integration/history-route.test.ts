// The route of the history, against a real database.
import { createTranslator } from "next-intl";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import de from "@/messages/de.json";
import * as projects from "@/server/services/projects";
import * as tasks from "@/server/services/tasks";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase } from "./support/services";

// The route takes the database and the session of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown, loggedIn: true }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));
vi.mock("@/server/auth/session", () => ({
  getSession: async () => (app.loggedIn ? {} : null),
  requireSession: async () => ({}),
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
    const headers = { Origin: from, Host: "daymo.test" };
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
      tasks.updateTask("ui", one.id, { projectId: project.id, priority: "high" }, db()),
    );

    const page = await read();
    expect(page).toMatchObject({ pages: 1, hasMore: false });
    expect(page.entries[0]).toEqual({
      changeId: moved.changeId,
      text: "„A“ geändert",
      title: "A",
      createdAt: expect.any(String),
      timeLabel: expect.any(String),
      actor: "Du",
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
    const renamed = await done(tasks.updateTask("ui", one.id, { title: "B" }, db()));
    await done(tasks.updateTask("ui", one.id, { title: "C" }, db()));

    expect((await read()).entries[1].undo).toEqual({ state: "changed" });
    expect((await undo(renamed.changeId)).result).toEqual({
      status: "conflict",
      items: [
        { id: one.id, title: "C", fields: [{ label: "Titel", written: "B", current: "C" }] },
      ],
      moreItems: 0,
    });

    const project = await h.project({ name: "Haus" });
    const moved = await done(tasks.updateTask("ui", one.id, { projectId: project.id }, db()));
    const back = await done(tasks.updateTask("ui", one.id, { projectId: null }, db()));
    await done(projects.trashProject("ui", project.id, {}, db()));
    expect((await undo(back.changeId)).result).toEqual({
      status: "refused",
      reason: expect.stringContaining("Das Projekt liegt im Papierkorb."),
    });
    expect(moved.changeId).toBeTruthy();
  });

  it("names the next occurrence of a repeating task", async () => {
    const one = await task({ title: "A", dueDate: "2027-03-01", recurrenceRule: "FREQ=DAILY" });
    const completed = await done(tasks.completeTask("ui", one.id, {}, db()));

    const [entry] = (await read()).entries;
    expect(entry.text).toBe("„A“ erledigt, mit einem weiteren Eintrag");
    expect(entry.items.map((item: { text: string }) => item.text)).toContain(
      "Nächster Termin von „A“ angelegt",
    );

    await undo(completed.changeId);
    const [undone] = (await read()).entries;
    expect(undone.text).toContain("„A“ wieder geöffnet");
    expect(undone.items.map((item: { text: string }) => item.text)).toContain(
      "Nächster Termin von „A“ zurückgenommen",
    );
  });

  it("says when a list of the answer cannot be read, without failing", async () => {
    const made = await done(projects.createProject("ui", { name: "Haus" }, db()));
    const { id } = made.value as { id: string };
    const reply = await (
      await post({ type: "undo", changeId: made.changeId, pages: 1, lists: [id] })
    ).json();
    expect(reply.result.status).toBe("ok");
    expect(reply.tasks.meta.projects).toEqual([]);
  });

  it("refuses other origins, other bodies and requests without a session", async () => {
    const { changeId } = await done(tasks.createTask("ui", { title: "A" }, db()));
    expect((await post({ type: "undo", changeId, pages: 1 }, "http://evil.test")).status).toBe(403);
    expect((await post({ type: "redo", changeId, pages: 1 })).status).toBe(400);
    app.loggedIn = false;
    expect((await get()).status).toBe(401);
    expect((await post({ type: "undo", changeId, pages: 1 })).status).toBe(401);
    expect(await h.auditCount()).toBe(1);
  });
});
