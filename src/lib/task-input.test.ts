import { describe, expect, it } from "vitest";

import {
  assignTagsSchema,
  createProjectSchema,
  createTagSchema,
  createTaskSchema,
  maxLength,
  moveTaskSchema,
  updateTaskSchema,
} from "./task-input";

const accepts = (input: object) => createTaskSchema.safeParse({ title: "Demo", ...input }).success;

describe("task input", () => {
  it("trims the title and fills in defaults", () => {
    expect(createTaskSchema.parse({ title: "  Water the plants  " })).toEqual({
      title: "Water the plants",
      notes: "",
      priority: "none",
      dueDate: null,
      dueTime: null,
      lastDate: null,
      recurrenceRule: null,
      estimateMinutes: null,
      parentId: null,
      tagIds: [],
      tagNames: [],
      subtasks: [],
    });
  });

  it.each(["2028-02-29", "2000-02-29", "2027-12-31"])("accepts the date %s", (dueDate) => {
    expect(accepts({ dueDate })).toBe(true);
  });

  it.each(["2027-02-29", "2100-02-29", "2027-04-31", "2027-13-01", "0000-01-01", "27-01-01"])(
    "rejects the date %s",
    (dueDate) => {
      expect(accepts({ dueDate })).toBe(false);
    },
  );

  it("returns times with seconds and rejects impossible ones", () => {
    expect(createTaskSchema.parse({ title: "a", dueTime: "09:05" }).dueTime).toBe("09:05:00");
    for (const dueTime of ["24:00", "9:05", "09:60", "09:05:00"]) {
      expect(accepts({ dueTime })).toBe(false);
    }
  });

  it.each([
    { title: "   " },
    { title: "x".repeat(maxLength.title + 1) },
    { title: "a\0b" },
    { notes: "x".repeat(maxLength.notes + 1) },
    { priority: "urgent" },
    { estimateMinutes: 0 },
    { estimateMinutes: 1.5 },
    { projectId: "inbox" },
    { status: "completed" },
  ])("rejects %j", (input) => {
    expect(accepts(input)).toBe(false);
  });

  it("changes only what an update names", () => {
    expect(updateTaskSchema.parse({ title: " New " })).toEqual({ title: "New" });
    expect(updateTaskSchema.safeParse({ expectedVersion: 0 }).success).toBe(false);
    expect(moveTaskSchema.parse({ after: null })).toEqual({ after: null });
  });

  it("removes duplicate tags", () => {
    const id = "0198a000-0000-7000-8000-000000000001";

    expect(assignTagsSchema.parse({ tagIds: [id, id.toUpperCase()] }).tagIds).toEqual([id]);
  });
});

describe("project and tag input", () => {
  it("normalises tag names", () => {
    // A decomposed U with two spaces inside.
    expect(createTagSchema.parse({ name: " U\u0308ber  uns " }).name).toBe("\u00dcber uns");
    expect(createTagSchema.safeParse({ name: "  " }).success).toBe(false);
    expect(createTagSchema.safeParse({ name: "x".repeat(maxLength.tagName + 1) }).success).toBe(
      false,
    );
  });

  it("accepts only hex colours", () => {
    expect(createProjectSchema.parse({ name: "Home", color: "#AABBCC" }).color).toBe("#aabbcc");
    expect(createProjectSchema.safeParse({ name: "Home", color: "red" }).success).toBe(false);
  });
});
