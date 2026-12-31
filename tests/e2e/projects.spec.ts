// Projects, tags, subtasks and their order. Every test starts with empty lists,
// so these run one after the other, see `playwright.config.ts`. Dates are far in
// the past or the future, so that the day of the run does not matter.
import { query } from "./support/database";
import { submitLogin } from "./support/login";
import {
  button,
  changes,
  fits,
  holdChanges,
  loseAnswer,
  measure,
  open,
  toList,
  violations,
  warnsOnClose,
} from "./support/task-views";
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
async function seedProject(name: string, archived = false): Promise<string> {
  const [row] = await query(
    `insert into projects (name, color, position, archived_at)
     values (${literal(name)}, '#3566b0', ${++position}, ${archived ? "now()" : "null"})
     returning id`,
  );
  return row.id;
}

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

async function seedTag(name: string): Promise<string> {
  const [row] = await query(`insert into tags (name) values (${literal(name)}) returning id`);
  return row.id;
}

/** Titles of the top level of the Inbox or a project, in their stored order. */
const stored = async (project: string | null = null) =>
  (
    await query(
      `select title from tasks where parent_id is null and deleted_at is null
         and project_id ${project ? `= '${project}'` : "is null"}
       order by position, id`,
    )
  ).map((row) => row.title);
const storedSubtasks = async (parent: string) =>
  (
    await query(
      `select title from tasks where parent_id = '${parent}' and deleted_at is null
       order by position, id`,
    )
  ).map((row) => row.title);
const storedProjects = async () =>
  (await query("select name from projects where deleted_at is null order by position, id")).map(
    (row) => row.name,
  );
const tagsOf = async (title: string) =>
  (
    await query(
      `select tags.name from tags join task_tags tt on tt.tag_id = tags.id
         join tasks on tasks.id = tt.task_id where tasks.title = ${literal(title)}
       order by tags.name`,
    )
  ).map((row) => row.name);
const statusOf = async (title: string) =>
  (await query(`select status from tasks where title = ${literal(title)}`))[0]?.status;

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
const handle = (scope: Page | Locator, title: string) =>
  button(scope, `„${title}“ verschieben`);
const tagField = (page: Page) => dialog(page).getByRole("combobox", { name: "Tags" });
const projectSelect = (page: Page) => dialog(page).getByRole("combobox", { name: "Projekt" });
const save = (page: Page) => button(dialog(page), "Speichern");
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const announced = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Hauptmenü" }).getByRole("link", { name, exact: true });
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
async function goToList(page: Page, name: string) {
  await showLists(page);
  await listLink(page, name).click();
}

/**
 * How many changes were sent and answered, from now on. A state in the database
 * that was there before a change says nothing about it.
 */
function countChanges(page: Page) {
  const counts = { sent: 0, answered: 0 };
  const isChange = (method: string, url: string) =>
    method === "POST" && url.endsWith("/api/tasks");
  page.on("request", (request) => {
    if (isChange(request.method(), request.url())) counts.sent++;
  });
  page.on("response", (response) => {
    if (isChange(response.request().method(), response.url())) counts.answered++;
  });
  return counts;
}

test("tasks without a project are in the Inbox, others in their project", async ({ page }) => {
  const garden = await seedProject("Garten");
  await seed("Ohne Projekt");
  await seed("Beet", { project: garden });
  await seed("Saat", { project: garden });
  await open(page);

  await expect.poll(() => titles(openList(page))).toEqual(["Ohne Projekt"]);
  await showLists(page);
  await expect(listLink(page, "Eingang")).toHaveAccessibleName("Eingang , 1 offene Aufgabe");
  await expect(listLink(page, "Garten")).toHaveAccessibleName("Garten , 2 offene Aufgaben");
  await listLink(page, "Garten").click();

  await expect(page).toHaveURL(`/tasks/projects/${garden}`);
  await expect(page).toHaveTitle("Garten · Daymo");
  await expect(heading(page, "Garten")).toBeVisible();
  await expect.poll(() => titles(openList(page))).toEqual(["Beet", "Saat"]);
  await expect(nav(page, "Aufgaben")).toHaveAttribute("aria-current", "true");

  await page.reload();
  await expect.poll(() => titles(openList(page))).toEqual(["Beet", "Saat"]);
  await page.goBack();
  await expect(page).toHaveURL("/tasks");
  await expect.poll(() => titles(openList(page))).toEqual(["Ohne Projekt"]);
});

test("an unknown, trashed or malformed project is not found, inside the app", async ({ page }) => {
  const gone = await seedProject("Weg");
  await query(`update projects set deleted_at = now() where id = '${gone}'`);

  for (const id of [gone, "0198a000-0000-7000-8000-000000000000", "nope", "%27"]) {
    await open(page, `/tasks/projects/${id}`);
    await expect(main(page).getByRole("heading", { name: "Projekt nicht gefunden" })).toHaveCount(2);
    await expect(nav(page, "Aufgaben")).toBeVisible();
  }
  await main(page).getByRole("link", { name: "Zum Eingang" }).click();
  await expect(page).toHaveURL("/tasks");
});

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

test("a task moves to another project from its dialog", async ({ page }) => {
  const garden = await seedProject("Garten");
  const parent = await seed("Umziehen");
  await seed("Kartons", { parent });
  await open(page);

  await button(page, "Umziehen").click();
  await projectSelect(page).selectOption({ label: "Garten" });
  await save(page).click();

  await expect(openList(page)).toHaveCount(0);
  await showLists(page);
  await expect(listLink(page, "Garten")).toHaveAccessibleName("Garten , 1 offene Aufgabe");
  await expect.poll(() => stored(garden)).toEqual(["Umziehen"]);
  expect(await query("select distinct project_id from tasks")).toEqual([{ project_id: garden }]);
  await listLink(page, "Garten").click();
  await expect.poll(() => titles(subtaskList(page, "Umziehen"))).toEqual(["Kartons"]);
});

