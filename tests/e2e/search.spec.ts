// The search of tasks. Every test starts with empty lists, so these run one after
// the other, see `playwright.config.ts`. Dates are far in the past or the future,
// so that the day of the run does not matter.
import { query } from "./support/database";
import { madeUpSession } from "./support/login";
import { button, open } from "./support/task-views";
import { expect, test, type Page } from "./support/test";

const reset = async () => {
  // Again, if a request of the page of the test before is still reading.
  await expect(() => query("truncate focus_sessions, time_blocks, projects, tasks, tags, task_tags, audit_log")).toPass();
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
};
test.beforeEach(reset);
test.afterAll(reset);

const literal = (value: string | null | undefined) =>
  value == null ? "null" : `'${value.replaceAll("'", "''")}'`;

let position = 0;
async function insert(table: "projects" | "tags", name: string): Promise<string> {
  const [row] = await query(
    table === "tags"
      ? `insert into tags (name) values (${literal(name)}) returning id`
      : `insert into projects (name, color, position)
         values (${literal(name)}, '#3566b0', ${++position}) returning id`,
  );
  return row.id;
}

type Seed = {
  notes?: string;
  project?: string;
  parent?: string;
  completed?: boolean;
  trashed?: boolean;
  priority?: string;
  due?: string;
  tags?: string[];
};

async function seed(title: string, values: Seed = {}): Promise<string> {
  const { notes = "", project, parent, completed, trashed, priority = "none", due } = values;
  const [row] = await query(
    `insert into tasks (title, notes, project_id, parent_id, status, completed_at, deleted_at,
       priority, due_date, position)
     values (${literal(title)}, ${literal(notes)}, ${literal(project)}, ${literal(parent)},
       '${completed ? "completed" : "open"}', ${completed ? "now()" : "null"},
       ${trashed ? "now()" : "null"}, '${priority}', ${literal(due)}, ${++position})
     returning id`,
  );
  for (const tag of values.tags ?? []) {
    await query(`insert into task_tags (task_id, tag_id) values ('${row.id}', '${tag}')`);
  }
  return row.id as string;
}

/** A garden with tasks that differ in every filter. */
async function garden() {
  const project = await insert("projects", "Garten");
  const tag = await insert("tags", "Draußen");
  const bed = await seed("Beet umgraben", {
    project,
    priority: "high",
    due: "2020-03-01",
    tags: [tag],
    notes: "Die Kräuter zurückschneiden",
  });
  await seed("Saat bestellen", { parent: bed, project, due: "2099-05-01", priority: "low" });
  await seed("Ölwechsel", { due: "2099-01-01" });
  await seed("Äpfel pflücken", { completed: true, tags: [tag] });
  await seed("Weggeworfen", { trashed: true });
  return { project, tag, bed };
}

const main = (page: Page) => page.getByRole("main");
const field = (page: Page) => page.getByRole("searchbox", { name: "In Titel und Notizen suchen" });
const results = (page: Page) => page.getByRole("list", { name: "Ergebnisse" });
const titles = (page: Page) => results(page).locator("[data-title]").allTextContents();
const select = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true });
/** Like a person: on the label, which is the target. */
const choose = (page: Page, name: string) =>
  page.getByRole("group").locator("label").getByText(name, { exact: true }).click();
const chips = (page: Page) => page.getByRole("list", { name: "Aktive Filter" });
const moreFilters = (page: Page) => page.getByRole("button", { name: /^Weitere Filter/ });
const count = (page: Page, text: string) =>
  main(page).locator("p:not([role])").getByText(text, { exact: true });
const address = (page: Page) => new URL(page.url()).search;
// Only the visible ones: React reveals what the server rendered after a moment.
const dateField = (page: Page, label: "Von" | "Bis") =>
  page.getByLabel(label, { exact: true }).filter({ visible: true });
const from = (page: Page) => dateField(page, "Von");
const to = (page: Page) => dateField(page, "Bis");

