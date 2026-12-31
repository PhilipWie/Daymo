import { expect, it, vi } from "vitest";

import { maxPlannedTasks, plannedTimes } from "@/server/services/time-blocks";

import { addPlanned } from "./snapshot";
import type { TaskView } from "./types";

vi.mock("@/server/services/time-blocks", () => ({ maxPlannedTasks: 2, plannedTimes: vi.fn() }));

const task = (id: string) => ({ id, subtasks: [] }) as unknown as TaskView;

it("asks for each task once, and for only so many at a time", async () => {
  const time = new Date("2026-12-31T09:00:00Z");
  vi.mocked(plannedTimes).mockImplementation(async (_by, input) => ({
    status: "ok",
    value: Object.fromEntries(
      (input as { taskIds: string[] }).taskIds.map((id) => [
        id,
        { blockId: id, startsAt: time, endsAt: time, version: 1, more: 0 },
      ]),
    ),
  }));
  const tasks = ["a", "b", "a", "c"].map(task);
  await addPlanned({ userId: "user" } as never, tasks);

  expect(maxPlannedTasks).toBe(2);
  expect(vi.mocked(plannedTimes).mock.calls.map(([, input]) => input)).toEqual([
    { taskIds: ["a", "b"] },
    { taskIds: ["c"] },
  ]);
  expect(tasks.map((found) => found.planned?.blockId)).toEqual(["a", "b", "a", "c"]);
});
