// The trash. Every test starts with an empty database, so these run one after the
// other, see `playwright.config.ts`. The times of deletion are fixed.
import AxeBuilder from "@axe-core/playwright";

import { query } from "./support/database";
import { submitLogin } from "./support/login";
import { toList } from "./support/task-views";
import { expect, test, type Locator, type Page, type Route } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

async function clear() {
  await query("truncate projects, tasks, tags, task_tags, audit_log");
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
const entries = (page: Page) => list(page).getByRole("listitem");
const entry = (page: Page, title: string) => list(page).getByRole("listitem", { name: title });
const titles = (page: Page) => list(page).getByRole("heading").allTextContents();
const restore = (page: Page, title: string) => button(page, `Wiederherstellen: ${title}`);
const remove = (page: Page, title: string) => button(page, `Endgültig löschen: ${title}`);
const emptyButton = (page: Page) => button(page, "Papierkorb leeren");
const dialog = (page: Page) => page.getByRole("dialog");
const confirm = (page: Page) => button(dialog(page), "Endgültig löschen");
const cancel = (page: Page) => button(dialog(page), "Abbrechen");
const emptyState = (page: Page) =>
  page.getByRole("heading", { name: "Der Papierkorb ist leer" });
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const announced = (page: Page, text: string | RegExp) =>
  page.getByRole("status").filter({ hasText: text });

const changes = "**/api/trash";
const isChange = (route: Route) => route.request().method() === "POST";

/** Holds back the changes of the trash, until the test lets them go. */
async function holdChanges(page: Page) {
  const held: Route[] = [];
  let holding = true;
  await page.route(changes, async (route) => {
    if (!holding || !isChange(route)) return route.fallback();
    held.push(route);
  });
  return {
    arrived: () => expect.poll(() => held.length).toBeGreaterThan(0),
    async release() {
      holding = false;
      for (const route of held.splice(0)) await route.continue();
    },
  };
}

/** The server makes the next change, but its answer gets lost. */
async function loseAnswer(page: Page) {
  let lost = false;
  await page.route(changes, async (route) => {
    if (lost || !isChange(route)) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

/** Keeps the trash as it was loaded, whatever changes on the server. */
const stopLoading = (page: Page) =>
  page.route("**/api/trash?*", (route) => route.abort("internetdisconnected"));

const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Hauptmenü" }).getByRole("link", { name });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const toTrash = (page: Page) => toList(page, "Papierkorb");
const toInbox = (page: Page) => toList(page, "Eingang");
const taskRow = (page: Page, title: string) => button(page.getByRole("main"), title);
const isDeleted = async (title: string) => (await count(`tasks where title = '${title}'`)) === 0;

async function violations(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return result.violations;
}

/** What sticks out sideways, and what is too small to touch. */
function measure(page: Page) {
  return page.evaluate(() => {
    const scope = document.querySelector("dialog[open]") ?? document.querySelector("main")!;
    const small = [...scope.querySelectorAll<HTMLElement>("button, a")]
      .filter((element) => element.checkVisibility())
      .filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width < 44 || box.height < 44;
      })
      .map((element) => element.outerHTML);
    const root = document.documentElement;
    const inside = scope.scrollWidth - scope.clientWidth;
    return { overflow: root.scrollWidth - root.clientWidth, inside, small };
  });
}
const fits = { overflow: 0, inside: 0, small: [] };

test("the trash is reached from the tasks and lists what was put there", async ({ page }) => {
  await household();
  await open(page, "/tasks");
  await toTrash(page);

  await expect(page).toHaveURL("/trash");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Papierkorb");
  // It belongs to the tasks.
  await expect(nav(page, "Aufgaben")).toHaveAttribute("aria-current", "true");
  await expect.poll(() => titles(page)).toEqual(["Haushalt", "Einkaufen"]);
  await expect(entry(page, "Haushalt")).toContainText("Projekt · mit 2 Aufgaben");
  await expect(entry(page, "Einkaufen")).toContainText("Aufgabe · mit 2 Aufgaben");
  await expect(entry(page, "Einkaufen")).toContainText("War im Eingang");
  // In the time zone of the settings.
  await expect(entry(page, "Einkaufen")).toContainText("Gelöscht am 04.03.2030, 10:20");
  await query("update users set timezone = 'Asia/Tokyo'");
  await page.reload();
  await expect(entry(page, "Einkaufen")).toContainText("Gelöscht am 04.03.2030, 18:20");

  await toInbox(page);
  await expect(page).toHaveURL("/tasks");
});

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
  await open(page, "/tasks");
  await expect(button(page, "Einkaufen")).toBeVisible();
});

