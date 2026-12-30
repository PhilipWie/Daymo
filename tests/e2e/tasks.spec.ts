// The task list and dialog. Every test starts with an empty list, so these run
// one after the other, see `playwright.config.ts`. Dates are far in the past or
// the future, or the clock of the browser is set, so that the day of the run
// does not matter.
import AxeBuilder from "@axe-core/playwright";

import { query } from "./support/database";
import { expect, test, type Locator, type Page, type Route } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

test.beforeEach(async () => {
  await query("truncate tasks, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
});
test.afterAll(async () => {
  await query("truncate tasks, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
});

type Seed = {
  title: string;
  notes?: string;
  priority?: string;
  date?: string;
  time?: string;
  completed?: boolean;
};

const literal = (value: string | undefined) =>
  value === undefined ? "null" : `'${value.replaceAll("'", "''")}'`;

let seeded = 0;
async function seed(...items: Seed[]) {
  for (const item of items) {
    await query(
      `insert into tasks (title, notes, priority, due_date, due_time, status, completed_at, position)
       values (${literal(item.title)}, ${literal(item.notes ?? "")}, ${literal(item.priority ?? "none")},
         ${literal(item.date)}, ${literal(item.time)}, '${item.completed ? "completed" : "open"}',
         ${item.completed ? "now()" : "null"}, ${++seeded})`,
    );
  }
}

const stored = (title: string) =>
  query(
    `select title, notes, priority, status, due_date::text as date, due_time::text as time,
       deleted_at is not null as trashed, version
     from tasks where title = ${literal(title)}`,
  );
const one = async (title: string) => (await stored(title))[0];

/** Changes a task as another device would. */
const elsewhere = (title: string, set: string) =>
  query(`update tasks set ${set} where title = ${literal(title)}`);

async function open(page: Page, path = "/tasks") {
  await page.goto(path);
  // Without hydration the buttons do nothing yet.
  await page.waitForLoadState("networkidle");
}

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
const addButton = (page: Page) => button(page, "Neue Aufgabe");
const dialog = (page: Page) => page.getByRole("dialog");
const openList = (page: Page) => page.getByRole("list", { name: "Offene Aufgaben" });
const completedList = (page: Page) => page.getByRole("list", { name: "Erledigte Aufgaben" });
const checkbox = (page: Page, title: string) =>
  page.getByRole("checkbox", { name: `Erledigt: ${title}`, exact: true });
const item = (page: Page, title: string) =>
  page.getByRole("main").getByRole("listitem").filter({ hasText: title });
const completedToggle = (page: Page) => page.locator("summary");
const field = (page: Page, label: string) => dialog(page).getByLabel(label, { exact: true });
const save = (page: Page) => button(dialog(page), "Speichern");
const failure = (page: Page) => dialog(page).getByRole("alert");
const titles = (list: Locator) => list.locator("[data-title]").allTextContents();
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const announced = (page: Page, text: string) =>
  page.getByRole("status").filter({ hasText: text });

/** Holds back the server actions of the page, until the test lets them go. */
async function holdActions(page: Page) {
  const held: Route[] = [];
  let holding = true;
  await page.route("**/tasks", async (route) => {
    if (!route.request().headers()["next-action"] || !holding) return route.fallback();
    held.push(route);
  });
  const next = async () => {
    await expect.poll(() => held.length).toBeGreaterThan(0);
    return held.shift()!;
  };
  return {
    /** The next request fails as without a network. */
    fail: async () => (await next()).abort("internetdisconnected"),
    pass: async () => (await next()).continue(),
    /** Lets everything through from now on. */
    async release() {
      holding = false;
      for (const route of held.splice(0)) await route.continue();
    },
  };
}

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
    const small = [
      ...scope.querySelectorAll<HTMLElement>("button, input, select, textarea, summary"),
    ]
      .filter((element) => element.checkVisibility() && element.getAttribute("type") !== "hidden")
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

test("a task can be created with all its fields", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("heading", { name: "Noch keine Aufgaben" })).toBeVisible();

  await addButton(page).click();
  await expect(field(page, "Titel")).toBeFocused();
  await field(page, "Titel").fill("  Blumen gießen ");
  await field(page, "Notizen").fill("Auch auf dem Balkon\nund im Flur");
  await field(page, "Priorität").selectOption({ label: "Hoch" });
  await field(page, "Fällig am").fill("2999-03-04");
  await field(page, "Uhrzeit").fill("08:30");
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect(addButton(page)).toBeFocused();
  await expect(announced(page, "Aufgabe „Blumen gießen“ angelegt")).toBeAttached();
  await expect(item(page, "Blumen gießen")).toContainText("Hohe Priorität");
  await expect(item(page, "Blumen gießen")).toContainText("Fällig am 04.03.2999 um 08:30");
  await expect(checkbox(page, "Blumen gießen")).not.toHaveAttribute("aria-disabled");
  expect(await one("Blumen gießen")).toMatchObject({
    notes: "Auch auf dem Balkon\nund im Flur",
    priority: "high",
    date: "2999-03-04",
    time: "08:30:00",
  });
  await page.reload();
  await expect(item(page, "Blumen gießen")).toBeVisible();
});

