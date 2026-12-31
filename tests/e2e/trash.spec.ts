// The trash. Every test starts with an empty database, so these run one after the
// other. The times of deletion are fixed.
import { query } from "./support/database";
import { madeUpSession } from "./support/login";
import { expect, test, type Locator, type Page } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

async function clear() {
  await query("truncate focus_sessions, time_blocks, projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}
test.beforeEach(clear);
test.afterAll(clear);

const literal = (value: string | null | undefined) =>
  value == null ? "null" : `'${value.replaceAll("'", "''")}'`;

/** A minute of an invented day, so that the order is known. */
const minute = (value: number) => `2030-03-04T09:${String(value).padStart(2, "0")}:00Z`;

type Seed = {
  title: string;
  project?: string;
  parent?: string;
  /** The minute in which it was put into the trash. */
  trashed?: number;
  /** The title or name of what took it along. */
  with?: string;
};

async function seedProject(name: string, trashed?: number) {
  await query(
    `insert into projects (name, color, position, deleted_at)
     values (${literal(name)}, '#64748b', 1,
       ${literal(trashed === undefined ? null : minute(trashed))})`,
  );
}

let position = 0;
async function seed(...items: Seed[]) {
  for (const item of items) {
    const cause = literal(item.with);
    await query(
      `insert into tasks (title, position, project_id, parent_id, deleted_at, trashed_with)
       values (${literal(item.title)}, ${++position},
         (select id from projects where name = ${literal(item.project)}),
         (select id from tasks where title = ${literal(item.parent)}),
         ${literal(item.trashed === undefined ? null : minute(item.trashed))},
         coalesce((select id from tasks where title = ${cause}),
           (select id from projects where name = ${cause})))`,
    );
  }
}

/** A project with a task and its subtask, and a task of its own with two subtasks. */
async function household() {
  await seedProject("Haushalt", 30);
  await seed(
    { title: "Putzen", project: "Haushalt", trashed: 30, with: "Haushalt" },
    { title: "Fenster", project: "Haushalt", parent: "Putzen", trashed: 30, with: "Haushalt" },
    { title: "Einkaufen", trashed: 20 },
    { title: "Brot", parent: "Einkaufen", trashed: 20, with: "Einkaufen" },
    { title: "Obst", parent: "Einkaufen", trashed: 20, with: "Einkaufen" },
  );
  await query("insert into tags (name) values ('daheim')");
  await query(
    `insert into task_tags (task_id, tag_id)
     select t.id, g.id from tasks t, tags g where t.title in ('Fenster', 'Brot')`,
  );
}

const count = async (from: string) =>
  (await query(`select count(*)::int as n from ${from}`))[0].n as number;

async function open(page: Page, path = "/trash") {
  await page.goto(path);
  // Without hydration the buttons do nothing yet.
  await page.waitForLoadState("networkidle");
}

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
const list = (page: Page) => page.getByRole("list", { name: "Einträge im Papierkorb" });
const titles = (page: Page) => list(page).getByRole("heading").allTextContents();
const restore = (page: Page, title: string) => button(page, `Wiederherstellen: ${title}`);
const remove = (page: Page, title: string) => button(page, `Endgültig löschen: ${title}`);
const dialog = (page: Page) => page.getByRole("dialog");
const confirm = (page: Page) => button(dialog(page), "Endgültig löschen");
const emptyState = (page: Page) =>
  page.getByRole("heading", { name: "Der Papierkorb ist leer" });
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const announced = (page: Page, text: string | RegExp) =>
  page.getByRole("status").filter({ hasText: text });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

test("tasks and projects are restored with their subtasks, tags and tasks", async ({ page }) => {
  await household();
  await open(page);

  await restore(page, "Haushalt").click();

  await expect(notice(page, "Das Projekt „Haushalt“ ist wiederhergestellt, mit 2 Aufgaben.")).toBeVisible();
  await expect(restore(page, "Einkaufen")).toBeFocused();
  await expect.poll(() => titles(page)).toEqual(["Einkaufen"]);

  await restore(page, "Einkaufen").click();

  await expect(notice(page, "„Einkaufen“ ist wieder im Eingang.")).toBeVisible();
  await expect(announced(page, "ist wieder im Eingang")).toBeAttached();
  await expect(emptyState(page)).toBeVisible();
  await expect(heading(page, "Papierkorb")).toBeFocused();
  expect(await count("tasks where deleted_at is null")).toBe(5);
  expect(await count("projects where deleted_at is null")).toBe(1);
  expect(await count("tasks where parent_id is not null")).toBe(3);
  expect(await count("task_tags")).toBe(2);
  await open(page, "/tasks/inbox");
  await expect(button(page, "Einkaufen")).toBeVisible();
});

test("after deleting for good the text is no longer in the database", async ({ page }) => {
  // Through the UI, so that there is a history.
  await open(page, "/tasks/inbox");
  await button(page, "Neue Aufgabe").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Geheimwort Titel");
  await dialog(page).getByLabel("Notizen", { exact: true }).fill("Geheimwort Notiz");
  await button(dialog(page), "Speichern").click();
  await expect(dialog(page)).toBeHidden();
  await button(page, "Geheimwort Titel").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(dialog(page)).toBeHidden();
  const holding = `audit_log where concat(before, after) like '%Geheimwort%'`;
  expect(await count(holding)).toBeGreaterThan(0);

  await open(page);
  await remove(page, "Geheimwort Titel").click();
  await confirm(page).click();

  await expect(emptyState(page)).toBeVisible();
  await expect(heading(page, "Papierkorb")).toBeFocused();
  expect(await count(holding)).toBe(0);
  expect(await count("tasks")).toBe(0);
  expect(
    await query("select action, actor, before, after from audit_log order by seq desc limit 1"),
  ).toEqual([{ action: "delete", actor: "ui", before: null, after: null }]);
});

test("the route of the trash refuses other sites and missing sessions", async ({
  page,
  browser,
  baseURL,
}) => {
  await seed({ title: "Fremd", trashed: 1 });
  const data = { type: "empty", mark: "0".repeat(64), pages: 1 };
  const foreign = { Origin: "https://other.example.test" };
  // A cookie, or the proxy would answer instead of the route.
  const own = { Origin: baseURL!, Cookie: madeUpSession };

  expect((await page.request.post("/api/trash", { data, headers: foreign })).status()).toBe(403);
  expect((await page.request.post("/api/trash", { data: {}, headers: { Origin: baseURL! } })).status()).toBe(400);
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  expect((await context.request.get("/api/trash", { headers: own })).status()).toBe(401);
  expect((await context.request.post("/api/trash", { data, headers: own })).status()).toBe(401);
  await context.close();
  expect(await count("tasks")).toBe(1);
});