test("tags are chosen and created by keyboard without saving by accident", async ({ page }) => {
  await seedTag("Haushalt");
  await seed("Putzen");
  await open(page);
  const changed = countChanges(page);
  await button(page, "Putzen").click();

  await tagField(page).focus();
  await page.keyboard.type("haus");
  await expect(dialog(page).getByRole("option", { name: "Haushalt" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(dialog(page).getByRole("list", { name: "Gewählte Tags" })).toHaveText("Haushalt");

  // The same name in another case is the existing tag.
  await page.keyboard.type("HAUSHALT");
  await expect(dialog(page).getByRole("listbox").getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Enter");

  await page.keyboard.type("Keller");
  await expect(dialog(page).getByRole("listbox").getByRole("option")).toHaveText(["„Keller“ neu anlegen"]);
  await page.keyboard.press("Escape");
  await expect(dialog(page).getByRole("listbox")).toBeHidden();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  // Nothing was saved, and nothing is on its way.
  expect(changed.sent).toBe(0);

  await save(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect(main(page).getByRole("listitem").filter({ hasText: "Putzen" })).toContainText(
    "Tag: HaushaltTag: Keller",
  );
  await expect.poll(() => tagsOf("Putzen")).toEqual(["Haushalt", "Keller"]);
  expect(await query("select count(*)::int as count from tags")).toEqual([{ count: 2 }]);
});

test("tags are chosen by click or touch, and typed text is saved too", async ({
  page,
  isMobile,
}) => {
  await seedTag("Haushalt");
  await seedTag("Einkauf");
  await seed("Putzen");
  await open(page);
  await button(page, "Putzen").click();
  const choose = (locator: Locator) => (isMobile ? locator.tap() : locator.click());

  await choose(tagField(page));
  await choose(dialog(page).getByRole("option", { name: "Einkauf" }));
  await expect(tagField(page)).toBeFocused();
  await choose(button(dialog(page), "Tag „Einkauf“ entfernen"));
  await tagField(page).fill("einkauf");
  await choose(dialog(page).getByRole("option", { name: "Einkauf" }));
  // Typed and not chosen: saving takes it along.
  await tagField(page).fill("Neu");
  await choose(save(page));

  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => tagsOf("Putzen")).toEqual(["Einkauf", "Neu"]);
});

test("tags are renamed and deleted without losing tasks", async ({ page }) => {
  const home = await seedTag("Haushalt");
  await seedTag("Einkauf");
  await seed("Putzen", { tags: [home] });
  await seed("Wischen", { tags: [home] });
  await open(page);
  await goToList(page, "Tags");
  await expect(page).toHaveURL("/tasks/tags");
  const list = page.getByRole("list", { name: "Tags" });
  await expect(list.getByRole("listitem").filter({ hasText: "Haushalt" })).toContainText(
    "2 Aufgaben",
  );

  await button(page, "Tag „Haushalt“ bearbeiten").click();
  await dialog(page).getByLabel("Name").fill("einkauf");
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Ein Tag mit dem Namen „einkauf“ gibt es schon.",
  );
  await expect(dialog(page).getByLabel("Name")).toHaveValue("einkauf");
  await dialog(page).getByLabel("Name").fill("Zuhause");
  await save(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => tagsOf("Putzen")).toEqual(["Zuhause"]);

  await button(page, "Tag „Zuhause“ bearbeiten").click();
  await button(dialog(page), "Tag löschen").click();
  await expect(dialog(page)).toContainText("2 Aufgaben verlieren nur dieses Tag und bleiben");
  await button(dialog(page), "Tag löschen").click();

  await expect(list.getByRole("listitem")).toHaveText([/Einkauf/]);
  await expect.poll(() => query("select name from tags")).toEqual([{ name: "Einkauf" }]);
  expect(await stored()).toEqual(["Putzen", "Wischen"]);
  await goToList(page, "Eingang");
  await expect(openList(page)).not.toContainText("Zuhause");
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

test("many subtasks start collapsed, and a task without them gets a field from its menu", async ({
  page,
}) => {
  const many = await seed("Viele");
  for (let i = 1; i <= 6; i++) await seed(`Teil ${i}`, { parent: many });
  await seed("Keine");
  await open(page);

  await expect(subtaskList(page, "Viele")).toHaveCount(0);
  await expect(main(page).getByRole("button", { name: "0 von 6 erledigt" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await handle(page, "Keine").click();
  await button(page, "Unteraufgabe hinzufügen").click();
  await expect(subtaskField(page, "Keine")).toBeFocused();
});

test("completing a task completes its subtasks, reopening one reopens it", async ({ page }) => {
  const parent = await seed("Umzug");
  await seed("Packen", { parent });
  await seed("Fahren", { parent });
  await open(page);
  const changed = countChanges(page);
  const held = await holdChanges(page);

  await checkbox(page, "Umzug").click();
  // At once, before the server has answered.
  await page.locator("summary").filter({ hasText: "Erledigt" }).click();
  await expect(checkbox(page, "Packen")).toHaveAttribute("aria-checked", "true");
  await expect(checkbox(page, "Fahren")).toHaveAttribute("aria-checked", "true");

  await checkbox(page, "Packen").click();
  await expect.poll(() => titles(openList(page))).toEqual(["Umzug", "Packen", "Fahren"]);
  await expect(checkbox(page, "Fahren")).toHaveAttribute("aria-checked", "true");

  await held.release();
  // All three are open before the first request arrives.
  await expect.poll(() => statusOf("Fahren")).toBe("completed");
  await expect.poll(() => changed.answered).toBe(2);
  expect(await statusOf("Umzug")).toBe("open");
  expect(await statusOf("Packen")).toBe("open");

  // Editing right after these own changes is no conflict.
  await button(page, "Umzug").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Umzug 2");
  await save(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => stored()).toEqual(["Umzug 2"]);
});

test("subtasks are edited, completed and deleted from the dialog", async ({ page }) => {
  const parent = await seed("Umzug");
  await seed("Packen", { parent });
  await seed("Fahren", { parent });
  await open(page);
  await button(page, "Umzug").click();
  await dialog(page).getByLabel("Notizen").fill("noch nicht gespeichert");

  // A subtask has its own dialog, and the one behind it keeps its input.
  await button(dialog(page), "Packen").click();
  await expect(dialog(page)).toContainText("Unteraufgabe bearbeiten");
  await expect(projectSelect(page)).toHaveCount(0);
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Alles packen");
  await save(page).click();
  await expect(dialog(page).getByLabel("Notizen")).toHaveValue("noch nicht gespeichert");
  await expect(button(dialog(page), "Alles packen")).toBeVisible();

  await dialog(page).getByRole("checkbox", { name: "Erledigt: Alles packen" }).click();
  await handle(dialog(page), "Fahren").click();
  await button(dialog(page), "In den Papierkorb").first().click();
  await expect(button(dialog(page), "Fahren")).toHaveCount(0);
  await subtaskField(dialog(page), "Umzug").fill("Auspacken");
  await subtaskField(dialog(page), "Umzug").press("Enter");
  await expect(dialog(page)).toContainText("1 von 2 erledigt");
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => storedSubtasks(parent)).toEqual(["Alles packen", "Auspacken"]);
  expect(await statusOf("Alles packen")).toBe("completed");
  expect((await query("select notes from tasks where title = 'Umzug'"))[0].notes).toBe(
    "noch nicht gespeichert",
  );
});

test("a new task is saved with its subtasks and tags in one step", async ({ page }) => {
  await open(page);
  await button(page, "Neue Aufgabe").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Fest");
  const field = dialog(page).getByRole("textbox", { name: "Unteraufgaben" });
  await field.fill("Einladen");
  await field.press("Enter");
  await field.fill("Falsch");
  await field.press("Enter");
  await button(dialog(page), "„Falsch“ entfernen").click();
  // Typed and not added: saving takes it along.
  await field.fill("Einkaufen");
  await tagField(page).fill("Feier");
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => titles(subtaskList(page, "Fest"))).toEqual(["Einladen", "Einkaufen"]);
  await expect.poll(() => tagsOf("Fest")).toEqual(["Feier"]);
  expect(await query("select count(*)::int as count from tasks")).toEqual([{ count: 3 }]);
});

test("tasks, subtasks and projects are ordered by keyboard", async ({ page }) => {
  const parent = await seed("Eins");
  await seed("Zwei");
  await seed("Drei");
  await seed("Alpha", { parent });
  await seed("Beta", { parent });
  await seedProject("Garten");
  await seedProject("Haus");
  await open(page);
  const press = (key: string) => page.keyboard.press(key);

  await handle(page, "Drei").focus();
  await press("Enter");
  await expect(button(page, "Nach oben")).toBeFocused();
  await press("Enter");
  await expect(announced(page, "„Drei“ ist jetzt an Position 2 von 3.")).toBeAttached();
  await expect(handle(page, "Drei")).toBeFocused();
  await expect.poll(() => stored()).toEqual(["Eins", "Drei", "Zwei"]);
  await press("Enter");
  await press("Enter");
  await expect.poll(() => stored()).toEqual(["Drei", "Eins", "Zwei"]);
  // Escape closes the menu and returns to the handle.
  await press("Enter");
  await press("Escape");
  await expect(handle(page, "Drei")).toBeFocused();
  await expect(button(page, "Nach unten")).toHaveCount(0);

  await handle(page, "Alpha").focus();
  await press("Enter");
  await expect(button(page, "Nach unten")).toBeFocused();
  await press("Enter");
  await expect.poll(() => storedSubtasks(parent)).toEqual(["Beta", "Alpha"]);

  await showLists(page);
  await button(lists(page), "Reihenfolge ändern").click();
  await handle(page, "Haus").focus();
  await press("Enter");
  await press("Enter");
  await expect(announced(page, "„Haus“ ist jetzt an Position 1 von 2.")).toBeAttached();
  await expect.poll(() => storedProjects()).toEqual(["Haus", "Garten"]);
  await page.reload();
  await expect
    .poll(() => titles(openList(page)))
    .toEqual(["Drei", "Eins", "Beta", "Alpha", "Zwei"]);
});

/** The point in the middle of an element. */
async function middle(locator: Locator) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

type Point = { x: number; y: number };

/**
 * Moves a finger from one point to another, in steps with a pause after each.
 * Touch events as a device sends them: the browser drags or scrolls by itself.
 */
async function swipe(page: Page, start: Point, end: Point, steps: number, pause = 0) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", point?: Point) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: point ? [point] : [] });
  await send("touchStart", start);
  for (let step = 1; step <= steps; step++) {
    await send("touchMove", {
      x: start.x + ((end.x - start.x) * step) / steps,
      y: start.y + ((end.y - start.y) * step) / steps,
    });
    if (pause) await page.waitForTimeout(pause);
  }
  await send("touchEnd");
  await cdp.detach();
}

/** Drags with the mouse, or on a phone with a finger. */
async function drag(page: Page, from: Locator, to: Locator, touch: boolean, below = false) {
  const start = await middle(from);
  const box = (await to.boundingBox())!;
  const end = { x: start.x, y: box.y + (below ? box.height - 4 : 4) };
  if (!touch) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 8 });
    return page.mouse.up();
  }
  await swipe(page, start, end, 8);
}

const item = (page: Page, title: string) =>
  openList(page)
    .locator("li[data-task]")
    .filter({ has: handle(page, title) });

test("tasks, subtasks and projects are ordered by dragging", async ({ page, isMobile }) => {
  const parent = await seed("Eins");
  await seed("Zwei");
  await seed("Drei");
  await seed("Alpha", { parent });
  await seed("Beta", { parent });
  await seedProject("Garten");
  await seedProject("Haus");
  await open(page);

  await drag(page, handle(page, "Drei"), item(page, "Eins"), isMobile);
  await expect.poll(() => stored()).toEqual(["Drei", "Eins", "Zwei"]);
  // The end of a drag is no click, which would open the menu.
  await expect(button(page, "Nach oben")).toHaveCount(0);
  await expect(announced(page, "„Drei“ ist jetzt an Position 1 von 3.")).toBeAttached();

  await drag(page, handle(page, "Drei"), item(page, "Zwei"), isMobile, true);
  await expect.poll(() => stored()).toEqual(["Eins", "Zwei", "Drei"]);

  await drag(
    page,
    handle(page, "Beta"),
    subtaskList(page, "Eins").getByRole("listitem").first(),
    isMobile,
  );
  await expect.poll(() => storedSubtasks(parent)).toEqual(["Beta", "Alpha"]);

  await showLists(page);
  await button(lists(page), "Reihenfolge ändern").click();
  await drag(page, handle(page, "Haus"), listLink(page, "Garten"), isMobile);
  await expect.poll(() => storedProjects()).toEqual(["Haus", "Garten"]);
});

test("Escape ends a drag without a change", async ({ page, isMobile }) => {
  test.skip(isMobile, "With a mouse.");
  await seed("Eins");
  await seed("Zwei");
  await open(page);
  const changed = countChanges(page);
  const start = await middle(handle(page, "Zwei"));

  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x, start.y - 80, { steps: 5 });
  // The drag has started, so there is something to end.
  const dragged = openList(page).locator("li[data-dragging]");
  await expect(dragged).toContainText("Zwei");
  await page.keyboard.press("Escape");
  await expect(dragged).toHaveCount(0);
  await page.mouse.up();

  await expect.poll(() => titles(openList(page))).toEqual(["Eins", "Zwei"]);
  expect(changed.sent).toBe(0);
  expect((await query("select version from tasks")).map((row) => row.version)).toEqual([1, 1]);
});

test("a phone still scrolls beside the handles", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Only touch screens scroll with a finger.");
  for (let i = 1; i <= 20; i++) await seed(`Aufgabe ${i}`);
  await open(page);
  const scrolled = () => page.evaluate(() => window.scrollY);
  /** The middle of an element, after checking that a finger there touches it. */
  async function touchPoint(target: Locator) {
    const point = await middle(target);
    const hit = await target.evaluate((element, { x, y }) => {
      const top = document.elementFromPoint(x, y);
      return element.contains(top) || `covered by ${top?.outerHTML.slice(0, 200)}`;
    }, point);
    expect(hit, `the point ${point.x}, ${point.y}`).toBe(true);
    return point;
  }
  /** A slow swipe upwards, which the browser takes as scrolling where it may. */
  const swipeUp = (from: Point) => swipe(page, from, { x: from.x, y: from.y - 300 }, 15, 20);

  const height = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  expect(height, "the page is higher than the window").toBeGreaterThan(300);

  // On a handle it drags the task, and the page stays where it is. The new order
  // shows that the finger arrived.
  await swipeUp(await touchPoint(handle(page, "Aufgabe 5")));
  await expect.poll(async () => (await stored()).indexOf("Aufgabe 5")).toBeLessThan(4);
  expect(await scrolled()).toBe(0);
  const order = await stored();

  // Beside it, on a title, the same swipe scrolls.
  await swipeUp(await touchPoint(button(page, "Aufgabe 6")));
  await expect.poll(scrolled).toBeGreaterThan(100);
  expect(await stored()).toEqual(order);
});