test("a task can be edited, and removing the date removes the time", async ({ page }) => {
  await seed({ title: "Alt", notes: "Notiz", date: "2999-01-02", time: "10:00" });
  await open(page);

  await button(page, "Alt").click();
  await expect(field(page, "Titel")).toHaveValue("Alt");
  await expect(field(page, "Notizen")).toHaveValue("Notiz");
  await expect(field(page, "Uhrzeit")).toHaveValue("10:00");
  await field(page, "Titel").fill("Neu");
  // Emptying the field itself takes the time with it, too.
  await field(page, "Fällig am").fill("");
  await field(page, "Fällig am").blur();
  await expect(field(page, "Uhrzeit")).toHaveValue("");
  await field(page, "Fällig am").fill("2999-01-02");
  await field(page, "Uhrzeit").fill("10:00");
  await button(dialog(page), "Datum entfernen").click();
  await expect(field(page, "Uhrzeit")).toHaveValue("");
  await expect(field(page, "Fällig am")).toBeFocused();
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Neu")).toBeFocused();
  await expect(item(page, "Neu")).not.toContainText("Fällig");
  expect(await one("Neu")).toMatchObject({ notes: "Notiz", date: null, time: null });
});

test("unusable input is explained at its field", async ({ page }) => {
  await open(page);
  await addButton(page).click();

  await save(page).click();
  await expect(field(page, "Titel")).toHaveAccessibleDescription("Gib einen Titel ein.");
  await expect(field(page, "Titel")).toBeFocused();

  await field(page, "Titel").fill("Nur eine Uhrzeit");
  await field(page, "Uhrzeit").fill("12:00");
  await save(page).click();
  await expect(field(page, "Uhrzeit")).toHaveAccessibleDescription(
    "Für eine Uhrzeit braucht es ein Datum.",
  );
  expect(await query("select * from tasks")).toEqual([]);
});

test("tasks are completed and reopened in one step", async ({ page }) => {
  await seed({ title: "Eins" }, { title: "Zwei" }, { title: "Drei" });
  await open(page);

  await checkbox(page, "Zwei").click();
  await expect(checkbox(page, "Drei")).toBeFocused();
  await expect(completedToggle(page)).toHaveText("Erledigt (1)");
  await expect(completedList(page)).toBeHidden();
  await expect(announced(page, "Aufgabe „Zwei“ erledigt")).toBeAttached();
  await expect.poll(async () => (await one("Zwei")).status).toBe("completed");

  await checkbox(page, "Drei").click();
  await expect(checkbox(page, "Eins")).toBeFocused();
  await completedToggle(page).click();
  await expect.poll(() => titles(completedList(page))).toEqual(["Drei", "Zwei"]);
  await expect(checkbox(page, "Zwei")).toHaveAttribute("aria-checked", "true");

  await checkbox(page, "Zwei").click();
  await expect(checkbox(page, "Drei")).toBeFocused();
  await expect.poll(() => titles(openList(page))).toEqual(["Eins", "Zwei"]);
  await expect.poll(async () => (await one("Zwei")).status).toBe("open");

  await checkbox(page, "Eins").click();
  await checkbox(page, "Zwei").click();
  await expect(page.getByText("Alles erledigt.")).toBeVisible();
  await expect(completedToggle(page)).toBeFocused();
});

