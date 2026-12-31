// Quick add. The clock of the browser is fixed, so that the day of the run does
// not matter. Every test starts with empty lists, see `playwright.config.ts`.
import { query } from "./support/database";
import { button, open } from "./support/task-views";
import { expect, test, type Page } from "./support/test";

// Friday, 10 May 2030, 13:00 in Berlin.
const now = new Date("2030-05-10T11:00:00Z");

async function reset() {
  await query("truncate focus_sessions, time_blocks, projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}
test.beforeEach(async ({ page }) => {
  await reset();
  await page.clock.setFixedTime(now);
});
test.afterAll(reset);

const tasks = () =>
  query(
    `select t.title, t.priority, t.due_date::text as date, t.due_time::text as time,
       t.recurrence_rule as rule, p.name as project,
       (select string_agg(tags.name, ',' order by tags.name) from task_tags
          join tags on tags.id = task_tags.tag_id where task_id = t.id) as tags
     from tasks t left join projects p on p.id = t.project_id order by t.created_at, t.title`,
  );
const addProject = async (name: string) => {
  const [row] = await query(
    `insert into projects (name, color, position) values ('${name}', '#64748b', 1) returning id`,
  );
  return row!.id as string;
};

const trigger = (page: Page, name = "Schnell erfassen") => button(page, name);
const quickAdd = (page: Page, name = "Schnell erfassen") => page.getByRole("dialog", { name });
const input = (page: Page) => page.getByRole("textbox", { name: "Neue Aufgabe in einem Satz" });

/** The recognised parts as they are shown, by their labels. */
const shown = (page: Page) =>
  page.locator("dialog[open] dl > div").evaluateAll((rows) =>
    Object.fromEntries(
      rows.map((row) => [
        row.querySelector("dt")!.textContent,
        row.querySelector("dd")!.textContent,
      ]),
    ),
  );

async function start(page: Page, path = "/tasks/inbox") {
  await open(page, path);
  await trigger(page).click();
  await expect(input(page)).toBeFocused();
}

async function type(page: Page, text: string) {
  await input(page).fill(text);
  await expect(page.getByRole("region", { name: "So wird gespeichert" })).toBeVisible();
}

async function enter(page: Page) {
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
}

test(
  "a sentence becomes a task, shown before it is saved",
  { tag: "@phone" },
  async ({ page }) => {
    await start(page);
    await type(page, "Zahnarzt morgen 14 Uhr");

    expect(await shown(page)).toEqual({
      Titel: "Zahnarzt",
      "Fällig am": "Sa., 11. Mai 2030",
      Uhrzeit: "14:00",
      Projekt: "Eingang",
    });
    expect(await tasks()).toEqual([]);
    await expect(page.getByRole("status").filter({ hasText: "Erkannt:" })).toHaveText(
      "Erkannt: Fällig am Sa., 11. Mai 2030, Uhrzeit 14:00, Projekt Eingang",
    );
    await enter(page);

    await expect(input(page)).toBeFocused();
    await expect(quickAdd(page)).toContainText("„Zahnarzt“ angelegt.");
    expect(await tasks()).toMatchObject([
      { title: "Zahnarzt", date: "2030-05-11", time: "14:00:00", project: null },
    ]);
    // Ready for the next one.
    await type(page, "Milch");
    await enter(page);
    await expect.poll(async () => (await tasks()).length).toBe(2);

    await quickAdd(page).getByRole("link", { name: "Liste ansehen" }).click();
    await expect(quickAdd(page)).toBeHidden();
    await expect(page.getByRole("main")).toContainText("Zahnarzt");
  },
);

test("repetition, priority, project and tags are saved", async ({ page }) => {
  await addProject("Haus");
  await start(page);
  await type(page, "Gießen jeden Montag !hoch @Haus #balkon");
  await enter(page);
  await expect.poll(async () => (await tasks()).length).toBe(1);
  expect(await tasks()).toMatchObject([
    {
      title: "Gießen",
      priority: "high",
      date: "2030-05-13",
      rule: "FREQ=WEEKLY;BYDAY=MO",
      project: "Haus",
      tags: "balkon",
    },
  ]);
});