test("restoring works when the project or the parent task is gone", async ({ page }) => {
  await seedProject("Alt", 10);
  await seed(
    { title: "Ohne Projekt", project: "Alt", trashed: 5 },
    { title: "Oben", trashed: 8 },
    { title: "Unten", parent: "Oben", trashed: 7 },
  );
  await open(page);
  await expect(entry(page, "Unten")).toContainText("War Unteraufgabe von „Oben“");
  await expect(entry(page, "Ohne Projekt")).toContainText("War im Projekt „Alt“");

  // The project is still in the trash.
  await restore(page, "Ohne Projekt").click();
  await expect(
    notice(page, "Das Projekt von „Ohne Projekt“ ist nicht mehr da. Die Aufgabe liegt jetzt im Eingang."),
  ).toBeVisible();

  // The parent is still in the trash.
  await restore(page, "Unten").click();
  await expect(
    notice(page, "Die übergeordnete Aufgabe von „Unten“ ist nicht mehr da. Sie ist jetzt eine normale Aufgabe im Eingang."),
  ).toBeVisible();

  expect(await count("tasks where deleted_at is null and project_id is null and parent_id is null")).toBe(2);
});

test("what was trashed earlier stays when its project is deleted for good", async ({ page }) => {
  await seedProject("Alt", 10);
  await seed(
    { title: "Mitgenommen", project: "Alt", trashed: 10, with: "Alt" },
    { title: "Früher", project: "Alt", trashed: 5 },
  );
  await open(page);

  await remove(page, "Alt").click();
  await expect(dialog(page)).toContainText("Das Projekt „Alt“ wird gelöscht, zusammen mit 1 Aufgabe");
  await expect(dialog(page)).toContainText("Das lässt sich nicht rückgängig machen.");
  await expect(cancel(page)).toBeFocused();
  await confirm(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect(notice(page, "„Alt“ wurde endgültig gelöscht.")).toBeVisible();
  await expect.poll(() => titles(page)).toEqual(["Früher"]);
  await expect(entry(page, "Früher")).toContainText("War im Eingang");
  await expect(restore(page, "Früher")).toBeFocused();
  expect(await count("projects")).toBe(0);
  expect(await count("tasks")).toBe(1);
  await restore(page, "Früher").click();
  await expect(notice(page, "„Früher“ ist wieder im Eingang.")).toBeVisible();
});

test("after deleting for good the text is no longer in the database", async ({ page }) => {
  // Through the UI, so that there is a history.
  await open(page, "/tasks");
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

test("the trash is emptied after confirmation", async ({ page }) => {
  await household();
  await seed({ title: "Lebt" });
  await open(page);

  await emptyButton(page).click();
  await expect(dialog(page)).toContainText("1 Projekt und 5 Aufgaben");
  await expect(dialog(page)).toContainText("Das lässt sich nicht rückgängig machen.");
  await expect(cancel(page)).toBeFocused();
  await cancel(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect(emptyButton(page)).toBeFocused();
  await emptyButton(page).click();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  expect(await count("tasks")).toBe(6);

  await emptyButton(page).click();
  await confirm(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect(emptyState(page)).toBeVisible();
  await expect(notice(page, "Der Papierkorb wurde geleert.")).toBeVisible();
  await expect(heading(page, "Papierkorb")).toBeFocused();
  expect(await count("tasks")).toBe(1);
  expect(await count("projects")).toBe(0);
});

test("nothing is deleted that the user has not seen", async ({ page }) => {
  await seed({ title: "Gesehen", trashed: 1 });
  await open(page);
  await emptyButton(page).click();
  // Another device puts something into the trash.
  await seed({ title: "Neu dazu", trashed: 2 });

  await confirm(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect(
    notice(page, "Der Papierkorb hat sich inzwischen geändert. Nichts wurde gelöscht."),
  ).toBeVisible();
  await expect.poll(() => titles(page)).toEqual(["Neu dazu", "Gesehen"]);
  expect(await count("tasks")).toBe(2);

  // The same for one entry that has been restored.
  await remove(page, "Gesehen").click();
  await query("update tasks set deleted_at = null where title = 'Gesehen'");
  await confirm(page).click();
  await expect(notice(page, "„Gesehen“ wurde inzwischen wiederhergestellt.")).toBeVisible();
  expect(await count("tasks")).toBe(2);
});

test("an entry that changed or is gone is explained", async ({ page }) => {
  await seed(
    { title: "Schon zurück", trashed: 3 },
    { title: "Geändert", trashed: 2 },
    { title: "Weg", trashed: 1 },
  );
  await open(page);
  // Else the list would show what the other device did before the click.
  await page.waitForLoadState("networkidle");
  await stopLoading(page);

  await query("update tasks set deleted_at = null where title = 'Schon zurück'");
  await restore(page, "Schon zurück").click();
  await expect(notice(page, "„Schon zurück“ war schon wiederhergestellt.")).toBeVisible();

  await query("update tasks set notes = 'neu' where title = 'Geändert'");
  await restore(page, "Geändert").click();
  await expect(notice(page, "„Geändert“ wurde woanders geändert")).toBeVisible();
  await expect(entry(page, "Geändert")).toBeVisible();

  await query("delete from tasks where title = 'Weg'");
  await restore(page, "Weg").click();
  await expect(notice(page, "„Weg“ gibt es nicht mehr.")).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });
  await open(page);
  await expect.poll(() => titles(page)).toEqual(["Geändert"]);
});

test("a failure and an ended session are explained and change nothing", async ({
  page,
  context,
}) => {
  await seed({ title: "Bleibt", trashed: 1 });
  await open(page);
  await page.route(changes, async (route) => {
    if (!isChange(route)) return route.fallback();
    await route.abort("internetdisconnected");
  });

  await restore(page, "Bleibt").click();
  await expect(
    notice(page, "„Bleibt“ wurde vielleicht nicht wiederhergestellt: Daymo ist nicht erreichbar."),
  ).toBeVisible();
  await expect(entry(page, "Bleibt")).toBeVisible();

  await remove(page, "Bleibt").click();
  await confirm(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText(
    "Ob „Bleibt“ gelöscht wurde, ist unbekannt",
  );
  await expect(entry(page, "Bleibt")).toBeAttached();
  await cancel(page).click();
  await page.unrouteAll({ behavior: "wait" });

  await context.clearCookies();
  const login = (scope: Page | Locator) =>
    scope.getByRole("link", { name: "In neuem Tab anmelden" });
  await restore(page, "Bleibt").click();
  await expect(notice(page, "Deine Sitzung ist abgelaufen")).toBeVisible();
  // The earlier error is still there.
  await expect(notice(page, "vielleicht nicht wiederhergestellt")).toBeVisible();
  await expect(login(page)).toHaveAttribute("target", "_blank");
  await emptyButton(page).click();
  await confirm(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Nichts wurde gelöscht: Deine Sitzung");
  await expect(login(dialog(page))).toHaveAttribute("href", "/login");
  await expect(page).toHaveURL("/trash");
  expect(await count("tasks where deleted_at is not null")).toBe(1);
});

test("older entries are loaded in pages", async ({ page }) => {
  await query(
    `insert into tasks (title, position, deleted_at)
     select 'Eintrag ' || n, n, timestamptz '2030-01-01' + n * interval '1 minute'
     from generate_series(1, 60) n`,
  );
  await open(page);
  await expect(entries(page)).toHaveCount(50);

  await page.getByRole("link", { name: "Ältere anzeigen" }).click();

  await expect(entries(page)).toHaveCount(60);
  await expect(restore(page, "Eintrag 10")).toBeFocused();
  await expect(page.getByRole("link", { name: "Ältere anzeigen" })).toBeHidden();
  // Loaded pages stay after a change.
  await restore(page, "Eintrag 1").click();
  await expect(notice(page, "„Eintrag 1“ ist wieder im Eingang.")).toBeVisible();
  await expect(entries(page)).toHaveCount(59);
  // The confirmation counts what is not on screen, too.
  await open(page);
  await emptyButton(page).click();
  await expect(dialog(page)).toContainText("0 Projekte und 59 Aufgaben");
});

test("a restore without an answer blocks nothing and does not look done", async ({ page }) => {
  await page.clock.install();
  await seed({ title: "Wartet", trashed: 1 });
  await open(page);
  const held = await holdChanges(page);

  await restore(page, "Wartet").click();
  await expect(entries(page)).toHaveCount(0);
  await held.arrived();
  await nav(page, "Heute").click();
  await expect(heading(page, "Heute")).toBeVisible();
  await page.clock.fastForward(11_000);

  await expect(
    notice(page, "„Wartet“ wurde vielleicht nicht wiederhergestellt: Daymo hat nicht rechtzeitig"),
  ).toBeVisible();
  await nav(page, "Aufgaben").click();
  await toTrash(page);
  await expect(entry(page, "Wartet")).toBeVisible();

  // The answer arrives after all.
  await held.release();
  await expect(notice(page, "„Wartet“ ist wieder im Eingang.")).toBeVisible();
  await expect(emptyState(page)).toBeVisible();
  await toInbox(page);
  await expect(taskRow(page, "Wartet")).toBeVisible();
});

test("deleting without an answer keeps the entry and blocks nothing", async ({ page }) => {
  await page.clock.install();
  await seed({ title: "Zäh", trashed: 1 });
  await open(page, "/tasks");
  await toTrash(page);
  const held = await holdChanges(page);

  await remove(page, "Zäh").click();
  await confirm(page).click();
  await held.arrived();
  await page.clock.fastForward(5_000);
  await expect(confirm(page)).toHaveAttribute("aria-disabled", "true");
  await expect(entry(page, "Zäh")).toBeAttached();
  await page.clock.fastForward(6_000);
  await expect(dialog(page).getByRole("alert")).toContainText(
    "Ob „Zäh“ gelöscht wurde, ist unbekannt: Daymo hat nicht rechtzeitig",
  );
  await expect(entry(page, "Zäh")).toBeAttached();
  await cancel(page).click();
  await nav(page, "Heute").click();
  await expect(heading(page, "Heute")).toBeVisible();

  await held.release();
  await expect(notice(page, "„Zäh“ wurde endgültig gelöscht.")).toBeVisible();
  expect(await isDeleted("Zäh")).toBe(true);
});

test("a late answer leaves a confirmation opened since as it is", async ({ page }) => {
  await page.clock.install();
  await seed({ title: "Erste", trashed: 2 }, { title: "Zweite", trashed: 1 });
  await open(page);
  const held = await holdChanges(page);

  await remove(page, "Erste").click();
  await confirm(page).click();
  await held.arrived();
  await page.clock.fastForward(11_000);
  await expect(dialog(page).getByRole("alert")).toContainText("ist unbekannt");
  await cancel(page).click();
  await remove(page, "Zweite").click();
  await held.release();

  await expect.poll(() => isDeleted("Erste")).toBe(true);
  await expect(entry(page, "Erste")).toHaveCount(0);
  await expect(dialog(page)).toContainText("„Zweite“");
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
  expect(await isDeleted("Zweite")).toBe(false);
});

test("navigation works while a deletion waits, and its outcome is told", async ({ page }) => {
  await page.clock.install();
  await seed({ title: "Unterwegs", trashed: 1 });
  await open(page, "/tasks");
  await toTrash(page);
  const held = await holdChanges(page);

  await emptyButton(page).click();
  await confirm(page).click();
  await held.arrived();
  // Closes the dialog, then leaves the page.
  await page.goBack();
  await expect(dialog(page)).toBeHidden();
  await expect(entry(page, "Unterwegs")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "Aufgaben")).toBeVisible();
  await page.clock.fastForward(11_000);

  await expect(
    notice(page, "Ob der Papierkorb geleert wurde, ist unbekannt: Daymo hat nicht rechtzeitig"),
  ).toBeVisible();
  await held.release();
  await expect(notice(page, "Der Papierkorb wurde geleert.")).toBeVisible();
});

test("a lost answer after a deletion shows what the server has", async ({ page }) => {
  await seed({ title: "Erste", trashed: 2 }, { title: "Zweite", trashed: 1 });
  await open(page);
  await loseAnswer(page);

  await remove(page, "Erste").click();
  await confirm(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect(notice(page, "„Erste“ ist nicht mehr im Papierkorb.")).toBeVisible();
  await expect.poll(() => titles(page)).toEqual(["Zweite"]);
  await expect(restore(page, "Zweite")).toBeFocused();

  await page.unrouteAll({ behavior: "wait" });
  await loseAnswer(page);
  await emptyButton(page).click();
  await confirm(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect(notice(page, "Der Papierkorb ist jetzt leer.")).toBeVisible();
  await expect(emptyState(page)).toBeVisible();
  expect(await count("tasks")).toBe(0);
});

test("the back button closes a confirmation first", async ({ page }) => {
  await seed({ title: "Bleibt", trashed: 1 });
  await open(page, "/tasks");
  await toTrash(page);

  for (const ask of [remove(page, "Bleibt"), emptyButton(page)]) {
    await ask.click();
    await expect(dialog(page)).toBeVisible();
    await page.goBack();
    await expect(dialog(page)).toBeHidden();
    await expect(page).toHaveURL("/trash");
    await expect(ask).toBeFocused();
  }
  await page.goBack();
  await expect(page).toHaveURL("/tasks");
  expect(await count("tasks")).toBe(1);
});

test("the task list and the trash show each other's changes without a reload", async ({
  page,
}) => {
  await seed({ title: "Hin" }, { title: "Her", trashed: 1 });
  // Both pages are rendered before anything changes.
  await open(page, "/trash");
  await toInbox(page);
  await expect(taskRow(page, "Hin")).toBeVisible();

  await taskRow(page, "Hin").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(notice(page, "„Hin“ liegt jetzt im Papierkorb.")).toBeVisible();
  await toTrash(page);
  await expect(entry(page, "Hin")).toBeVisible();

  await restore(page, "Her").click();
  await expect(notice(page, "„Her“ ist wieder im Eingang.")).toBeVisible();
  // One notification for both, so that they cannot cover each other.
  await expect(notice(page, "liegt jetzt im Papierkorb")).toHaveCount(0);
  await expect(button(page, "Hinweis schließen")).toHaveCount(1);
  await page.goBack();
  await expect(taskRow(page, "Her")).toBeVisible();
  await expect(taskRow(page, "Hin")).toHaveCount(0);
  await page.goForward();
  await expect.poll(() => titles(page)).toEqual(["Hin"]);
});

test("the route of the trash refuses other sites and missing sessions", async ({
  page,
  browser,
  baseURL,
}) => {
  await seed({ title: "Fremd", trashed: 1 });
  const data = { type: "empty", mark: "0".repeat(64), pages: 1 };
  const foreign = { Origin: "https://other.example.test" };
  const own = { Origin: baseURL! };

  expect((await page.request.post("/api/trash", { data, headers: foreign })).status()).toBe(403);
  expect((await page.request.post("/api/trash", { data: {}, headers: own })).status()).toBe(400);
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  expect((await context.request.get("/api/trash")).status()).toBe(401);
  expect((await context.request.post("/api/trash", { data, headers: own })).status()).toBe(401);
  await context.close();
  expect(await count("tasks")).toBe(1);
});

test("everything works by keyboard", async ({ page }) => {
  await seed({ title: "Erste", trashed: 2 }, { title: "Zweite", trashed: 1 });
  await open(page);
  const press = (key: string) => page.keyboard.press(key);
  /** Tabs until the element has the focus, and checks that the focus shows. */
  async function tabTo(target: Locator) {
    for (let step = 0; step < 30; step++) {
      if (await target.evaluate((element) => element === document.activeElement)) break;
      await press("Tab");
    }
    await expect(target).toBeFocused();
    await expect(target).toHaveCSS("outline-style", /solid|auto/);
  }

  await tabTo(restore(page, "Erste"));
  await press("Enter");
  await expect(restore(page, "Zweite")).toBeFocused();
  await tabTo(remove(page, "Zweite"));
  await press("Enter");
  await expect(cancel(page)).toBeFocused();
  await press("Enter");
  await expect(remove(page, "Zweite")).toBeFocused();
  await press("Enter");
  await tabTo(confirm(page));
  await press("Enter");
  await expect(heading(page, "Papierkorb")).toBeFocused();
  expect(await count("tasks")).toBe(1);
});

test("the trash works in English", async ({ page }) => {
  await query("update users set locale = 'en'");
  await seed({ title: "Old plan", trashed: 1 });
  await open(page);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Trash");
  await expect(page.getByRole("main")).toContainText("Deleted 4 Mar 2030, 10:01 · Was in the Inbox");
  await button(page, "Empty trash").click();
  await expect(dialog(page)).toContainText("0 projects and 1 task.");
  await expect(dialog(page)).toContainText("This cannot be undone.");
  await button(dialog(page), "Cancel").click();
  await button(page, "Restore: Old plan").click();
  await expect(notice(page, "“Old plan” is in the Inbox again.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "The trash is empty" })).toBeVisible();
});

test("there is a loading state and an error state", async ({ page }) => {
  // From a page with a link that is visible on every screen from the start, so
  // that the loading state has been prepared before the click.
  await open(page, "/tasks/projects/none");
  let release = () => {};
  const wait = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/trash(\?|$)/, async (route) => {
    const headers = route.request().headers();
    if (headers.rsc && !headers["next-router-prefetch"]) await wait;
    await route.fallback();
  });
  await page.getByRole("link", { name: "Zum Papierkorb" }).click();
  await expect(announced(page, "Wird geladen")).toBeAttached();
  release();
  await expect(emptyState(page)).toBeVisible();
  await page.unrouteAll({ behavior: "wait" });

  // A request of the page may still be reading.
  await page.waitForLoadState("networkidle");
  await expect(() => query("alter table projects rename to projects_away")).toPass();
  try {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Etwas ist schiefgelaufen" })).toBeVisible();
  } finally {
    await query("alter table projects_away rename to projects");
  }
  await button(page, "Erneut versuchen").click();
  await expect(emptyState(page)).toBeVisible();
});

for (const theme of ["light", "dark"]) {
  test(`the trash and its confirmations are accessible in the ${theme} theme`, async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: "daymo-theme", value: theme, url: baseURL }]);
    await open(page);
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);

    await household();
    await seed({ title: "Ein-sehr-langes-Wort-ohne-Leerzeichen".repeat(5), trashed: 1 });
    await open(page);
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);

    await remove(page, "Haushalt").click();
    await expect(dialog(page)).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);
    await cancel(page).click();

    await emptyButton(page).click();
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);
    await cancel(page).click();

    await restore(page, "Einkaufen").click();
    await expect(notice(page, "ist wieder im Eingang")).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
}

/** The requests to the routes of the app that the page sends while on the login. */
function requestsOnLogin(page: Page) {
  const sent: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/") && new URL(page.url()).pathname === "/login") {
      sent.push(pathname);
    }
  });
  return sent;
}