test("a task can be moved to the trash", async ({ page }) => {
  await seed({ title: "Bleibt" }, { title: "Weg" }, { title: "Auch da" });
  await open(page);

  await button(page, "Weg").click();
  await button(dialog(page), "In den Papierkorb").click();

  await expect(dialog(page)).toBeHidden();
  await expect(item(page, "Weg")).toBeHidden();
  await expect(button(page, "Auch da")).toBeFocused();
  await expect(notice(page, "„Weg“ liegt jetzt im Papierkorb.")).toBeVisible();
  expect((await one("Weg")).trashed).toBe(true);
});

test("overdue tasks are marked with words, by the time zone of the settings", async ({
  page,
}) => {
  await seed(
    { title: "Lange her", date: "2001-01-01" },
    { title: "Weit weg", date: "2999-01-01" },
    { title: "Am Zehnten", date: "2030-05-10" },
    { title: "Um zwei", date: "2030-05-10", time: "14:00" },
    { title: "Fertig", date: "2001-01-01", completed: true },
  );
  // 01:00 on 11 May in Kiritimati, 00:00 on 10 May in Pago Pago.
  await page.clock.install({ time: new Date("2030-05-10T11:00:00Z") });
  await query("update users set timezone = 'Pacific/Kiritimati'");
  await open(page);

  await expect(item(page, "Lange her")).toContainText("Überfällig seit 01.01.2001");
  await expect(item(page, "Lange her").locator("svg.lucide-circle-alert")).toBeVisible();
  await expect(item(page, "Weit weg")).not.toContainText("Überfällig");
  await expect(item(page, "Am Zehnten")).toContainText("Überfällig seit 10.05.2030");
  await expect(item(page, "Um zwei")).toContainText("Überfällig seit 10.05.2030, 14:00");
  await completedToggle(page).click();
  await expect(item(page, "Fertig")).not.toContainText("Überfällig");

  await query("update users set timezone = 'Pacific/Pago_Pago'");
  await open(page);
  await expect(item(page, "Am Zehnten")).toContainText("Fällig am 10.05.2030");
  await expect(item(page, "Am Zehnten")).not.toContainText("Überfällig");
  await expect(item(page, "Um zwei")).not.toContainText("Überfällig");
});

test("a tab that stays open notices midnight and due times", async ({ page }) => {
  await seed(
    { title: "Heute", date: "2030-05-10" },
    { title: "Spät", date: "2030-05-10", time: "23:59" },
  );
  // 23:58 in Berlin.
  await page.clock.install({ time: new Date("2030-05-10T21:58:00Z") });
  await open(page);
  await expect(item(page, "Heute")).toContainText("Fällig am");
  await expect(item(page, "Spät")).toContainText("Fällig am");

  await page.clock.fastForward("03:00");

  await expect(item(page, "Heute")).toContainText("Überfällig");
  await expect(item(page, "Spät")).toContainText("Überfällig");
});

test("completing and reopening show at once and roll back when they fail", async ({ page }) => {
  await seed({ title: "Wackelt" }, { title: "Fertig", completed: true });
  await open(page);
  await completedToggle(page).click();
  const actions = await holdActions(page);

  await checkbox(page, "Wackelt").click();
  await expect.poll(() => titles(completedList(page))).toEqual(["Wackelt", "Fertig"]);
  await expect(openList(page)).toBeHidden();
  await actions.fail();

  await expect.poll(() => titles(openList(page))).toEqual(["Wackelt"]);
  await expect(completedToggle(page)).toHaveText("Erledigt (1)");
  await expect(notice(page, /„Wackelt“ wurde nicht gespeichert: Daymo hat nicht/)).toBeVisible();

  await checkbox(page, "Fertig").click();
  await expect.poll(() => titles(openList(page))).toEqual(["Wackelt", "Fertig"]);
  await actions.fail();
  await expect.poll(() => titles(openList(page))).toEqual(["Wackelt"]);
  await expect(notice(page, /„Fertig“ wurde nicht gespeichert/)).toBeVisible();
  expect((await one("Fertig")).status).toBe("completed");
});

