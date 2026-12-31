// The search must answer in under 200 ms with 10,000 tasks on the development
// machine. It reads every task, so this mainly guards against reading the notes
// more than once or folding them in each search. The limit allows for a slow and
// busy CI runner.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { searchTasks } from "@/server/services/task-search";

import { openServiceDatabase, value } from "./support/services";
import { ui } from "./support/authors";

const count = 10_000;
const limit = 1_500;

let database: Awaited<ReturnType<typeof openServiceDatabase>>;
let ids: { projects: string[]; tags: string[] };

beforeAll(async () => {
  database = await openServiceDatabase();
  const query = async (text: string) =>
    (await database.pool.query<{ id: string }>(text)).rows.map((row) => row.id);

  const projects = await query(
    `insert into projects (name, color, position)
     select 'Project ' || n, '#64748b', n from generate_series(1, 30) as n returning id`,
  );
  const tags = await query(
    "insert into tags (name) select 'tag ' || n from generate_series(1, 40) as n returning id",
  );
  // Notes of 0 to about 5,000 characters, 8 MB in all. A tenth is in the trash.
  await database.pool.query(
    `insert into tasks (title, notes, position, project_id, priority, due_date, due_time, deleted_at)
     select 'Rechnung ' || n,
       repeat('Überweisung für die Straße und den Garten. ',
         case when n % 50 = 0 then 120 when n % 2 = 0 then 30 else 0 end)
         || case when n % 1000 = 0 then 'Xylophon' else '' end,
       n, ($1::uuid[])[1 + n % 31], (array['none', 'low', 'medium', 'high'])[1 + n % 4]::task_priority,
       case when n % 10 < 7 then date '2027-01-15' + (n % 400 - 200) end,
       case when n % 10 < 2 then time '09:00' end,
       case when n % 10 = 3 then now() end
     from generate_series(1, ${count}) as n`,
    [projects],
  );
  await database.pool.query(
    `insert into task_tags (task_id, tag_id)
     select id, ($1::uuid[])[1 + position::int % 40] from tasks
     union all
     select id, ($1::uuid[])[1] from tasks where position::int % 40 <> 0`,
    [tags],
  );
  await database.pool.query("analyze");
  ids = { projects, tags };
}, 120_000);
afterAll(async () => {
  await database?.close();
});

describe(`a search in ${count} tasks`, () => {
  it.each<[string, () => object, number]>([
    ["all open tasks", () => ({}), 9_000],
    ["a rare word", () => ({ text: "xylophon" }), 10],
    ["a short word that is nowhere", () => ({ text: "qq" }), 0],
    [
      "ten words",
      () => ({ text: "für die straße und den garten über weisung rech nung" }),
      5_000,
    ],
    [
      "ten words and all filters, on a late page",
      () => ({
        text: "für die straße und den garten über weisung rech nung",
        projects: ["inbox", ...ids.projects],
        tags: ids.tags.slice(0, 1),
        priorities: ["none", "low", "medium", "high"],
        status: "all",
        dueFrom: "2000-01-01",
        dueTo: "2100-01-01",
        sort: "title",
        offset: 2_000,
        limit: 100,
      }),
      4_000,
    ],
    ["overdue tasks by priority", () => ({ due: "overdue", sort: "priority" }), 3_025],
  ])("finds %s quickly", async (_, input, total) => {
    const start = performance.now();
    const page = value(await searchTasks(ui, input(), database.db, new Date("2027-01-15T11:00Z")));
    expect(performance.now() - start).toBeLessThan(limit);
    expect(page.total).toBe(total);
  });
});
