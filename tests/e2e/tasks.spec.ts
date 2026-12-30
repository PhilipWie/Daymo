// The task list and dialog. Every test starts with an empty list, so these run
// one after the other, see `playwright.config.ts`. Dates are far in the past or
// the future, or the clock of the browser is set, so that the day of the run
// does not matter.
import AxeBuilder from "@axe-core/playwright";

import { query } from "./support/database";
import { logIn, submitLogin } from "./support/login";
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
const field = (page: Page, label: string) =>
  dialog(page).getByLabel(label, { exact: true }).and(page.locator("input, select, textarea"));
const save = (page: Page) => button(dialog(page), "Speichern");
const failure = (page: Page) => dialog(page).getByRole("alert");
const titles = (list: Locator) => list.locator("[data-title]").allTextContents();
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const announced = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

const changes = "**/api/tasks";
const isChange = (route: Route) => route.request().method() === "POST";

/**
 * Holds back the changes that the page sends, until the test lets them go.
 * Reading the list again is not held back.
 */
async function holdChanges(page: Page) {
  const held: Route[] = [];
  let holding = true;
  let count = 0;
  await page.route(changes, async (route) => {
    if (!isChange(route)) return route.fallback();
    count++;
    if (!holding) return route.fallback();
    held.push(route);
  });
  const next = async () => {
    await expect.poll(() => held.length).toBeGreaterThan(0);
    return held.shift()!;
  };
  return {
    /** How many changes the page has sent. */
    sent: () => count,
    /** The next request, to answer later. */
    next,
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

/** The next change arrives at the server, but its answer gets lost. */
async function loseAnswer(page: Page) {
  let lost = false;
  await page.route(changes, async (route) => {
    if (lost || !isChange(route)) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

/** Whether the browser would ask before closing the tab. */
const warnsOnClose = (page: Page) =>
  page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));

const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Hauptmenü" }).getByRole("link", { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });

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

test("the route of the list refuses other sites and missing sessions", async ({
  page,
  browser,
  baseURL,
}) => {
  const data = { type: "create", input: { title: "Fremd" } };
  const foreign = { Origin: "https://other.example.test" };
  expect((await page.request.post("/api/tasks", { data, headers: foreign })).status()).toBe(403);
  expect((await page.request.post("/api/tasks", { data })).status()).toBe(403);

  const bodies = [
    "not json",
    JSON.stringify({ ...data, extra: true }),
    JSON.stringify({ type: "delete" }),
    JSON.stringify({ type: "create", input: { title: "x".repeat(200_000) } }),
  ];
  for (const body of bodies) {
    const response = await page.request.post("/api/tasks", {
      data: Buffer.from(body),
      headers: { Origin: baseURL!, "Content-Type": "application/json" },
    });
    expect(response.status(), body.slice(0, 60)).toBe(400);
  }

  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const own = { Origin: baseURL! };
  expect((await context.request.get("/api/tasks")).status()).toBe(401);
  expect((await context.request.post("/api/tasks", { data, headers: own })).status()).toBe(401);
  await context.close();
  expect(await query("select * from tasks")).toEqual([]);
});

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
  await seed({
    title: "Alt",
    notes: "Notiz",
    date: "2999-01-02",
    time: "10:00",
  });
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
  expect(await one("Neu")).toMatchObject({
    notes: "Notiz",
    date: null,
    time: null,
  });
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

test("overdue tasks are marked with words, by the time zone of the settings", async ({ page }) => {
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
  const actions = await holdChanges(page);

  await checkbox(page, "Wackelt").click();
  await expect.poll(() => titles(completedList(page))).toEqual(["Wackelt", "Fertig"]);
  await expect(openList(page)).toBeHidden();
  await actions.fail();

  await expect.poll(() => titles(openList(page))).toEqual(["Wackelt"]);
  await expect(completedToggle(page)).toHaveText("Erledigt (1)");
  await expect(
    notice(page, /„Wackelt“ wurde vielleicht nicht gespeichert: Daymo ist nicht erreichbar/),
  ).toBeVisible();

  await checkbox(page, "Fertig").click();
  await expect.poll(() => titles(openList(page))).toEqual(["Wackelt", "Fertig"]);
  await actions.fail();
  await expect.poll(() => titles(openList(page))).toEqual(["Wackelt"]);
  await expect(notice(page, /„Fertig“ wurde vielleicht nicht gespeichert/)).toBeVisible();
  expect((await one("Fertig")).status).toBe("completed");
});

test("a failed create, edit or trash is undone and keeps the input", async ({ page }) => {
  await seed({ title: "Stabil" });
  await open(page);
  const actions = await holdChanges(page);
  // Behind the dialog the list is out of reach for roles.
  const listed = page.locator("[data-title]");

  await addButton(page).click();
  await field(page, "Titel").fill("Flüchtig");
  await save(page).click();
  await expect(listed).toHaveText(["Stabil", "Flüchtig"]);
  await actions.fail();
  await expect(listed).toHaveText(["Stabil"]);
  await expect(field(page, "Titel")).toHaveValue("Flüchtig");
  await expect(failure(page)).toContainText(
    "„Flüchtig“ wurde vielleicht nicht gespeichert: Daymo ist nicht",
  );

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
  await expect(failure(page)).toContainText("„Stabil“ wurde vielleicht nicht gespeichert");
  expect(await query("select title, deleted_at, version from tasks")).toEqual([
    { title: "Stabil", deleted_at: null, version: 1 },
  ]);
});

test("a change that arrived although its answer got lost shows up", async ({ page }) => {
  await seed({ title: "Angekommen" });
  await open(page);
  await loseAnswer(page);

  await checkbox(page, "Angekommen").click();

  await expect(notice(page, /„Angekommen“ wurde vielleicht nicht gespeichert/)).toBeVisible();
  await expect(completedToggle(page)).toHaveText("Erledigt (1)");
});

test("a request that never answers blocks neither navigation nor later changes", async ({
  page,
}) => {
  await seed({ title: "Hängt" }, { title: "Danach" });
  await page.clock.install();
  await open(page);
  const held = await holdChanges(page);

  await checkbox(page, "Hängt").click();
  await checkbox(page, "Danach").click();
  const first = await held.next();
  expect(await warnsOnClose(page)).toBe(true);

  await nav(page, "Kalender").click();
  await expect(heading(page, "Kalender")).toBeVisible();
  await nav(page, "Aufgaben").click();
  await expect(heading(page, "Aufgaben")).toBeVisible();
  // Both still show as done, and only the first one was sent.
  await expect(completedToggle(page)).toHaveText("Erledigt (2)");
  expect(held.sent()).toBe(1);
  await nav(page, "Kalender").click();

  await page.clock.fastForward(11_000);

  // The message reaches the user in another view, and the queue goes on.
  await expect(
    notice(page, /„Hängt“ wurde vielleicht nicht gespeichert: Daymo hat nicht rechtzeitig/),
  ).toBeVisible();
  await held.pass();
  await expect.poll(async () => (await one("Danach")).status).toBe("completed");
  await nav(page, "Aufgaben").click();
  await expect.poll(() => titles(openList(page))).toEqual(["Hängt"]);
  await expect(completedToggle(page)).toHaveText("Erledigt (1)");

  // The answer arrives after all.
  await first.continue();
  await expect(completedToggle(page)).toHaveText("Erledigt (2)");
  await expect(notice(page, /„Hängt“/)).toBeHidden();
  expect((await one("Hängt")).status).toBe("completed");
  expect(await warnsOnClose(page)).toBe(false);
});

test("a save that never answers keeps the input, also from another view", async ({ page }) => {
  await page.clock.install();
  await open(page);
  const held = await holdChanges(page);
  await addButton(page).click();
  await field(page, "Titel").fill("Unterwegs");
  await save(page).click();
  await button(dialog(page), "Schließen").click();
  // Closed, but on its way.
  expect(await warnsOnClose(page)).toBe(true);
  await nav(page, "Kalender").click();
  await expect(heading(page, "Kalender")).toBeVisible();

  await page.clock.fastForward(11_000);

  await expect(field(page, "Titel")).toHaveValue("Unterwegs");
  await expect(failure(page)).toContainText("hat nicht rechtzeitig geantwortet");
  await expect(heading(page, "Kalender")).toBeAttached();

  // The late answer closes the dialog: nothing was typed since.
  await (await held.next()).continue();
  await expect(dialog(page)).toBeHidden();
  await expect(heading(page, "Kalender")).toBeVisible();
  expect(await query("select title from tasks")).toEqual([{ title: "Unterwegs" }]);
});

test("one failed change among several is undone at once", async ({ page }) => {
  await seed({ title: "Erste" }, { title: "Zweite" });
  await open(page);
  const held = await holdChanges(page);

  await checkbox(page, "Erste").click();
  await checkbox(page, "Zweite").click();
  await held.fail();

  // The second one is still on its way.
  await expect.poll(() => titles(openList(page))).toEqual(["Erste"]);
  await expect(completedToggle(page)).toHaveText("Erledigt (1)");
  await held.pass();
  await expect.poll(async () => (await one("Zweite")).status).toBe("completed");
  expect((await one("Erste")).status).toBe("open");
});

test("input typed while a late move to the trash was on its way is kept", async ({ page }) => {
  await seed({ title: "Doch nicht", notes: "alt" });
  await page.clock.install();
  await open(page);
  const held = await holdChanges(page);
  await button(page, "Doch nicht").click();
  await button(dialog(page), "In den Papierkorb").click();
  const first = await held.next();
  await page.clock.fastForward(11_000);
  await expect(failure(page)).toContainText("hat nicht rechtzeitig geantwortet");
  await field(page, "Notizen").fill("noch wichtig");

  await first.continue();

  await expect(dialog(page)).toContainText("in den Papierkorb gelegt");
  await expect(field(page, "Notizen")).toHaveValue("noch wichtig");
  await held.release();
  await button(dialog(page), "Als neue Aufgabe speichern").click();
  await expect(dialog(page)).toBeHidden();
  await expect
    .poll(() => query("select notes from tasks where deleted_at is null"))
    .toEqual([{ notes: "noch wichtig" }]);
});

test("a late move to the trash closes an unchanged dialog", async ({ page }) => {
  await seed({ title: "Spät weg" });
  await page.clock.install();
  await open(page);
  const held = await holdChanges(page);
  await button(page, "Spät weg").click();
  await button(dialog(page), "In den Papierkorb").click();
  const first = await held.next();
  await page.clock.fastForward(11_000);
  await expect(failure(page)).toBeVisible();

  await first.continue();

  await expect(dialog(page)).toBeHidden();
  await expect(notice(page, "„Spät weg“ liegt jetzt im Papierkorb.")).toBeVisible();
});

for (const existing of [true, false]) {
  const which = existing ? "an existing" : "a new";
  test(`input typed before a late save of ${which} task is kept`, async ({ page }) => {
    if (existing) await seed({ title: "Erste Fassung" });
    await page.clock.install();
    await open(page);
    const held = await holdChanges(page);
    await (existing ? button(page, "Erste Fassung") : addButton(page)).click();
    await field(page, "Titel").fill("Gesendet");
    await save(page).click();
    const first = await held.next();
    await page.clock.fastForward(11_000);
    await expect(failure(page)).toBeVisible();
    await field(page, "Titel").fill("Danach getippt");

    await first.continue();

    // Saved, so the old message goes, and the newer text stays.
    await expect(failure(page)).toHaveCount(0);
    await expect(field(page, "Titel")).toHaveValue("Danach getippt");
    await held.release();
    await save(page).click();
    await expect(dialog(page)).toBeHidden();
    await expect
      .poll(() => query("select title from tasks"))
      .toEqual([{ title: "Danach getippt" }]);
  });
}

test("an error goes away when a later change of the task succeeds", async ({ page }) => {
  await seed({ title: "Zweiter Versuch" }, { title: "Bleibt kaputt" });
  await open(page);
  const held = await holdChanges(page);
  await checkbox(page, "Zweiter Versuch").click();
  await held.fail();
  await checkbox(page, "Bleibt kaputt").click();
  await held.fail();
  await expect(notice(page, "„Zweiter Versuch“")).toBeVisible();

  await held.release();
  await checkbox(page, "Zweiter Versuch").click();

  await expect(notice(page, "„Zweiter Versuch“")).toHaveCount(0);
  await expect(notice(page, "„Bleibt kaputt“")).toBeVisible();
});

test("older errors do not cover a dialog that comes back", async ({ page }) => {
  await seed({ title: "Alter Fehler" });
  await open(page);
  const held = await holdChanges(page);
  await addButton(page).click();
  await field(page, "Titel").fill("Kommt zurück");
  await save(page).click();
  await button(dialog(page), "Schließen").click();
  await checkbox(page, "Alter Fehler").click();

  // The save fails after the other change, which was sent after it.
  await held.fail();
  await expect(failure(page)).toContainText("„Kommt zurück“");
  await held.fail();
  await expect(notice(page, "„Alter Fehler“")).toBeVisible();

  await button(dialog(page), "Schließen").click();
  await button(dialog(page), "Verwerfen").click();
  await addButton(page).click();
  await field(page, "Titel").fill("Noch einmal");
  await save(page).click();
  await button(dialog(page), "Schließen").click();
  await held.fail();

  await expect(field(page, "Titel")).toHaveValue("Noch einmal");
  await expect(failure(page)).toContainText("„Noch einmal“");
  await expect(notice(page, "„Alter Fehler“")).toHaveCount(0);
});

test("input survives an expired session that leads to the login", async ({ page, context }) => {
  await open(page);
  const held = await holdChanges(page);
  await addButton(page).click();
  await field(page, "Titel").fill("Überlebt");
  await context.clearCookies();
  await save(page).click();
  await button(dialog(page), "Schließen").click();

  await nav(page, "Kalender").click();

  await expect(page).toHaveURL(/\/login\?/);
  await expect(dialog(page)).toBeHidden();
  expect(await warnsOnClose(page)).toBe(true);
  await held.release();
  await submitLogin(page);
  await expect(field(page, "Titel")).toHaveValue("Überlebt");
  await save(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => query("select title from tasks")).toEqual([{ title: "Überlebt" }]);
});

test("changes queued at a logout are explained after signing in again", async ({
  browser,
  baseURL,
}) => {
  await seed({ title: "Erste" }, { title: "Zweite" });
  // Its own session, which the logout ends.
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  await logIn(page);
  await open(page);
  const held = await holdChanges(page);
  await checkbox(page, "Erste").click();
  await checkbox(page, "Zweite").click();
  await nav(page, "Einstellungen").click();

  await button(page, "Abmelden").click();

  await expect(page).toHaveURL("/login");
  expect(await warnsOnClose(page)).toBe(true);
  await held.release();
  await expect.poll(() => warnsOnClose(page)).toBe(false);
  await submitLogin(page);
  await expect(notice(page, "„Erste“")).toContainText("„Zweite“");
  await context.close();
});

test("several failed changes are explained together", async ({ page }) => {
  await seed(
    { title: "Eins" },
    { title: "Zwei" },
    { title: "Drei" },
    { title: "Vier" },
    { title: "Fünf" },
  );
  await page.clock.install();
  await open(page);
  const held = await holdChanges(page);

  await checkbox(page, "Eins").click();
  await checkbox(page, "Zwei").click();
  await held.fail();
  await held.fail();
  await expect(notice(page, "„Eins“")).toContainText("„Zwei“");

  // The first one that is shown here gets no answer in time, but one later.
  await checkbox(page, "Drei").click();
  const late = await held.next();
  await page.clock.fastForward(11_000);
  for (const title of ["Vier", "Fünf"]) {
    await checkbox(page, title).click();
    await held.fail();
  }
  const box = notice(page, "und 2 weitere");
  await expect(box).toContainText("„Drei“");
  await expect(box).toContainText("„Fünf“");
  await expect(announced(page, "und 2 weitere")).toBeAttached();

  // A dialog is not covered by old errors, and they come back afterwards.
  await button(page, "Eins").click();
  await expect(box).toBeHidden();
  await button(dialog(page), "Schließen").click();
  await expect(box).toBeVisible();

  // A success that arrives late takes back its own message only.
  await late.continue();
  await expect(notice(page, "und 1 weitere")).not.toContainText("„Drei“");
  await expect(notice(page, "und 1 weitere")).toContainText("„Fünf“");

  // Other messages wait behind the errors.
  await held.release();
  await button(page, "Eins").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(announced(page, "„Eins“ liegt jetzt im Papierkorb.")).toBeAttached();
  await expect(notice(page, "„Zwei“")).toBeVisible();
  await button(page, "Hinweis schließen").click();
  await expect(notice(page, "liegt jetzt im Papierkorb.")).toBeVisible();
});

test("a late completion does not undo what was done since", async ({ page }) => {
  await seed({ title: "Überholt" });
  await page.clock.install();
  await open(page);
  const held = await holdChanges(page);
  await checkbox(page, "Überholt").click();
  const first = await held.next();
  const given = first.request();
  await completedToggle(page).click();
  await checkbox(page, "Überholt").click();

  // The first is given up, and ended before the second is sent.
  await page.clock.fastForward(11_000);
  const second = await held.next();
  await expect.poll(() => given.failure()).not.toBeNull();
  const answered = page.waitForResponse((response) => response.request() === second.request());
  await second.continue();
  await answered;

  await expect.poll(() => titles(openList(page))).toEqual(["Überholt"]);
  // Cancelled by the browser, so it cannot arrive anymore.
  await first.continue().catch(() => {});
  expect((await one("Überholt")).status).toBe("open");
});

test("a task that was edited elsewhere is completed without a question", async ({ page }) => {
  await seed({ title: "Bearbeitet" });
  await open(page);
  await elsewhere("Bearbeitet", "notes = 'von dort'");

  await checkbox(page, "Bearbeitet").click();

  await expect.poll(async () => (await one("Bearbeitet")).status).toBe("completed");
  await expect(completedToggle(page)).toHaveText("Erledigt (1)");
  await expect(page.getByRole("button", { name: "Hinweis schließen" })).toHaveCount(0);
  expect((await one("Bearbeitet")).notes).toBe("von dort");
});

test("a time entered before the date stays", async ({ page }) => {
  await open(page);
  await addButton(page).click();
  await field(page, "Uhrzeit").fill("12:00");

  await field(page, "Fällig am").focus();
  await field(page, "Titel").focus();

  await expect(field(page, "Uhrzeit")).toHaveValue("12:00");
});

/** Holds back the request for the settings page, until the result is called. */
async function delaySettings(page: Page) {
  let release = () => {};
  const wait = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/settings(\?|$)/, async (route) => {
    await wait;
    await route.continue();
  });
  return () => release();
}

test("a dialog that opens during a navigation keeps the history in order", async ({ page }) => {
  await open(page, "/");
  await nav(page, "Aufgaben").click();
  await page.waitForLoadState("networkidle");
  const release = await delaySettings(page);
  await nav(page, "Einstellungen").click();
  await addButton(page).click();
  await field(page, "Titel").fill("Unterwegs");

  release();

  await expect(heading(page, "Einstellungen")).toBeAttached();
  // Back closes the dialog first, and stays on the page.
  await page.goBack();
  await expect(dialog(page)).toContainText("Deine Eingaben verwerfen?");
  await expect(page).toHaveURL("/settings");
  await button(dialog(page), "Verwerfen").click();
  await expect(dialog(page)).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL("/tasks");
  await page.goBack();
  await expect(page).toHaveURL("/");
});

test("a dialog that closes during a navigation does not cancel it", async ({ page }) => {
  await open(page);
  const held = await holdChanges(page);
  await addButton(page).click();
  await field(page, "Titel").fill("Scheitert");
  await save(page).click();
  await button(dialog(page), "Schließen").click();
  const release = await delaySettings(page);
  await nav(page, "Einstellungen").click();
  // The dialog comes back while the page is still loading, and is closed.
  await held.fail();
  await button(dialog(page), "Schließen").click();
  await button(dialog(page), "Verwerfen").click();
  await expect(dialog(page)).toBeHidden();

  release();

  await expect(heading(page, "Einstellungen")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/tasks");
});

test("creating again after a lost answer makes no second task", async ({ page }) => {
  await open(page);
  await loseAnswer(page);
  await addButton(page).click();
  await field(page, "Titel").fill("Einmal");
  await save(page).click();
  await expect(failure(page)).toContainText("„Einmal“ wurde vielleicht nicht gespeichert");

  // Edited between the two attempts: that is sent as a change of the task.
  await field(page, "Titel").fill("Einmal, verbessert");
  await field(page, "Notizen").fill("nachgetragen");
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => titles(openList(page))).toEqual(["Einmal, verbessert"]);
  await expect
    .poll(() => query("select title, notes from tasks"))
    .toEqual([{ title: "Einmal, verbessert", notes: "nachgetragen" }]);
});

test("creating again, after the task went to the trash, asks", async ({ page }) => {
  await open(page);
  await loseAnswer(page);
  await addButton(page).click();
  await field(page, "Titel").fill("Weggeworfen");
  await save(page).click();
  await expect(failure(page)).toBeVisible();
  await elsewhere("Weggeworfen", "deleted_at = now()");

  await save(page).click();

  await expect(dialog(page)).toContainText("in den Papierkorb gelegt");
  await button(dialog(page), "Als neue Aufgabe speichern").click();
  await expect(dialog(page)).toBeHidden();
  await expect
    .poll(async () => (await stored("Weggeworfen")).map((task) => task.trashed).sort())
    .toEqual([false, true]);
});

test("saving again after a lost answer is no conflict", async ({ page }) => {
  await seed({ title: "Meins", notes: "alt" });
  await open(page);
  await loseAnswer(page);
  await button(page, "Meins").click();
  await field(page, "Notizen").fill("neu");
  await save(page).click();
  await expect(failure(page)).toContainText("vielleicht nicht gespeichert");

  // Changed back before trying again.
  await field(page, "Notizen").fill("alt");
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect.poll(async () => (await one("Meins")).notes).toBe("alt");
  expect((await one("Meins")).version).toBe(3);
});

test("trashing what is in the trash already counts as done", async ({ page }) => {
  await seed({ title: "Schon weg" });
  await open(page);
  await button(page, "Schon weg").click();
  await elsewhere("Schon weg", "deleted_at = now()");

  await button(dialog(page), "In den Papierkorb").click();

  await expect(dialog(page)).toBeHidden();
  await expect(notice(page, "„Schon weg“ liegt jetzt im Papierkorb.")).toBeVisible();
  await expect(item(page, "Schon weg")).toHaveCount(0);
});

test("the back button closes the dialog first, and asks about input", async ({ page }) => {
  await seed({ title: "Zurück" });
  await open(page, "/");
  await nav(page, "Aufgaben").click();
  await expect(heading(page, "Aufgaben")).toBeVisible();
  await page.waitForLoadState("networkidle");

  // Without input it just closes.
  await button(page, "Zurück").click();
  await expect(dialog(page)).toBeVisible();
  await page.goBack();
  await expect(dialog(page)).toBeHidden();
  await expect(heading(page, "Aufgaben")).toBeVisible();

  await addButton(page).click();
  await field(page, "Titel").fill("Behalten");
  expect(await warnsOnClose(page)).toBe(true);
  await page.goBack();
  await expect(dialog(page)).toContainText("Deine Eingaben verwerfen?");
  await page.goBack();
  await expect(dialog(page)).not.toContainText("verwerfen?");
  await expect(field(page, "Titel")).toHaveValue("Behalten");
  await page.goBack();
  await button(dialog(page), "Verwerfen").click();
  await expect(dialog(page)).toBeHidden();
  await expect(heading(page, "Aufgaben")).toBeVisible();
  expect(await warnsOnClose(page)).toBe(false);

  // Nothing is left in the history from the dialogs.
  await page.goBack();
  await expect(page).toHaveURL("/");
});

test("a half filled date is never saved as no date", async ({ page }) => {
  await seed({ title: "Halb", date: "2999-01-02" });
  await open(page);
  await button(page, "Halb").click();
  await field(page, "Titel").fill("Halb, neu");
  await field(page, "Fällig am").focus();
  await page.keyboard.press("Backspace");

  await save(page).click();
  await expect(field(page, "Fällig am")).toHaveAccessibleDescription(/Datum/);
  expect((await one("Halb")).date).toBe("2999-01-02");

  // The same on the way out of a conflict.
  await field(page, "Fällig am").fill("2999-01-02");
  await elsewhere("Halb", "title = 'Halb, anders'");
  await save(page).click();
  await expect(dialog(page)).toContainText("woanders geändert");
  await field(page, "Fällig am").focus();
  await page.keyboard.press("Backspace");
  await button(dialog(page), "Meine trotzdem speichern").click();
  await expect(field(page, "Fällig am")).toHaveAccessibleDescription(/Datum/);
  expect((await one("Halb, anders")).date).toBe("2999-01-02");
});

test("a time zone that the browser does not know does not break the list", async ({ page }) => {
  await seed({ title: "Irgendwann", date: "2001-01-01" });
  await query("update users set timezone = 'Asia/Tokyo'");
  await page.addInitScript(() => {
    const Original = Intl.DateTimeFormat;
    Intl.DateTimeFormat = function (locale?: string, options?: Intl.DateTimeFormatOptions) {
      if (options?.timeZone === "Asia/Tokyo") throw new RangeError("Invalid time zone");
      return new Original(locale, options);
    } as typeof Intl.DateTimeFormat;
  });
  await open(page);

  await expect(page.getByRole("main")).toContainText("kennt die Zeitzone Asia/Tokyo nicht");
  await expect(item(page, "Irgendwann")).toContainText("Fällig am 01.01.2001");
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

test("after the session ended, signing in in a new tab keeps the input", async ({
  page,
  context,
}) => {
  await open(page);
  await addButton(page).click();
  await field(page, "Titel").fill("Gerettet");
  await context.clearCookies();
  await save(page).click();
  await expect(failure(page)).toContainText("Melde dich in einem neuen Tab an");

  const popup = page.waitForEvent("popup");
  await dialog(page).getByRole("link", { name: "In neuem Tab anmelden" }).click();
  const other = await popup;
  await submitLogin(other);
  await expect(other).toHaveURL("/");
  await other.close();

  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => query("select title from tasks")).toEqual([{ title: "Gerettet" }]);
});

test("quick clicks and changes in flight end as on the server", async ({ page }) => {
  await seed({ title: "Hin und her" });
  await page.clock.install();
  await open(page);
  const actions = await holdChanges(page);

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
  const context = await browser.newContext({
    storageState: await page.context().storageState(),
  });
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
  // Long notes scroll in their box, which the keyboard can reach.
  await conflict.getByLabel("Notizen").focus();
  await expect(conflict.getByLabel("Notizen")).toBeFocused();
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
  expect(await one("Meine Fassung")).toMatchObject({
    notes: "von dort",
    date: "2999-01-02",
  });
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

test("a task that is gone is explained when it is completed", async ({ page }) => {
  await seed({ title: "Verschwunden" });
  await open(page);
  await elsewhere("Verschwunden", "deleted_at = now()");

  await checkbox(page, "Verschwunden").click();

  await expect(notice(page, "„Verschwunden“ gibt es nicht mehr.")).toBeVisible();
  await expect(item(page, "Verschwunden")).toHaveCount(0);
});

test("a task that is gone closes a dialog without input", async ({ page }) => {
  await seed({ title: "Verschwunden", notes: "alt" });
  await open(page);
  // An attempt without answer, then changed back: there is something to send,
  // but no input that differs from the task.
  await loseAnswer(page);
  await button(page, "Verschwunden").click();
  await field(page, "Notizen").fill("neu");
  await save(page).click();
  await expect(failure(page)).toBeVisible();
  await field(page, "Notizen").fill("alt");
  await elsewhere("Verschwunden", "deleted_at = now()");

  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect(notice(page, "„Verschwunden“ gibt es nicht mehr.")).toBeVisible();
  await expect(item(page, "Verschwunden")).toHaveCount(0);
});

test("input for a task that is gone can be saved as a new one", async ({ page }) => {
  await seed({ title: "Verschwunden" });
  await open(page);
  await button(page, "Verschwunden").click();
  await field(page, "Notizen").fill("zu spät");
  await elsewhere("Verschwunden", "deleted_at = now()");

  await save(page).click();

  await expect(failure(page)).toContainText("Deine Eingaben sind noch nicht gespeichert.");
  await expect(field(page, "Notizen")).toHaveValue("zu spät");
  await expect(button(dialog(page), "In den Papierkorb")).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  await button(dialog(page), "Als neue Aufgabe speichern").click();

  await expect(dialog(page)).toBeHidden();
  await expect(button(page, "Verschwunden")).toBeVisible();
  await expect
    .poll(() => query("select notes from tasks where deleted_at is null"))
    .toEqual([{ notes: "zu spät" }]);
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

  // Six presses in all, so the question is not open.
  await expect(dialog(page)).not.toContainText("verwerfen?");
  await button(dialog(page), "Schließen").click();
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
      {
        title: "Überfällig",
        priority: "high",
        date: "2001-01-01",
        time: "09:00",
      },
      {
        title: "Ein-sehr-langes-Wort-ohne-Leerzeichen".repeat(5),
        priority: "low",
      },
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

  test("says so when it is rejected", async ({ page }) => {
    await open(page, "/settings");
    await select(page).evaluate((element: HTMLSelectElement) => {
      const option = element.selectedOptions[0]!;
      option.value = "Mars/Olympus";
    });

    await button(page, "Zeitzone speichern").click();

    await expect(page.getByRole("main").getByRole("alert").filter({ hasText: /./ })).toContainText(
      "kennt Daymo nicht",
    );
    expect(await zone()).toBe("Europe/Berlin");
  });

  test("can be chosen without JavaScript", async ({ browser, baseURL, storageState }) => {
    const context = await browser.newContext({
      baseURL,
      storageState,
      javaScriptEnabled: false,
    });
    const page = await context.newPage();
    await page.goto("/settings");

    await select(page).selectOption("Asia/Tokyo");
    await button(page, "Zeitzone speichern").click();

    await expect(select(page)).toHaveValue("Asia/Tokyo");
    expect(await zone()).toBe("Asia/Tokyo");
    await context.close();
  });
});