test("a failed create, edit or trash is undone and keeps the input", async ({ page }) => {
  await seed({ title: "Stabil" });
  await open(page);
  const actions = await holdActions(page);
  // Behind the dialog the list is out of reach for roles.
  const listed = page.locator("[data-title]");

  await addButton(page).click();
  await field(page, "Titel").fill("Flüchtig");
  await save(page).click();
  await expect(listed).toHaveText(["Stabil", "Flüchtig"]);
  await actions.fail();
  await expect(listed).toHaveText(["Stabil"]);
  await expect(field(page, "Titel")).toHaveValue("Flüchtig");
  await expect(failure(page)).toContainText("„Flüchtig“ wurde nicht gespeichert: Daymo hat nicht");

  // Closing while it is saved: the input comes back.
  await save(page).click();
  await button(dialog(page), "Schließen").click();
  await expect(dialog(page)).toBeHidden();
  await expect(listed).toHaveText(["Stabil", "Flüchtig"]);
  await actions.fail();
  await expect(field(page, "Titel")).toHaveValue("Flüchtig");
  await button(dialog(page), "Schließen").click();
  await button(dialog(page), "Verwerfen").click();

  await button(page, "Stabil").click();
  await field(page, "Titel").fill("Geändert");
  await save(page).click();
  await expect(listed).toHaveText(["Geändert"]);
  await actions.fail();
  await expect(listed).toHaveText(["Stabil"]);
  await expect(field(page, "Titel")).toHaveValue("Geändert");
  await button(dialog(page), "Schließen").click();
  await button(dialog(page), "Verwerfen").click();

  await button(page, "Stabil").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(listed).toHaveCount(0);
  await actions.fail();
  await expect(listed).toHaveText(["Stabil"]);
  await expect(dialog(page)).toBeVisible();
  await expect(failure(page)).toContainText("„Stabil“ wurde nicht gespeichert");
  expect(await query("select title, deleted_at, version from tasks")).toEqual([
    { title: "Stabil", deleted_at: null, version: 1 },
  ]);
});

test("a change that arrived although its answer got lost shows up", async ({ page }) => {
  await seed({ title: "Angekommen" });
  await open(page);
  let lost = false;
  await page.route("**/tasks", async (route) => {
    if (lost || !route.request().headers()["next-action"]) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });

  await checkbox(page, "Angekommen").click();

  await expect(notice(page, /„Angekommen“ wurde nicht gespeichert/)).toBeVisible();
  await expect(completedToggle(page)).toHaveText("Erledigt (1)");
});

test("an ended session rolls back and keeps the page", async ({ page, context }) => {
  await seed({ title: "Gesperrt" });
  await open(page);
  await addButton(page).click();
  await field(page, "Titel").fill("Ungespeichert");
  await context.clearCookies();

  await save(page).click();

  await expect(failure(page)).toContainText("Deine Sitzung ist abgelaufen");
  await expect(field(page, "Titel")).toHaveValue("Ungespeichert");
  await expect(page).toHaveURL("/tasks");
  await button(dialog(page), "Schließen").click();
  await button(dialog(page), "Verwerfen").click();
  await checkbox(page, "Gesperrt").click();
  await expect(notice(page, /„Gesperrt“ wurde nicht gespeichert: Deine Sitzung/)).toBeVisible();
  await expect(checkbox(page, "Gesperrt")).toHaveAttribute("aria-checked", "false");
  expect(await query("select title, status from tasks")).toEqual([
    { title: "Gesperrt", status: "open" },
  ]);
});

