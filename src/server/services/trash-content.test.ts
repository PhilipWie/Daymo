import { describe, expect, it } from "vitest";

import { markOf, takenAlong } from "./trash-content";

const task = (id: string, trashedWith: string | null = null) => ({ id, trashedWith });
const ids = (items: { id: string }[]) => items.map((item) => item.id);

describe("what is taken along", () => {
  it("follows who took whom into the trash, whatever the parents are", () => {
    const trashed = [
      task("own"),
      task("subtask", "parent"),
      task("parent", "project"),
      // A withdrawn next occurrence and its subtask.
      task("next", "parent"),
      task("next-subtask", "next"),
      task("other", "elsewhere"),
    ];

    expect(ids(takenAlong(trashed, ["project"]))).toEqual([
      "parent",
      "subtask",
      "next",
      "next-subtask",
    ]);
    expect(ids(takenAlong(trashed, ["parent"]))).toEqual(["subtask", "next", "next-subtask"]);
    expect(takenAlong(trashed, ["own"])).toEqual([]);
  });

  it("lists nothing twice, also with several roots or a circle", () => {
    const trashed = [task("a", "b"), task("b", "a"), task("c", "a")];

    expect(ids(takenAlong(trashed, ["a", "b"]))).toEqual(["c"]);
    expect(ids(takenAlong(trashed, ["a"]))).toEqual(["b", "c"]);
  });
});

describe("the mark", () => {
  const items = [
    { id: "a", version: 1 },
    { id: "b", version: 2 },
  ];

  it("does not depend on the order", () => {
    expect(markOf([...items].reverse())).toBe(markOf(items));
    expect(markOf(items)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ["one more", [...items, { id: "c", version: 1 }]],
    ["one less", items.slice(1)],
    ["a newer version", [items[0]!, { id: "b", version: 3 }]],
    ["nothing", []],
  ])("changes with %s", (_, other) => {
    expect(markOf(other)).not.toBe(markOf(items));
  });
});
