// The whole flow of an agent with a real client: find a free slot, create a
// task, plan it, focus on it, complete it and read the day (M-MCP-01, M-MCP-03).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { listHistory } from "@/server/services/history";

import { openMcp } from "./support/mcp";
import { value } from "./support/services";

// The endpoint takes the database of the app.
const app = vi.hoisted(() => ({ database: undefined as unknown }));
vi.mock("@/server/db/client", () => ({ getDb: () => app.database }));

let mcp: Awaited<ReturnType<typeof openMcp>>;

beforeAll(async () => {
  mcp = await openMcp();
  app.database = mcp.db;
  // The flow is about today, so a zone in which it is about 10:00 now: there is
  // free time left today, whenever the test runs. `Etc/GMT-2` is two hours ahead.
  let ahead = 10 - new Date().getUTCHours();
  if (ahead < -12) ahead += 24;
  const zone = `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
  await mcp.pool.query("update users set timezone = $1", [zone]);
});

afterAll(async () => {
  await mcp?.disconnect();
  await mcp?.close();
});

type Item = { id: string; title: string; start: string; end: string; [key: string]: unknown };
type Answer = {
  timeZone: string;
  slots: { start: string; end: string }[];
  task: Item;
  session: Item;
  entries: Item[];
  completedTasks: Item[];
  openTasks: Item[];
  focus: { seconds: number; session: unknown };
  [key: string]: unknown;
};

describe("an agent with a token that may write", () => {
  it("takes a task from a free slot to the day overview", async () => {
    const client = await mcp.connect((await mcp.createToken("read_write", "Hermes")).token);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      return result.structuredContent as Answer;
    };

    const today = (await call("get_day_overview")).date as string;
    const { slots } = await call("find_free_slots", {
      from: today,
      to: today,
      minMinutes: 60,
      workStart: "00:00",
      workEnd: "24:00",
    });
    const [slot] = slots;
    expect(slot, "a free slot today").toBeDefined();

    const { task } = await call("create_task", { title: "Write report", dueDate: today });
    const planned = await call("update_task", {
      id: task.id,
      version: task.version,
      dueTime: slot!.start.slice(11, 16),
      estimateMinutes: 60,
    });
    expect(planned.task).toMatchObject({ id: task.id, estimateMinutes: 60 });

    const { session } = await call("start_focus", { taskId: task.id });
    expect(session).toMatchObject({ taskId: task.id, status: "running" });
    // So that the session has some time that counts.
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const stopped = await call("stop_focus", { sessionId: session.id });
    expect(stopped.session).toMatchObject({ status: "completed" });

    await call("complete_task", { id: task.id });

    const day = await call("get_day_overview");
    expect(day.entries).toMatchObject([
      { id: task.id, start: slot!.start, completed: true },
    ]);
    expect(day.openTasks).toEqual([]);
    expect(day.completedTasks).toMatchObject([{ id: task.id, completed: true }]);
    expect(day.focus.seconds).toBeGreaterThanOrEqual(1);
    expect(day.focus.session).toBeNull();

    // The newest first.
    const { entries } = value(await listHistory(mcp.ui, {}, mcp.db));
    expect(
      entries.map(({ actor, tokenName, items }) => [
        actor,
        tokenName,
        items.map(({ kind, action }) => `${kind} ${action}`).join(),
      ]),
    ).toEqual([
      ["mcp", "Hermes", "task complete"],
      ["mcp", "Hermes", "focus_session complete"],
      ["mcp", "Hermes", "focus_session create"],
      ["mcp", "Hermes", "task update"],
      ["mcp", "Hermes", "task create"],
    ]);
  });
});