test("quick clicks and changes in flight end as on the server", async ({ page }) => {
  await seed({ title: "Hin und her" });
  await open(page);
  const actions = await holdActions(page);

  await checkbox(page, "Hin und her").click();
  await completedToggle(page).click();
  for (let click = 0; click < 4; click++) await checkbox(page, "Hin und her").click();
  // Editing right after the page's own changes is no conflict.
  await button(page, "Hin und her").click();
  await field(page, "Titel").fill("Umbenannt");
  await save(page).click();
  await button(dialog(page), "Schließen").click();
  // Two new tasks while everything is still on its way.
  for (const title of ["Erste", "Zweite"]) {
    await addButton(page).click();
    await field(page, "Titel").fill(title);
    await save(page).click();
    await button(dialog(page), "Schließen").click();
  }
  await expect.poll(() => titles(openList(page))).toEqual(["Erste", "Zweite"]);
  await expect.poll(() => titles(completedList(page))).toEqual(["Umbenannt"]);
  await expect(checkbox(page, "Erste")).toHaveAttribute("aria-disabled", "true");

  await actions.release();

  await expect(checkbox(page, "Erste")).not.toHaveAttribute("aria-disabled");
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => titles(openList(page))).toEqual(["Erste", "Zweite"]);
  await expect.poll(() => titles(completedList(page))).toEqual(["Umbenannt"]);
  expect((await one("Umbenannt")).status).toBe("completed");
  expect(await query("select count(*)::int as count from tasks")).toEqual([{ count: 3 }]);
});

test("a change elsewhere is shown and not overwritten silently", async ({ page, browser }) => {
  await seed({ title: "Geteilt", notes: "alt", date: "2999-01-02" });
  await open(page);
  await button(page, "Geteilt").click();
  await field(page, "Titel").fill("Meine Fassung");

  // Another device.
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  const other = await context.newPage();
  await open(other, new URL("/tasks", page.url()).href);
  await button(other, "Geteilt").click();
  await field(other, "Titel").fill("Andere Fassung");
  await field(other, "Notizen").fill("von dort");
  await save(other).click();
  await expect(dialog(other)).toBeHidden();
  await context.close();

  await save(page).click();

  const conflict = dialog(page).getByRole("group", {
    name: "Diese Aufgabe wurde woanders geändert",
  });
  await expect(conflict).toBeFocused();
  await expect(conflict).toContainText("Andere Fassung");
  await expect(conflict).toContainText("von dort");
  await expect(field(page, "Titel")).toHaveValue("Meine Fassung");
  // What the user did not change shows what will stay.
  await expect(field(page, "Notizen")).toHaveValue("von dort");
  await expect(save(page)).toHaveCount(0);
  await field(page, "Titel").press("Enter");
  expect(await stored("Meine Fassung")).toEqual([]);
  expect(await violations(page)).toEqual([]);
  expect(await measure(page)).toEqual(fits);

  await button(conflict, "Meine trotzdem speichern").click();

  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Meine Fassung")).toBeVisible();
  expect(await one("Meine Fassung")).toMatchObject({ notes: "von dort", date: "2999-01-02" });
});

test("the new version can be taken over instead", async ({ page }) => {
  await seed({ title: "Vorher" });
  await open(page);
  await button(page, "Vorher").click();
  await field(page, "Titel").fill("Verworfen");
  await elsewhere("Vorher", "title = 'Nachher'");
  await save(page).click();

  await button(dialog(page), "Neue Version übernehmen").click();

  await expect(field(page, "Titel")).toHaveValue("Nachher");
  await expect(field(page, "Titel")).toBeFocused();
  await button(dialog(page), "Schließen").click();
  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Nachher")).toBeVisible();
  expect(await stored("Verworfen")).toEqual([]);
});

test("moving a changed task to the trash asks first", async ({ page }) => {
  await seed({ title: "Umstritten" });
  await open(page);
  await button(page, "Umstritten").click();
  await elsewhere("Umstritten", "notes = 'neu'");

  await button(dialog(page), "In den Papierkorb").click();

  await expect(dialog(page)).toContainText("noch nicht im Papierkorb");
  expect((await one("Umstritten")).trashed).toBe(false);
  await button(dialog(page), "Trotzdem in den Papierkorb").click();
  await expect(dialog(page)).toBeHidden();
  expect((await one("Umstritten")).trashed).toBe(true);
});

