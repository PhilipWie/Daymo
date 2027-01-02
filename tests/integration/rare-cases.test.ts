// Limits that only matter with a lot of data.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listCalendarTasks, maxCalendarEntries } from "@/server/services/calendar";
import * as tasks from "@/server/services/tasks";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase, value } from "./support/services";
import { ui } from "./support/authors";

let database: ServiceDatabase;
const { db, query, done } = helpers(() => database);

beforeAll(async () => {
  database = await openServiceDatabase();
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
});

const march = { from: "2026-03-01", to: "2026-03-31" };

describe("limits in combination", () => {
  it("refuse a range with too many tasks, done ones too", async () => {
    await query(`insert into tasks (title, due_date, position)
      select 'Demo', '2026-03-02', 1 from generate_series(1, ${maxCalendarEntries})`);
    expect(value(await listCalendarTasks(ui, march, db()))).toHaveLength(maxCalendarEntries);

    await done(tasks.createTask(ui, { title: "One more", dueDate: "2026-03-03" }, db()));
    expect(await listCalendarTasks(ui, march, db())).toMatchObject({
      status: "invalid",
      reason: "too_many_entries",
    });
  });
});
