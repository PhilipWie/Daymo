// The trash. Every test starts with an empty database, so these run one after the
// other, see `playwright.config.ts`. The times of deletion are fixed.
import AxeBuilder from "@axe-core/playwright";

import { query } from "./support/database";
import { expect, test, type Locator, type Page } from "./support/test";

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
const back = (page: Page) => page.getByRole("link", { name: "Zu den Aufgaben" });
const emptyState = (page: Page) =>
  page.getByRole("heading", { name: "Der Papierkorb ist leer" });
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const announced = (page: Page, text: string | RegExp) =>
  page.getByRole("status").filter({ hasText: text });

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
  await page.getByRole("link", { name: "Papierkorb" }).click();

  await expect(page).toHaveURL("/trash");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Papierkorb");
  await expect.poll(() => titles(page)).toEqual(["Haushalt", "Einkaufen"]);
  await expect(entry(page, "Haushalt")).toContainText("Projekt · mit 2 Aufgaben");
  await expect(entry(page, "Einkaufen")).toContainText("Aufgabe · mit 2 Aufgaben");
  await expect(entry(page, "Einkaufen")).toContainText("War im Eingang");
  // In the time zone of the settings.
  await expect(entry(page, "Einkaufen")).toContainText("Gelöscht am 04.03.2030, 10:20");
  await query("update users set timezone = 'Asia/Tokyo'");
  await page.reload();
  await expect(entry(page, "Einkaufen")).toContainText("Gelöscht am 04.03.2030, 18:20");

  await back(page).click();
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
  await expect(back(page)).toBeFocused();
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
  await expect(back(page)).toBeFocused();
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
  await expect(back(page)).toBeFocused();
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
  await expect.poll(() => titles(page)).toEqual(["Geändert"]);
});

test("a failure and an ended session are explained and change nothing", async ({
  page,
  context,
}) => {
  await seed({ title: "Bleibt", trashed: 1 });
  await open(page);
  const abort = async () => {
    await page.route("**/trash", async (route) => {
      if (!route.request().headers()["next-action"]) return route.fallback();
      await route.abort("internetdisconnected");
    });
  };
  await abort();

  await restore(page, "Bleibt").click();
  await expect(notice(page, "„Bleibt“ wurde nicht wiederhergestellt: Daymo hat nicht")).toBeVisible();
  await expect(entry(page, "Bleibt")).toBeVisible();

  await remove(page, "Bleibt").click();
  await confirm(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Daymo hat nicht geantwortet.");
  await cancel(page).click();
  await page.unrouteAll({ behavior: "wait" });

  await context.clearCookies();
  await restore(page, "Bleibt").click();
  await expect(notice(page, "Deine Sitzung ist abgelaufen")).toBeVisible();
  await emptyButton(page).click();
  await confirm(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("Nichts wurde gelöscht: Deine Sitzung");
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
  await expect(back(page)).toBeFocused();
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
  await open(page, "/tasks");
  let release = () => {};
  const wait = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/trash(\?|$)/, async (route) => {
    const headers = route.request().headers();
    if (headers.rsc && !headers["next-router-prefetch"]) await wait;
    await route.fallback();
  });
  await page.getByRole("link", { name: "Papierkorb" }).click();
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