test("a task that is gone closes the dialog with an explanation", async ({ page }) => {
  await seed({ title: "Verschwunden" });
  await open(page);
  await button(page, "Verschwunden").click();
  await field(page, "Notizen").fill("zu spät");
  await elsewhere("Verschwunden", "deleted_at = now()");

  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect(notice(page, "„Verschwunden“ gibt es nicht mehr.")).toBeVisible();
  await expect(item(page, "Verschwunden")).toHaveCount(0);
});

test("unsaved input is not lost by accident", async ({ page }) => {
  await seed({ title: "Vorhanden" });
  await open(page);

  // Without input, Escape just closes.
  await button(page, "Vorhanden").click();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Vorhanden")).toBeFocused();

  await addButton(page).click();
  await field(page, "Titel").fill("Wichtig");
  // Outside the dialog.
  await page.mouse.click(5, 5);
  await expect(field(page, "Titel")).toHaveValue("Wichtig");

  await page.keyboard.press("Escape");
  await expect(dialog(page)).toContainText("Deine Eingaben verwerfen?");
  await expect(button(dialog(page), "Weiter bearbeiten")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).not.toContainText("verwerfen?");
  await expect(field(page, "Titel")).toBeFocused();
  for (let press = 0; press < 4; press++) await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeVisible();
  await expect(field(page, "Titel")).toHaveValue("Wichtig");

  await button(dialog(page), "Schließen").click();
  if (!(await button(dialog(page), "Verwerfen").isVisible())) {
    await button(dialog(page), "Schließen").click();
  }
  await button(dialog(page), "Verwerfen").click();
  await expect(dialog(page)).toBeHidden();
  await expect(addButton(page)).toBeFocused();
});

test("everything works by keyboard", async ({ page }) => {
  await open(page);
  const press = (key: string) => page.keyboard.press(key);
  /** Tabs until the element has the focus, and checks that the focus shows. */
  async function tabTo(target: Locator, key = "Tab") {
    for (let step = 0; step < 30; step++) {
      if (await target.evaluate((element) => element === document.activeElement)) break;
      await press(key);
    }
    await expect(target).toBeFocused();
    await expect(target).toHaveCSS("outline-style", /solid|auto/);
  }

  await tabTo(addButton(page));
  await press("Enter");
  await expect(field(page, "Titel")).toBeFocused();
  await page.keyboard.type("Per Tastatur");
  await tabTo(field(page, "Priorität"));
  await press("ArrowDown");
  await tabTo(save(page));
  await press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(addButton(page)).toBeFocused();
  await expect(checkbox(page, "Per Tastatur")).not.toHaveAttribute("aria-disabled");

  await tabTo(button(page, "Per Tastatur"));
  await press("Enter");
  await tabTo(field(page, "Titel"));
  await press("End");
  await page.keyboard.type(" geändert");
  await press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Per Tastatur geändert")).toBeFocused();

  await tabTo(checkbox(page, "Per Tastatur geändert"), "Shift+Tab");
  await press("Space");
  await expect(completedToggle(page)).toBeFocused();
  await press("Enter");
  await tabTo(checkbox(page, "Per Tastatur geändert"));
  await press("Space");
  await expect(checkbox(page, "Per Tastatur geändert")).toHaveAttribute("aria-checked", "false");
  await expect(checkbox(page, "Per Tastatur geändert")).toBeFocused();

  await tabTo(button(page, "Per Tastatur geändert"));
  await press("Enter");
  await tabTo(button(dialog(page), "In den Papierkorb"));
  await press("Enter");
  await expect(dialog(page)).toBeHidden();
  await expect(addButton(page)).toBeFocused();
  await expect.poll(async () => (await one("Per Tastatur geändert")).trashed).toBe(true);
});