test("a failed order is undone and explained", async ({ page }) => {
  await seed("Eins");
  await seed("Zwei");
  await open(page);
  const held = await holdChanges(page);

  await handle(page, "Zwei").click();
  await button(page, "Nach oben").click();
  await expect.poll(() => titles(openList(page))).toEqual(["Zwei", "Eins"]);
  await held.fail();

  await expect.poll(() => titles(openList(page))).toEqual(["Eins", "Zwei"]);
  await expect(notice(page, /„Zwei“ wurde vielleicht nicht gespeichert/)).toBeVisible();
});

test("a failed subtask stays with its text and is created once", async ({ page }) => {
  const parent = await seed("Umzug");
  await seed("Da", { parent });
  await open(page);
  // It arrives, but the answer gets lost.
  await loseAnswer(page);
  await subtaskField(page, "Umzug").fill("Packen");
  await subtaskField(page, "Umzug").press("Enter");

  const failed = page.getByRole("list", { name: "Nicht gespeicherte Unteraufgaben" });
  await expect(failed).toContainText("Packen");
  await expect(failed).toContainText("vielleicht nicht gespeichert");
  expect(await warnsOnClose(page)).toBe(true);
  // Kept across views.
  await nav(page, "Kalender").click();
  await expect(heading(page, "Kalender")).toBeVisible();
  await nav(page, "Aufgaben").click();
  const changed = countChanges(page);
  await button(failed, "Erneut versuchen").click();

  await expect(failed).toHaveCount(0);
  await expect.poll(() => titles(subtaskList(page, "Umzug"))).toEqual(["Da", "Packen"]);
  // The first attempt has stored it, so the database says nothing before this.
  await expect.poll(() => changed.answered).toBe(1);
  expect(await storedSubtasks(parent)).toEqual(["Da", "Packen"]);
});

