// Projects and subtasks. Every test starts with empty lists, so these run one
// after the other.
import { query } from "./support/database";
import { button, open } from "./support/task-views";
import { expect, test, type Locator, type Page } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

const reset = async () => {
  await query("truncate projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
};
test.beforeEach(reset);
test.afterAll(reset);

const literal = (value: string | null) =>
  value === null ? "null" : `'${value.replaceAll("'", "''")}'`;

let position = 0;

type Seed = { project?: string; parent?: string; completed?: boolean; tags?: string[] };

async function seed(title: string, { project, parent, completed, tags }: Seed = {}) {
  const [row] = await query(
    `insert into tasks (title, project_id, parent_id, status, completed_at, position)
     values (${literal(title)}, ${literal(project ?? null)}, ${literal(parent ?? null)},
       '${completed ? "completed" : "open"}', ${completed ? "now()" : "null"}, ${++position})
     returning id`,
  );
  for (const tag of tags ?? []) {
    await query(`insert into task_tags (task_id, tag_id) values ('${row.id}', '${tag}')`);
  }
  return row.id as string;
}
const storedSubtasks = async (parent: string) =>
  (
    await query(
      `select title from tasks where parent_id = '${parent}' and deleted_at is null
       order by position, id`,
    )
  ).map((row) => row.title);

const dialog = (page: Page) => page.getByRole("dialog");
const main = (page: Page) => page.getByRole("main");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const openList = (page: Page) => page.getByRole("list", { name: "Offene Aufgaben" });
const titles = (list: Locator) => list.locator("[data-title]").allTextContents();
const subtaskList = (scope: Page | Locator, title: string) =>
  scope.getByRole("list", { name: `Unteraufgaben von „${title}“` });
const subtaskField = (scope: Page | Locator, title: string) =>
  scope.getByRole("textbox", { name: `Neue Unteraufgabe von „${title}“` });
const checkbox = (page: Page, title: string) =>
  page.getByRole("checkbox", { name: `Erledigt: ${title}`, exact: true });
const projectSelect = (page: Page) => dialog(page).getByRole("combobox", { name: "Projekt" });
const save = (page: Page) => button(dialog(page), "Speichern");
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const lists = (page: Page) => page.getByRole("navigation", { name: "Listen" });
const listsButton = (page: Page) => page.getByRole("button", { name: /^Listen:/ });

/** On narrow screens the lists are behind a button. */
async function showLists(page: Page) {
  if ((await listsButton(page).isVisible()) && !(await lists(page).isVisible())) {
    await listsButton(page).click();
  }
  return lists(page);
}
const listLink = (page: Page, name: string) =>
  lists(page).getByRole("link", { name: new RegExp(`^${name}( ,|$)`) });

test("a project is created, edited, archived and moved to the trash", async ({ page }) => {
  await open(page);
  await showLists(page);
  await button(lists(page), "Neues Projekt").click();
  await expect(dialog(page).getByLabel("Name")).toBeFocused();
  await save(page).click();
  await expect(dialog(page).getByLabel("Name")).toHaveAccessibleDescription("Gib einen Namen ein.");
  await dialog(page).getByLabel("Name").fill("Garten");
  await dialog(page).getByText("Grün", { exact: true }).click();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeHidden();
  await showLists(page);
  await expect(listLink(page, "Garten")).toBeVisible();
  await expect
    .poll(() => query("select name, color from projects"))
    .toEqual([{ name: "Garten", color: "#3f7d4a" }]);

  await listLink(page, "Garten").click();
  await expect(main(page)).toContainText("Lege die erste Aufgabe dieses Projekts");
  await button(page, "Neue Aufgabe").click();
  await expect(projectSelect(page).locator("option:checked")).toHaveText("Garten");
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Gießen");
  await save(page).click();
  await expect.poll(() => titles(openList(page))).toEqual(["Gießen"]);

  await button(page, "Bearbeiten").click();
  await dialog(page).getByLabel("Name").fill("Balkon");
  await save(page).click();
  await expect(heading(page, "Balkon")).toBeVisible();

  await button(page, "Archivieren").click();
  await expect(main(page)).toContainText("Dieses Projekt ist archiviert.");
  await showLists(page);
  await expect(listLink(page, "Balkon")).toBeVisible();
  await expect(lists(page).getByText("Archiviert (1)")).toBeVisible();
  await expect
    .poll(async () => (await query("select archived_at is not null as a from projects"))[0].a)
    .toBe(true);
  await button(page, "Aus dem Archiv holen").click();
  await expect(main(page)).not.toContainText("Dieses Projekt ist archiviert.");
  await expect(lists(page).getByText("Archiviert")).toHaveCount(0);

  await button(page, "Bearbeiten").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(dialog(page)).toContainText("1 Aufgabe geht mit.");
  await expect(dialog(page)).toContainText("alles lässt sich wiederherstellen");
  await button(dialog(page), "In den Papierkorb").click();

  await expect(main(page).getByRole("link", { name: "Zum Eingang" })).toBeVisible();
  await expect(notice(page, "„Balkon“ liegt jetzt im Papierkorb.")).toBeVisible();
  await expect
    .poll(() =>
      query(`select p.deleted_at is not null as project, t.trashed_with = p.id as together
             from projects p, tasks t`),
    )
    .toEqual([{ project: true, together: true }]);
});

test("subtasks are added one after the other, with their progress", async ({ page }) => {
  const parent = await seed("Umzug");
  await seed("Planen", { parent });
  await open(page);

  const field = subtaskField(page, "Umzug");
  for (const title of ["Packen", "Fahren", "Auspacken"]) {
    await field.fill(title);
    await field.press("Enter");
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
  }
  await expect
    .poll(() => titles(subtaskList(page, "Umzug")))
    .toEqual(["Planen", "Packen", "Fahren", "Auspacken"]);
  await expect
    .poll(() => storedSubtasks(parent))
    .toEqual(["Planen", "Packen", "Fahren", "Auspacken"]);

  await checkbox(page, "Packen").click();
  const toggle = main(page).getByRole("button", { name: "1 von 4 erledigt" });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(subtaskList(page, "Umzug")).toHaveCount(0);
  await toggle.click();
  await expect(subtaskList(page, "Umzug")).toBeVisible();
});
