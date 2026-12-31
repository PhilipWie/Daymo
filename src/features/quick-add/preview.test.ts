import { describe, expect, it } from "vitest";

import type { ProjectView, TagView } from "@/features/tasks/types";
import { parseQuickAdd } from "@/lib/quick-add";
import { maxLength } from "@/lib/task-input";

import de from "../../messages/de.json";
import en from "../../messages/en.json";
import { preview, type Typed } from "./preview";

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