test("what was typed for a task that is gone can be saved as a new one", async ({ page }) => {
  const parent = await seed("Umzug");
  await seed("Da", { parent });
  await open(page);
  await subtaskField(page, "Umzug").fill("Packen");
  await query("update tasks set deleted_at = now()");

  await subtaskField(page, "Umzug").press("Enter");

  const failed = page.getByRole("list", { name: "Nicht gespeicherte Unteraufgaben" });
  await expect(failed).toContainText("„Umzug“ ist nicht mehr in dieser Liste");
  await expect(failed).toContainText("Packen");
  await button(failed, "Als neue Aufgabe speichern").click();
  await expect(dialog(page).getByLabel("Titel", { exact: true })).toHaveValue("Packen");
  await save(page).click();
  await expect.poll(() => titles(openList(page))).toEqual(["Packen"]);
});

test("a project that went to the trash elsewhere loses no input", async ({ page }) => {
  const garden = await seedProject("Garten");
  await open(page, `/tasks/projects/${garden}`);
  await button(page, "Neue Aufgabe").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Gießen");
  await query("update projects set deleted_at = now()");

  await save(page).click();

  await expect(dialog(page).getByRole("alert")).toContainText("Das Projekt liegt im Papierkorb.");
  await expect(dialog(page).getByLabel("Titel", { exact: true })).toHaveValue("Gießen");
  await expect(projectSelect(page).locator("option:checked")).toHaveText("Eingang");
  await save(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => stored()).toEqual(["Gießen"]);
});

