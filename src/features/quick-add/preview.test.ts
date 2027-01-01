import { describe, expect, it } from "vitest";

import type { ProjectView, TagView } from "@/features/tasks/types";
import { parseQuickAdd } from "@/lib/quick-add";
import { examples, lookalikes } from "@/lib/quick-add/examples";
import { maxLength } from "@/lib/task-input";

import de from "../../messages/de.json";
import en from "../../messages/en.json";
import { preview, previewRows, type Typed } from "./preview";

const project = (id: string, name: string, archived = false): ProjectView => ({
  id,
  name,
  archived,
  color: "#64748b",
  position: 1,
  version: 1,
  openCount: 0,
  taskCount: 0,
});
const tag: TagView = { id: "tag-1", name: "Büro", version: 1, taskCount: 0 };
const context = {
  parse: parseQuickAdd,
  timeZone: "Europe/Berlin",
  projects: [project("p1", "Garten"), project("p2", "Home office"), project("p3", "Alt", true)],
  tags: [tag],
  openProject: null,
};
// Thursday, 31 December 2026, 23:59 in Berlin.
const at = Date.parse("2026-12-31T22:59:00Z");
const typed = (text: string, removed: Typed["removed"] = []) => ({ text, removed, at });
const read = (text: string, openProject: string | null = null) =>
  preview(typed(text), { ...context, openProject });

describe("quick add for today", () => {
  const forToday = (text: string, timeZone = context.timeZone, dueOn = new Date(at)) =>
    preview(typed(text), { ...context, timeZone, dueOn });

  it("is due today without a date, in the zone of the user", () => {
    expect(forToday("Blumen").draft.dueDate).toBe("2026-12-31");
    // Already the next day there.
    expect(forToday("Blumen", "Asia/Tokyo").draft.dueDate).toBe("2027-01-01");
    expect(previewRows(forToday("Blumen"), context)[0]).toEqual({
      kind: "date",
      value: "2026-12-31",
      removals: [],
    });
  });

  it("keeps the date that the text names", () => {
    expect(forToday("Zahnarzt morgen").draft.dueDate).toBe("2027-01-01");
    expect(forToday("Zahnarzt 5.3.").draft.dueDate).toBe("2027-03-05");
  });

  it("is due on the present day, while a named one stays", () => {
    const later = new Date(at + 2 * 60_000);
    expect(forToday("Blumen", context.timeZone, later).draft.dueDate).toBe("2027-01-01");
    expect(forToday("Blumen morgen", context.timeZone, later).draft.dueDate).toBe("2027-01-01");
    expect(forToday("Blumen heute", context.timeZone, later).draft.dueDate).toBe("2026-12-31");
  });

  it("is not for the other fields", () => {
    expect(read("Blumen").draft.dueDate).toBe("");
  });
});