test("a restore on its way survives the login, and nothing is sent or shown there", async ({
  page,
  context,
}) => {
  await seed({ title: "Erste", trashed: 2 }, { title: "Zweite", trashed: 1 });
  await open(page);
  const held = await holdChanges(page);
  await restore(page, "Erste").click();
  await restore(page, "Zweite").click();
  await held.arrived();
  await context.clearCookies();
  await nav(page, "Kalender").click();
  await expect(page).toHaveURL(/\/login\?/);
  const sent = requestsOnLogin(page);

  await held.release();
  // The queued restore is not sent, and coming back online loads nothing.
  await expect
    .poll(() =>
      page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }))),
    )
    .toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForLoadState("networkidle");
  expect(sent).toEqual([]);
  await expect(notice(page, "„Erste“")).toHaveCount(0);

  await submitLogin(page);
  await expect(notice(page, "„Erste“ wurde nicht wiederhergestellt")).toContainText("„Zweite“");
  expect(await count("tasks where deleted_at is not null")).toBe(2);
});

test("a confirmation is hidden on the login and there again afterwards", async ({
  page,
  context,
}) => {
  await seed({ title: "Gefragt", trashed: 1 });
  await open(page);
  await remove(page, "Gefragt").click();
  await expect(dialog(page)).toBeVisible();
  await context.clearCookies();

  // A dialog is modal, so the app has to lead to the login by itself.
  await page.evaluate(() =>
    (window as unknown as { next: { router: { push(path: string): void } } }).next.router.push(
      "/calendar",
    ),
  );
  await expect(page).toHaveURL(/\/login/);
  await expect(dialog(page)).toBeHidden();

  await submitLogin(page);
  await expect(dialog(page)).toContainText("„Gefragt“");
  await confirm(page).click();
  await expect(notice(page, "„Gefragt“ wurde endgültig gelöscht.")).toBeVisible();
  expect(await isDeleted("Gefragt")).toBe(true);
});