test("a project changed elsewhere is not overwritten silently", async ({ page }) => {
  const garden = await seedProject("Garten");
  await open(page, `/tasks/projects/${garden}`);
  await button(page, "Bearbeiten").click();
  await dialog(page).getByLabel("Name").fill("Meiner");
  await query("update projects set name = 'Anderer'");

  await save(page).click();

  await expect(dialog(page).getByRole("alert")).toContainText("heißt jetzt „Anderer“");
  await expect(dialog(page).getByLabel("Name")).toHaveValue("Meiner");
  expect(await storedProjects()).toEqual(["Anderer"]);
  await button(dialog(page), "Meine trotzdem speichern").click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => storedProjects()).toEqual(["Meiner"]);
});

test("a request that never answers blocks no navigation and keeps the input", async ({ page }) => {
  const garden = await seedProject("Garten");
  await seed("Beet", { project: garden });
  await page.clock.install();
  await open(page);
  const held = await holdChanges(page);
  await showLists(page);
  await button(lists(page), "Neues Projekt").click();
  await dialog(page).getByLabel("Name").fill("Haus");
  await save(page).click();
  await button(dialog(page), "Schließen").click();
  expect(await warnsOnClose(page)).toBe(true);

  await goToList(page, "Garten");
  await expect(heading(page, "Garten")).toBeVisible();
  await expect.poll(() => titles(openList(page))).toEqual(["Beet"]);
  await goToList(page, "Tags");
  await expect(heading(page, "Tags")).toBeVisible();
  await page.clock.fastForward(11_000);

  await expect(dialog(page).getByLabel("Name")).toHaveValue("Haus");
  await expect(dialog(page).getByRole("alert")).toContainText("nicht rechtzeitig geantwortet");
  // The late answer closes the dialog: nothing was typed since.
  await (await held.next()).continue();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => storedProjects()).toEqual(["Garten", "Haus"]);
});

test("creating a project again after a lost answer makes one", async ({ page }) => {
  await open(page);
  await loseAnswer(page);
  await showLists(page);
  await button(lists(page), "Neues Projekt").click();
  await dialog(page).getByLabel("Name").fill("Haus");
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("vielleicht nicht gespeichert");

  await dialog(page).getByLabel("Name").fill("Haus und Hof");
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => storedProjects()).toEqual(["Haus und Hof"]);
});