describe("quick add preview", () => {
  it("builds the draft of the task", () => {
    expect(read("Zahnarzt morgen 14 Uhr !hoch #büro #neu").draft).toMatchObject({
      title: "Zahnarzt",
      dueDate: "2027-01-01",
      dueTime: "14:00",
      priority: "high",
      projectId: "",
      tags: ["new:neu", "tag-1"],
    });
    expect(read("x #büro #neu").newTags).toEqual(["neu"]);
  });

  it("fills in the repetition of the dialog", () => {
    expect(read("Müll jeden Montag").draft.repeat).toMatchObject({ mode: "custom", weekdays: [1] });
    expect(read("Vitamine täglich").draft.repeat.mode).toBe("daily");
  });

  it("takes the project of the text, else the open one, else the Inbox", () => {
    expect(read('a @"home OFFICE"', "p1").draft.projectId).toBe("p2");
    expect(read("a", "p1").draft.projectId).toBe("p1");
    expect(read("a", "gone").draft.projectId).toBe("");
    expect(read("a").draft.projectId).toBe("");
  });

  it.each([
    ["a @Keller", "Keller", false],
    ["a @alt", "alt", true],
  ])("leaves the unknown project of %j in the title", (text, name, archived) => {
    const found = read(text, "p1");
    expect(found.unknownProject).toEqual({ name, archived });
    expect(found.draft).toMatchObject({ title: text, projectId: "p1" });
  });

  it("explains a title that cannot be saved", () => {
    expect(read("  ").error).toBe("titleRequired");
    const long = read(`${"a".repeat(maxLength.title)} zu lang`);
    expect(long.error).toBe("titleTooLong");
    // Nothing is cut off for the dialog.
    expect(long.draft.title).toContain("zu lang");
    expect(read("a").error).toBeUndefined();
  });

  it("does not move when the day changes, only when the text does", () => {
    expect(read("x morgen").draft.dueDate).toBe("2027-01-01");
  });

  it("falls back to the default zone for one that is unknown", () => {
    expect(preview(typed("heute"), { ...context, timeZone: "Mars/Olympus" }).draft.dueDate).toBe(
      "2026-12-31",
    );
  });

  const rows = (text: string, known: TagView[] = [tag]) =>
    previewRows(preview(typed(text), { ...context, tags: known }), { ...context, tags: known });
  const street: TagView = { id: "tag-2", name: "Straße", version: 1, taskCount: 0 };

  it.each(["#strasse", "#STRASSE", "#Straße"])("has a row for the tag %s", (written) => {
    expect(rows(`Kehren ${written}`, [street])).toContainEqual(
      expect.objectContaining({ kind: "tag", value: "Straße", isNew: false }),
    );
  });

  it("has one row for a tag that was typed several times, which removes them all", () => {
    const found = rows("A #one #One #straße #strasse").filter((row) => row.kind === "tag");
    expect(found.map((row) => [row.value, row.isNew, row.removals.length])).toEqual([
      ["one", true, 2],
      ["straße", true, 2],
    ]);
    const removed = found.flatMap((row) => row.removals);
    const after = preview(typed("A #one #One #straße #strasse", removed), context);
    expect(after.draft).toMatchObject({ title: "A #one #One #straße #strasse", tags: [] });
  });

  const texts = [...examples.map(([text]) => text), ...lookalikes, "x #büro #BÜRO @Garten !1"];

  it("shows a row for everything in the draft that comes from the text", () => {
    for (const text of texts) {
      // Once with no tag or project known, once with all of them, written in capitals.
      const names = parseQuickAdd({ text, now: new Date(at), timeZone: "Europe/Berlin" });
      const tags = names.tags.map((name, index) => ({
        ...tag,
        id: `t${index}`,
        name: name.toUpperCase(),
      }));
      const projects = names.project ? [project("p9", names.project.toUpperCase())] : [];
      for (const known of [
        { tags: [], projects: [] },
        { tags, projects },
      ]) {
        const found = preview(typed(text), { ...context, ...known });
        const shown = previewRows(found, known);
        const of = (kind: string) => shown.filter((row) => row.kind === kind);
        const { draft } = found;

        expect(of("date").map((row) => row.value), text).toEqual(
          draft.dueDate ? [draft.dueDate] : [],
        );
        expect(of("time").map((row) => row.value), text).toEqual(
          draft.dueTime ? [draft.dueTime] : [],
        );
        expect(of("repeat").length, text).toBe(draft.repeat.mode === "never" ? 0 : 1);
        expect(of("priority").map((row) => row.value), text).toEqual(
          draft.priority === "none" ? [] : [draft.priority],
        );
        const own = known.projects.find((other) => other.id === draft.projectId);
        expect(of("project").map((row) => row.value), text).toEqual([own?.name ?? ""]);
        const inDraft = draft.tags.map(
          (key) => known.tags.find((other) => other.id === key)?.name ?? key.replace("new:", ""),
        );
        expect(of("tag").map((row) => row.value).sort(), text).toEqual(inDraft.sort());
      }
    }
  });

  it.each([de, en])("says in the hint what @ and # are for", (messages) => {
    expect(messages.QuickAdd.hint).toMatch(/@.*#/);
  });

  it.each([de, en])("understands every example of the hint", (messages) => {
    const examples = messages.QuickAdd.examples.split(" · ");
    expect(examples.length).toBeGreaterThan(0);
    for (const example of examples) {
      const { result, unknownProject } = read(example);
      expect(result.parts.length, example).toBeGreaterThan(1);
      expect(result.title, example).not.toBe(example);
      expect(unknownProject, example).toBeUndefined();
    }
  });
});