test("an error about an entry goes away when a later change of it succeeds", async ({ page }) => {
  await seed({ title: "Nochmal", trashed: 2 }, { title: "Kaputt", trashed: 1 });
  await open(page);
  await page.route(changes, async (route) => {
    if (!isChange(route)) return route.fallback();
    await route.abort("internetdisconnected");
  });
  await restore(page, "Nochmal").click();
  await restore(page, "Kaputt").click();
  await expect(notice(page, "„Kaputt“")).toContainText("„Nochmal“");
  await page.unrouteAll({ behavior: "wait" });

  await restore(page, "Nochmal").click();

  await expect(notice(page, "„Nochmal“")).toHaveCount(0);
  await expect(notice(page, "„Kaputt“")).toBeVisible();
});

const waiting = (page: Page) =>
  dialog(page).getByRole("alert").filter({ hasText: "noch nicht bestätigt" });

for (const failure of ["an error", "no answer", "an abort"] as const) {
  test(`emptying cannot take an entry whose restore ends in ${failure}`, async ({ page }) => {
    await page.clock.install();
    await seed({ title: "Zurückgeholt", trashed: 2 }, { title: "Rest", trashed: 1 });
    await open(page);
    const held: Route[] = [];
    await page.route(changes, async (route) => {
      if (!isChange(route)) return route.fallback();
      held.push(route);
    });
    // The list cannot be read again either, until the test lets it.
    await stopLoading(page);

    await restore(page, "Zurückgeholt").click();
    await expect.poll(() => held.length).toBe(1);
    await emptyButton(page).click();
    await expect(waiting(page)).toBeVisible();
    await expect(confirm(page)).toHaveAttribute("aria-disabled", "true");
    await confirm(page).click({ force: true });

    if (failure === "an error") await held[0]!.fulfill({ status: 500 });
    if (failure === "an abort") await held[0]!.abort("connectionreset");
    if (failure === "no answer") await page.clock.fastForward(11_000);
    // Unknown, so still blocked.
    await expect(notice(page, "vielleicht nicht wiederhergestellt")).toBeVisible();
    await expect(waiting(page)).toBeVisible();
    await confirm(page).click({ force: true });
    expect(held).toHaveLength(1);

    // Once the list is read, the question is about what it shows.
    await page.unroute("**/api/trash?*");
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(waiting(page)).toHaveCount(0);
    await expect(entry(page, "Zurückgeholt")).toBeAttached();

    // Lifting the block is not enough for the click that was waiting.
    await expect(changed(page)).toContainText("2 Aufgaben");
    await expect(changed(page)).toContainText("„Zurückgeholt“ wurde nicht wiederhergestellt");
    await expect(confirm(page)).toHaveAttribute("aria-disabled", "true");
    await confirm(page).click({ force: true });
    await page.waitForLoadState("networkidle");
    expect(held).toHaveLength(1);
    expect(await count("tasks")).toBe(2);
  });
}