test("a move into a project that fails is undone", async ({ page }) => {
  await seedProject("Garten");
  await seed("Beet");
  await open(page);
  const held = await holdChanges(page);
  await button(page, "Beet").click();
  await projectSelect(page).selectOption({ label: "Garten" });
  await save(page).click();
  await expect(page.locator("[data-title]")).toHaveCount(0);
  await held.fail();

  await expect(page.locator("[data-title]")).toHaveText(["Beet"]);
  await expect(dialog(page).getByRole("alert")).toContainText("vielleicht nicht gespeichert");
  await expect(projectSelect(page).locator("option:checked")).toHaveText("Garten");
  await page.unroute(changes);
  await save(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect(openList(page)).toHaveCount(0);
});

for (const kind of ["project", "tag"] as const) {
  test(`the input of the ${kind} dialog survives the login`, async ({ page, context }) => {
    if (kind === "project") await seedProject("Alt");
    else await seedTag("Alt");
    await open(page, kind === "tag" ? "/tasks/tags" : "/tasks");
    if (kind === "project") {
      await showLists(page);
      await button(lists(page), "Neues Projekt").click();
    } else {
      await button(page, "Tag „Alt“ bearbeiten").click();
    }
    await dialog(page).getByLabel("Name").fill("Überlebt");
    await context.clearCookies();
    await save(page).click();
    await expect(dialog(page).getByRole("alert")).toContainText("Deine Sitzung ist abgelaufen");

    // A dialog is modal, so the app has to lead to the login by itself.
    await page.evaluate(() =>
      (window as unknown as { next: { router: { push(path: string): void } } }).next.router.push(
        "/calendar",
      ),
    );
    await expect(page).toHaveURL(/\/login/);
    await expect(dialog(page)).toBeHidden();
    expect(await warnsOnClose(page)).toBe(true);

    await submitLogin(page);
    await expect(dialog(page).getByLabel("Name")).toHaveValue("Überlebt");
    await save(page).click();
    await expect(dialog(page)).toBeHidden();
    const table = kind === "project" ? "projects" : "tags";
    await expect
      .poll(() => query(`select name from ${table} order by name`))
      .toContainEqual({ name: "Überlebt" });
  });
}

test("the trash and the lists show what was trashed and restored", async ({ page }) => {
  const garden = await seedProject("Garten");
  await seed("Beet", { project: garden });
  await open(page, `/tasks/projects/${garden}`);
  await button(page, "Bearbeiten").click();
  await button(dialog(page), "In den Papierkorb").click();
  await button(dialog(page), "In den Papierkorb").click();

  // The page of the trashed project leads to the trash, which has it.
  await main(page).getByRole("link", { name: "Zum Papierkorb" }).click();
  await expect(page).toHaveURL("/trash");
  await expect(nav(page, "Aufgaben")).toHaveAttribute("aria-current", "true");
  await button(page, "Wiederherstellen: Garten").click();

  await showLists(page);
  await expect(listLink(page, "Garten")).toHaveAccessibleName("Garten , 1 offene Aufgabe");
  await page.getByRole("link", { name: "Anzeigen" }).click();
  await expect(page).toHaveURL(`/tasks/projects/${garden}`);
  await expect.poll(() => titles(openList(page))).toEqual(["Beet"]);
  await expect(page.getByRole("link", { name: "Anzeigen" })).toHaveCount(0);

  // A task comes back into its list, and its count with it.
  await button(page, "Beet").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(openList(page)).toHaveCount(0);
  await toList(page, "Papierkorb");
  await button(page, "Wiederherstellen: Beet").click();
  await showLists(page);
  await expect(listLink(page, "Garten")).toHaveAccessibleName("Garten , 1 offene Aufgabe");
  // Without loading a page again.
  await listLink(page, "Garten").click();
  await expect.poll(() => titles(openList(page))).toEqual(["Beet"]);
});

/** Saves a new name for the project on screen and closes the dialog meanwhile. */
async function saveAndClose(page: Page) {
  await button(page, "Bearbeiten").click();
  await dialog(page).getByLabel("Name").fill("Meiner");
  await save(page).click();
  await button(dialog(page), "Schließen").click();
}

/** Opens another dialog of the same kind and types into it. */
async function typeIntoAnother(page: Page) {
  await showLists(page);
  await button(lists(page), "Neues Projekt").click();
  await dialog(page).getByLabel("Name").fill("Zweites");
}

async function discard(page: Page) {
  await button(dialog(page), "Schließen").click();
  await button(dialog(page), "Verwerfen").click();
}

for (const how of ["fails", "meets a conflict", "finds it gone"] as const) {
  test(`a project save that ${how} behind another dialog waits for it`, async ({ page }) => {
    const garden = await seedProject("Alt");
    await open(page, `/tasks/projects/${garden}`);
    const held = await holdChanges(page);
    await saveAndClose(page);
    await typeIntoAnother(page);

    if (how === "meets a conflict") await query("update projects set name = 'Anderer'");
    if (how === "finds it gone") await query("update projects set deleted_at = now()");
    const answered = page.waitForResponse("**/api/tasks").catch(() => null);
    if (how === "fails") await held.fail();
    else {
      await held.pass();
      await answered;
    }

    // The open one is left alone, and the other is not lost.
    await expect(dialog(page)).toHaveCount(1);
    await expect(dialog(page).getByLabel("Name")).toHaveValue("Zweites");
    await expect.poll(() => warnsOnClose(page)).toBe(true);
    await discard(page);

    await expect(dialog(page).getByLabel("Name")).toHaveValue("Meiner");
    await expect(dialog(page).getByRole("alert")).toContainText(
      how === "fails"
        ? "nicht erreichbar"
        : how === "meets a conflict"
          ? "heißt jetzt „Anderer“"
          : "Dieses Projekt gibt es nicht mehr",
    );
    await discard(page);
    await expect(dialog(page)).toBeHidden();
    await expect.poll(() => warnsOnClose(page)).toBe(false);
  });
}

test("task and project dialogs that fail wait for each other", async ({ page }) => {
  const garden = await seedProject("Alt");
  await open(page, `/tasks/projects/${garden}`);
  const held = await holdChanges(page);
  await saveAndClose(page);
  await button(page, "Neue Aufgabe").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Erste");
  await save(page).click();
  await button(dialog(page), "Schließen").click();
  await button(page, "Neue Aufgabe").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Zweite");

  await held.fail();
  await held.fail();

  // Neither covers what is being typed.
  await expect(dialog(page)).toHaveCount(1);
  await expect(dialog(page).getByLabel("Titel", { exact: true })).toHaveValue("Zweite");
  // Back asks about the input of the dialog on top, again after each one.
  const url = page.url();
  await page.goBack();
  await expect(dialog(page)).toContainText("Eingaben verwerfen?");
  await button(dialog(page), "Verwerfen").click();
  await expect(dialog(page).getByLabel("Name")).toHaveValue("Meiner");
  await page.goBack();
  await expect(dialog(page)).toContainText("Eingaben verwerfen?");
  await button(dialog(page), "Verwerfen").click();
  await expect(dialog(page).getByLabel("Titel", { exact: true })).toHaveValue("Erste");
  await discard(page);
  await expect(dialog(page)).toBeHidden();
  expect(page.url()).toBe(url);
});

test("a late success takes its waiting dialog away", async ({ page }) => {
  const garden = await seedProject("Alt");
  await page.clock.install();
  await open(page, `/tasks/projects/${garden}`);
  const held = await holdChanges(page);
  await saveAndClose(page);
  const late = await held.next();
  await typeIntoAnother(page);
  await page.clock.fastForward(11_000);

  const answered = page.waitForResponse("**/api/tasks");
  await late.continue();
  await answered;
  await expect.poll(() => storedProjects()).toEqual(["Meiner"]);
  await expect(dialog(page).getByLabel("Name")).toHaveValue("Zweites");
  await discard(page);

  await expect(dialog(page)).toBeHidden();
});

test("a subtask that fails while another page is shown is reported there", async ({ page }) => {
  const parent = await seed("Umzug");
  await seed("Da", { parent });
  await open(page);
  const held = await holdChanges(page);
  await subtaskField(page, "Umzug").fill("Packen");
  await subtaskField(page, "Umzug").press("Enter");
  await nav(page, "Kalender").click();
  await expect(heading(page, "Kalender")).toBeVisible();

  await held.fail();

  await expect(notice(page, /„Packen“ wurde vielleicht nicht gespeichert/)).toBeVisible();
});

const failedEntries = (scope: Page | Locator) =>
  scope.getByRole("list", { name: "Nicht gespeicherte Unteraufgaben" });
const progressToggle = (page: Page) => main(page).getByRole("button", { name: /erledigt$/ });
const notSaved = (page: Page) => notice(page, /nicht gespeichert/);

for (const typed of ["sent", "only typed"]) {
  test(`a subtask that was ${typed} stays when its project is gone`, async ({ page }) => {
    const garden = await seedProject("Garten");
    const parent = await seed("Beet", { project: garden });
    await seed("Da", { parent });
    await open(page, `/tasks/projects/${garden}`);
    await subtaskField(page, "Beet").fill("Packen");
    await query("update projects set deleted_at = now()");
    await query("update tasks set deleted_at = now()");

    if (typed === "sent") await subtaskField(page, "Beet").press("Enter");
    // Any answer shows that the project is gone.
    else await checkbox(page, "Da").click();

    await expect(heading(page, "Projekt nicht gefunden")).toBeAttached();
    await expect(failedEntries(main(page))).toContainText("Packen");

    // Also after going away and back, and in the Inbox.
    await main(page).getByRole("link", { name: "Zum Eingang" }).click();
    await expect(heading(page, "Aufgaben")).toBeVisible();
    await expect(failedEntries(main(page))).toContainText("Packen");
    await page.goBack();
    await expect(failedEntries(main(page))).toContainText("Packen");

    await button(failedEntries(main(page)), "Verwerfen").click();
    await expect(failedEntries(main(page))).toHaveCount(0);
    await expect(main(page).getByRole("link", { name: "Zum Eingang" })).toBeFocused();
    expect(await warnsOnClose(page)).toBe(false);
  });
}

test("a failed subtask opens its collapsed task", async ({ page }) => {
  const parent = await seed("Umzug");
  await seed("Da", { parent });
  await open(page);
  const held = await holdChanges(page);
  await subtaskField(page, "Umzug").fill("Packen");
  await subtaskField(page, "Umzug").press("Enter");
  await progressToggle(page).click();
  await expect(progressToggle(page)).toHaveAttribute("aria-expanded", "false");

  await held.fail();

  await expect(failedEntries(main(page))).toContainText("Packen");
  await expect(progressToggle(page)).toHaveAttribute("aria-expanded", "true");
  // It is on screen, which says enough.
  await expect(notSaved(page)).toHaveCount(0);
});

test("a failed subtask in the closed completed section is reported", async ({ page }) => {
  const parent = await seed("Umzug");
  await seed("Da", { parent });
  await open(page);
  const held = await holdChanges(page);
  await subtaskField(page, "Umzug").fill("Packen");
  await subtaskField(page, "Umzug").press("Enter");
  await checkbox(page, "Umzug").click();
  await expect(checkbox(page, "Umzug")).toBeHidden();

  await held.fail();
  await held.release();

  await expect(notice(page, /„Packen“ wurde vielleicht nicht gespeichert/)).toBeVisible();
});

test("a new task saved again gets new IDs for its subtasks", async ({ page }) => {
  await open(page);
  await loseAnswer(page);
  await button(page, "Neue Aufgabe").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Umzug");
  await dialog(page).getByRole("textbox", { name: "Unteraufgaben" }).fill("Packen");
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("vielleicht nicht gespeichert");
  await query("update tasks set deleted_at = now()");
  await save(page).click();
  await expect(dialog(page)).toContainText("Papierkorb");

  await button(dialog(page), "Als neue Aufgabe speichern").click();

  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => stored()).toEqual(["Umzug"]);
  await expect.poll(() => titles(subtaskList(page, "Umzug"))).toEqual(["Packen"]);
});