test(
  "search finds parts of words in titles and notes, whatever the case",
  { tag: "@phone" },
  async ({ page }) => {
    await garden();
    await open(page, "/tasks/search");
    await expect.poll(() => titles(page)).toHaveLength(3);
    await expect(count(page, "3 Treffer")).toBeVisible();

    for (const [text, found] of [
      ["ÖLWECH", ["Ölwechsel"]],
      ["kräuter ZURÜCK", ["Beet umgraben"]],
      ["aat best", ["Saat bestellen"]],
    ] as const) {
      await field(page).fill(text);
      await expect.poll(() => titles(page)).toEqual(found);
      await expect(count(page, "1 Treffer")).toBeVisible();
    }
    await expect(page.getByRole("status").filter({ hasText: "1 Treffer" })).toBeAttached();
    // Not while typing.
    await field(page).pressSequentially(" xy", { delay: 200 });
    await expect(page.getByRole("status").filter({ hasText: /Treffer|Suche läuft/ })).toHaveCount(0);
    await expect(field(page)).toBeFocused();
  },
);

test("all filters combine, survive a reload, and can be taken away", async ({ page }) => {
  const { project, tag } = await garden();
  await open(page, "/tasks/search");
  await select(page, "Status").selectOption("Alle");
  await select(page, "Fälligkeit").selectOption("Überfällig");
  await select(page, "Sortieren nach").selectOption("Titel");
  await select(page, "Reihenfolge").selectOption("Z bis A");
  await moreFilters(page).click();
  await choose(page, "Hoch");
  await choose(page, "Garten");
  await choose(page, "Draußen");
  await from(page).fill("2020-01-01");
  await to(page).fill("2020-12-31");
  await field(page).fill("beet");

  const expected =
    `?q=beet&project=${project}&tag=${tag}&priority=high&status=all&due=overdue` +
    "&from=2020-01-01&to=2020-12-31&sort=title&order=desc";
  await expect.poll(() => address(page)).toBe(expected);
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben"]);

  await page.reload();
  await expect(field(page)).toHaveValue("beet");
  await expect(select(page, "Status")).toHaveValue("all");
  await expect(select(page, "Fälligkeit")).toHaveValue("overdue");
  await expect(select(page, "Sortieren nach")).toHaveValue("title");
  await expect(select(page, "Reihenfolge")).toHaveValue("desc");
  await expect(moreFilters(page)).toHaveAccessibleName("Weitere Filter (5)");
  await moreFilters(page).click();
  await expect(page.getByRole("checkbox", { name: "Hoch" })).toBeChecked();
  await expect(to(page)).toHaveValue("2020-12-31");
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben"]);
  await expect(chips(page).getByRole("button")).toHaveCount(7);

  // One chip after the other, the focus stays among them.
  await chips(page).getByRole("button", { name: /Überfällig/ }).click();
  await expect(chips(page).getByRole("button")).toHaveCount(6);
  await expect(chips(page).locator("button:focus")).toHaveCount(1);
  await expect(select(page, "Fälligkeit")).toHaveValue("");

  await button(page, "Zurücksetzen").click();
  await expect.poll(() => address(page)).toBe("");
  await expect(field(page)).toHaveValue("");
  await expect(field(page)).toBeFocused();
  await expect(chips(page)).toBeHidden();
  await expect.poll(() => titles(page)).toHaveLength(3);
  await page.goBack();
  await expect(field(page)).toHaveValue("beet");
});

test("the route of the search refuses other sites and missing sessions", async ({
  page,
  request,
  browser,
  baseURL,
}) => {
  const data = { type: "search", query: "", shown: [] };
  const foreign = await request.post("/api/tasks/search", {
    data,
    headers: { origin: "https://other.example.test" },
  });
  expect(foreign.status()).toBe(403);
  const nobody = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const refused = await nobody.request.post(`${baseURL}/api/tasks/search`, {
    data,
    // Past the proxy, so that the route itself refuses.
    headers: { origin: baseURL!, cookie: madeUpSession },
  });
  expect(refused.status()).toBe(401);
  await nobody.close();
  await open(page, "/tasks/search");
});