test("the list and the dialog work in English", async ({ page }) => {
  await query("update users set locale = 'en'");
  await open(page);
  await expect(page.getByRole("heading", { name: "No tasks yet" })).toBeVisible();

  await button(page, "New task").click();
  await button(dialog(page), "Save").click();
  await expect(field(page, "Title")).toHaveAccessibleDescription("Enter a title.");
  await field(page, "Title").fill("Water plants");
  await field(page, "Priority").selectOption({ label: "Low" });
  await field(page, "Due date").fill("2001-01-01");
  await button(dialog(page), "Save").click();

  await expect(item(page, "Water plants")).toContainText("Low priority");
  await expect(item(page, "Water plants")).toContainText("Overdue since 1 Jan 2001");
  await page.getByRole("checkbox", { name: "Done: Water plants" }).click();
  await expect(completedToggle(page)).toHaveText("Completed (1)");
});

test("there is a loading state and an error state", async ({ page }) => {
  await open(page, "/");
  let release = () => {};
  const wait = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/tasks(\?|$)/, async (route) => {
    const headers = route.request().headers();
    if (headers.rsc && !headers["next-router-prefetch"]) await wait;
    await route.fallback();
  });
  await page.getByRole("link", { name: "Aufgaben" }).click();
  await expect(announced(page, "Wird geladen")).toBeAttached();
  release();
  await expect(addButton(page)).toBeVisible();
  await page.unrouteAll();

  // A request of the page may still be reading.
  await page.waitForLoadState("networkidle");
  await expect(() => query("alter table tasks rename to tasks_away")).toPass();
  try {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Etwas ist schiefgelaufen" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Hauptmenü" })).toBeVisible();
  } finally {
    await query("alter table tasks_away rename to tasks");
  }
  await button(page, "Erneut versuchen").click();
  await expect(addButton(page)).toBeVisible();
});

for (const theme of ["light", "dark"]) {
  test(`the list and dialog are accessible in the ${theme} theme`, async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: "daymo-theme", value: theme, url: baseURL }]);
    await seed(
      { title: "Überfällig", priority: "high", date: "2001-01-01", time: "09:00" },
      { title: "Ein-sehr-langes-Wort-ohne-Leerzeichen".repeat(5), priority: "low" },
      { title: "Fertig", completed: true },
    );
    await open(page);
    await completedToggle(page).click();
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);

    await button(page, "Überfällig").click();
    await expect(dialog(page)).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);

    await field(page, "Titel").fill("");
    await save(page).click();
    await page.keyboard.press("Escape");
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);
  });
}

test.describe("time zone", () => {
  test.use({ timezoneId: "Pacific/Auckland" });

  const select = (page: Page) => page.getByLabel("Zeitzone", { exact: true });
  const zone = async () => (await query("select timezone from users"))[0].timezone;

  test("can be chosen, and the browser's is suggested", async ({ page }) => {
    await open(page, "/settings");
    await expect(select(page)).toHaveValue("Europe/Berlin");

    await select(page).selectOption("America/New_York");
    await button(page, "Zeitzone speichern").click();
    await expect(announced(page, "Zeitzone gespeichert.")).toBeAttached();
    await expect(select(page)).toHaveValue("America/New_York");
    expect(await zone()).toBe("America/New_York");

    await expect(page.getByText("Dein Browser verwendet Pacific/Auckland.")).toBeVisible();
    await button(page, "Pacific/Auckland verwenden").click();
    await expect(select(page)).toHaveValue("Pacific/Auckland");
    await expect(page.getByText("Dein Browser verwendet")).toBeHidden();
    expect(await zone()).toBe("Pacific/Auckland");

    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);
  });

  test("can be chosen without JavaScript", async ({ browser, baseURL, storageState }) => {
    const context = await browser.newContext({ baseURL, storageState, javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("/settings");

    await select(page).selectOption("Asia/Tokyo");
    await button(page, "Zeitzone speichern").click();

    await expect(select(page)).toHaveValue("Asia/Tokyo");
    expect(await zone()).toBe("Asia/Tokyo");
    await context.close();
  });
});