test("a save that the page repeats adds a typed subtask once", async ({ page }) => {
  const parent = await seed("Umzug");
  await open(page);
  await button(page, "Umzug").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Umzug 2");
  await loseAnswer(page);
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("vielleicht nicht gespeichert");
  // Its label has the title of the task, which may be the new one by now.
  await dialog(page).locator("[data-add-subtask]").fill("Packen");

  // A conflict with the own change, so the page sends it once more.
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => storedSubtasks(parent)).toEqual(["Packen"]);
  await expect.poll(() => titles(subtaskList(page, "Umzug 2"))).toEqual(["Packen"]);
  expect(await storedSubtasks(parent)).toEqual(["Packen"]);
});

test("a new tag from a lost answer is no conflict", async ({ page }) => {
  await seed("Umzug");
  await open(page);
  // The lists cannot be read again, so only the next answer knows the tag.
  await page.route("**/api/tasks?*", (route) => route.abort("internetdisconnected"));
  await button(page, "Umzug").click();
  await tagField(page).fill("Neu");
  await tagField(page).press("Enter");
  await loseAnswer(page);
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("vielleicht nicht gespeichert");

  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  expect(await tagsOf("Umzug")).toEqual(["Neu"]);
});

for (const where of ["list", "dialog"]) {
  test(`the focus stays near a subtask that leaves the ${where}`, async ({ page }) => {
    const parent = await seed("Umzug");
    await seed("Packen", { parent });
    await seed("Fahren", { parent });
    await open(page);
    if (where === "dialog") await button(page, "Umzug").click();
    const scope = where === "dialog" ? dialog(page) : main(page);
    const trashFromMenu = async (title: string) => {
      await handle(scope, title).press("Enter");
      await button(scope, "In den Papierkorb").first().press("Enter");
    };

    const held = await holdChanges(page);
    await trashFromMenu("Packen");
    // Said before the server has answered.
    await expect(
      page.getByRole("status").filter({ hasText: "„Packen“ in den Papierkorb gelegt" }),
    ).toBeAttached();
    await expect(handle(scope, "Fahren")).toBeFocused();
    await held.release();

    // The last one: its row stays open, with the field.
    await trashFromMenu("Fahren");
    await expect(subtaskField(scope, "Umzug")).toBeFocused();
  });

  test(`the focus stays near a failed subtask that leaves the ${where}`, async ({ page }) => {
    await seed("Umzug");
    await open(page);
    if (where === "dialog") {
      await button(page, "Umzug").click();
    } else {
      await handle(page, "Umzug").click();
      await button(page, "Unteraufgabe hinzufügen").click();
    }
    const scope = where === "dialog" ? dialog(page) : main(page);
    const held = await holdChanges(page);
    for (const title of ["Eins", "Zwei"]) {
      await subtaskField(scope, "Umzug").fill(title);
      await subtaskField(scope, "Umzug").press("Enter");
    }
    await held.fail();
    await held.fail();
    const failed = failedEntries(scope);
    await expect(failed.getByRole("listitem")).toHaveCount(2);

    await button(failed, "Verwerfen").first().press("Enter");
    await expect(button(failed, "Erneut versuchen")).toBeFocused();
    await button(failed, "Erneut versuchen").press("Enter");

    await expect(failed).toHaveCount(0);
    await expect(subtaskField(scope, "Umzug")).toBeFocused();
  });
}