const changed = (page: Page) =>
  dialog(page).getByRole("alert").filter({ hasText: "hat sich geändert" });
const accept = (page: Page) => button(dialog(page), "Neuen Inhalt bestätigen");
const readAgain = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new Event("online")));

test("what appears while the question is open needs a new confirmation", async ({ page }) => {
  await seed({ title: "Gesehen", trashed: 2 });
  await open(page);
  await emptyButton(page).click();
  await expect(dialog(page)).toContainText("1 Aufgabe");

  await seed({ title: "Neu dazu", trashed: 1 });
  await readAgain(page);

  await expect(changed(page)).toContainText("2 Aufgaben");
  await confirm(page).click({ force: true });
  await page.waitForLoadState("networkidle");
  expect(await count("tasks")).toBe(2);

  await accept(page).click();
  await expect(accept(page)).toHaveAttribute("aria-disabled", "true");
  await confirm(page).click();
  await expect(notice(page, "Der Papierkorb wurde geleert.")).toBeVisible();
  expect(await count("tasks")).toBe(0);
});

test("more going along with an entry needs a new confirmation", async ({ page }) => {
  await seed({ title: "Eltern", trashed: 2 });
  await open(page);
  await remove(page, "Eltern").click();

  await seed({ title: "Kind", parent: "Eltern", trashed: 1, with: "Eltern" });
  await readAgain(page);

  await expect(changed(page)).toContainText("„Eltern“ hat sich geändert");
  await confirm(page).click({ force: true });
  await page.waitForLoadState("networkidle");
  expect(await count("tasks")).toBe(2);
  await accept(page).click();
  await confirm(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => count("tasks")).toBe(0);
});

test("a blocked question is read again when the window gets the focus", async ({ page }) => {
  await seed({ title: "Unklar", trashed: 1 });
  await open(page);
  await page.route(changes, async (route) => {
    if (!isChange(route)) return route.fallback();
    await route.abort("connectionreset");
  });
  // As with a session that has ended: the reading gives up.
  await page.route("**/api/trash?*", (route) => route.fulfill({ status: 401 }));
  await restore(page, "Unklar").click();
  await emptyButton(page).click();
  await expect(waiting(page)).toBeVisible();
  await page.waitForLoadState("networkidle");

  // Signed in again in another tab.
  await page.unroute("**/api/trash?*");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));

  await expect(waiting(page)).toHaveCount(0);
});

/** The history entry of the dialog that was opened last. */
const dialogMarker = (page: Page) =>
  page.evaluate(
    () => (window.history.state as { daymoDialogTop?: string }).daymoDialogTop ?? null,
  );
/** Waits for the history to reach the entry, after the app has moved in it itself. */
const atMarker = (page: Page, marker: string | null) =>
  expect.poll(() => dialogMarker(page)).toBe(marker);

async function reloadWithDialog(page: Page) {
  await seed({ title: "Alt", trashed: 1 });
  await open(page, "/tasks");
  await toTrash(page);
  await remove(page, "Alt").click();
  await expect.poll(() => dialogMarker(page)).not.toBeNull();
  await page.reload();
  await page.waitForLoadState("networkidle");
}