test("a reopened subtask keeps the focus when its task moves", async ({ page }) => {
  const parent = await seed("Umzug", { completed: true });
  await seed("Packen", { parent, completed: true });
  await open(page);
  await page.locator("summary").filter({ hasText: "Erledigt" }).click();

  await checkbox(page, "Packen").press("Space");

  await expect.poll(() => titles(openList(page))).toEqual(["Umzug", "Packen"]);
  await expect(checkbox(page, "Packen")).toBeFocused();
});

test("one press of back closes a dialog, also one opened again", async ({ page }) => {
  const garden = await seedProject("Garten");
  await seed("Beet", { project: garden });
  await open(page);
  await goToList(page, "Garten");
  await expect(heading(page, "Garten")).toBeVisible();

  for (const name of ["Bearbeiten", "Beet", "Bearbeiten"]) {
    await button(main(page), name).click();
    await expect(dialog(page)).toBeVisible();
    await page.goBack();
    await expect(dialog(page)).toBeHidden();
    await expect(page).toHaveURL(`/tasks/projects/${garden}`);
  }
  // No entry is left over.
  await page.goBack();
  await expect(page).toHaveURL("/tasks");
});

test("projects and tags work in English", async ({ page }) => {
  await query("update users set locale = 'en'");
  const garden = await seedProject("Garden");
  const parent = await seed("Move", { project: garden });
  await seed("Pack", { parent });
  await open(page, `/tasks/projects/${garden}`);
  await expect(main(page)).toContainText("0 of 1 done");
  await button(page, "Edit").click();
  await expect(button(dialog(page), "Move to trash")).toBeVisible();
  await button(dialog(page), "Close").click();

  await open(page, "/tasks/tags");
  await expect(main(page)).toContainText("No tags yet");
  await open(page, "/tasks/projects/nope");
  await expect(main(page).getByRole("link", { name: "Go to the Inbox" })).toBeVisible();
});

for (const theme of ["light", "dark"]) {
  test(`the views are accessible in the ${theme} theme`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "daymo-theme", value: theme, url: baseURL }]);
    const long = "Ein-sehr-langes-Wort-ohne-Leerzeichen".repeat(2);
    const garden = await seedProject(long);
    for (let i = 1; i <= 29; i++) await seedProject(`Projekt ${i}`, i > 27);
    const tag = await seedTag(long.slice(0, 50));
    const parent = await seed(long, { tags: [tag] });
    await seed(long, { parent });
    await seed("Kurz", { parent, completed: true });
    await seed("Im Projekt", { project: garden });
    const check = async () => {
      expect(await violations(page)).toEqual([]);
      expect(await measure(page)).toEqual(fits);
    };

    await open(page);
    await check();
    await handle(page, "Kurz").click();
    await check();
    await page.keyboard.press("Escape");
    await showLists(page);
    await button(lists(page), "Reihenfolge ändern").click();
    await lists(page).getByText("Archiviert (2)").click();
    await check();

    await button(page, long).first().click();
    await tagField(page).fill("P");
    await check();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await button(dialog(page), "Verwerfen").click();

    await button(page, "Neue Aufgabe").click();
    await dialog(page).getByRole("textbox", { name: "Unteraufgaben" }).fill(long);
    await page.keyboard.press("Enter");
    await check();
    await button(dialog(page), "Schließen").click();
    await button(dialog(page), "Verwerfen").click();

    await open(page, `/tasks/projects/${garden}`);
    await check();
    await button(page, "Bearbeiten").click();
    await check();
    await button(dialog(page), "In den Papierkorb").click();
    await check();

    await open(page, "/tasks/tags");
    await check();
    await page.getByRole("button", { name: /bearbeiten$/ }).click();
    await button(dialog(page), "Tag löschen").click();
    await check();

    await open(page, "/tasks/projects/nope");
    await check();

    await open(page, "/trash");
    await check();
  });
}