/** Opens the dialog and waits for its history entry. */
async function ask(page: Page, opener: Locator) {
  const before = await dialogMarker(page);
  await opener.click();
  await expect.poll(() => dialogMarker(page)).not.toBe(before);
  return before;
}

async function backCloses(page: Page) {
  await page.goBack();
  await expect(dialog(page)).toBeHidden();
  await expect(page).toHaveURL("/trash");
}

test("back closes a dialog opened after a reload with one open", async ({ page }) => {
  await reloadWithDialog(page);
  await ask(page, remove(page, "Alt"));
  await backCloses(page);
});

test("after a reload, a cancelled dialog leaves back working", async ({ page }) => {
  await reloadWithDialog(page);
  const before = await ask(page, remove(page, "Alt"));
  await cancel(page).click();
  await atMarker(page, before);
  await ask(page, emptyButton(page));
  await backCloses(page);
});

test("back works after going forward to the entry of a closed dialog", async ({ page }) => {
  await seed({ title: "Alt", trashed: 1 });
  await open(page, "/tasks");
  await toTrash(page);
  const before = await ask(page, remove(page, "Alt"));
  const old = await dialogMarker(page);
  await cancel(page).click();
  await atMarker(page, before);

  await page.goForward();
  await atMarker(page, old);
  await expect(dialog(page)).toBeHidden();
  await ask(page, emptyButton(page));
  await backCloses(page);
});

test("after a successful restore, emptying deletes the rest", async ({ page }) => {
  await seed({ title: "Behalten", trashed: 2 }, { title: "Weg", trashed: 1 });
  await open(page);
  const held = await holdChanges(page);

  await restore(page, "Behalten").click();
  await held.arrived();
  await emptyButton(page).click();
  await expect(waiting(page)).toBeVisible();
  await held.release();

  await expect(waiting(page)).toHaveCount(0);
  await expect(dialog(page)).toContainText("1 Aufgabe");
  await confirm(page).click();
  await expect(notice(page, "Der Papierkorb wurde geleert.")).toBeVisible();
  await expect.poll(() => query("select title from tasks")).toEqual([{ title: "Behalten" }]);
});

for (const which of ["its entry", "the whole trash"] as const) {
  test(`a waiting deletion of ${which} is not sent after a restore`, async ({ page }) => {
    await seed(
      { title: "Offen" },
      { title: "Doch nicht", trashed: 2 },
      { title: "Rest", trashed: 1 },
    );
    await open(page, "/tasks");
    const tasks: Route[] = [];
    await page.route("**/api/tasks", async (route) => {
      if (!isChange(route)) return route.fallback();
      tasks.push(route);
    });
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.url().endsWith("/api/trash") && request.method() === "POST") {
        sent.push((request.postDataJSON() as { type: string }).type);
      }
    });

    // A change of the task list that the deletion has to wait for.
    await page.getByRole("checkbox", { name: "Erledigt: Offen" }).click();
    await expect.poll(() => tasks.length).toBe(1);
    await toTrash(page);
    await (which === "its entry" ? remove(page, "Doch nicht") : emptyButton(page)).click();
    await confirm(page).click();
    await cancel(page).click();
    await restore(page, "Doch nicht").click();
    await tasks[0]!.continue();

    await expect(notice(page, "Nichts wurde gelöscht: Du hast inzwischen")).toBeVisible();
    await expect.poll(() => count("tasks where deleted_at is not null")).toBe(1);
    expect(await count("tasks")).toBe(3);
    expect(sent).toEqual(["restore"]);
    // It stays after the restore has succeeded.
    await expect(entry(page, "Doch nicht")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    await expect(notice(page, "Nichts wurde gelöscht: Du hast inzwischen")).toBeVisible();
  });
}

test("a lost answer is settled in a list that is loaded in part", async ({ page }) => {
  await query(
    `insert into tasks (title, position, deleted_at)
     select 'Alt ' || n, n, timestamptz '2030-03-01 00:00Z' + n * interval '1 minute'
     from generate_series(1, 60) n`,
  );
  await open(page);
  await loseAnswer(page);

  await remove(page, "Alt 60").click();
  await confirm(page).click();

  await expect(notice(page, "„Alt 60“ ist nicht mehr im Papierkorb.")).toBeVisible();
  await expect(dialog(page)).toBeHidden();
});

test("back closes only the dialog on top", async ({ page }) => {
  await seed({ title: "Gefragt", trashed: 1 });
  await open(page, "/tasks");
  const tasks: Route[] = [];
  await page.route("**/api/tasks", async (route) => {
    if (!isChange(route)) return route.fallback();
    tasks.push(route);
  });
  await button(page, "Neue Aufgabe").click();
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Schwebt");
  await button(dialog(page), "Speichern").click();
  await button(dialog(page), "Schließen").click();
  await toTrash(page);
  await ask(page, remove(page, "Gefragt"));
  const question = await dialogMarker(page);

  // The save fails, and its dialog comes back on top of the question.
  await expect.poll(() => tasks.length).toBe(1);
  await tasks[0]!.abort("internetdisconnected");
  await expect(page.locator("dialog[open]")).toHaveCount(2);

  // It asks about the input first, and stays.
  await expect.poll(() => dialogMarker(page)).not.toBe(question);
  await page.goBack();
  await expect(button(page, "Verwerfen")).toBeVisible();
  // It gets a new entry, as it stays open.
  await expect.poll(() => dialogMarker(page)).not.toBe(question);
  await expect(page.locator("dialog[open]")).toHaveCount(2);
  await button(page, "Verwerfen").click();
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await expect(dialog(page)).toContainText("„Gefragt“");
  await atMarker(page, question);

  await page.goBack();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(page).toHaveURL("/trash");
  await page.goBack();
  await expect(page).toHaveURL("/tasks");
});
