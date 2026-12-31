// The search of tasks. Every test starts with empty lists, so these run one after
// the other, see `playwright.config.ts`. Dates are far in the past or the future,
// so that the day of the run does not matter.
import { query } from "./support/database";
import {
  button,
  changes,
  fits,
  holdChanges,
  loseAnswer,
  measure,
  open,
  violations,
} from "./support/task-views";
import { expect, test, type Page, type Route } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

const reset = async () => {
  await query("truncate projects, tasks, tags, task_tags, audit_log");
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

const endpoint = "**/api/tasks/search";
const main = (page: Page) => page.getByRole("main");
const dialog = (page: Page) => page.getByRole("dialog");
const field = (page: Page) => page.getByRole("searchbox", { name: "In Titel und Notizen suchen" });
const results = (page: Page) => page.getByRole("list", { name: "Ergebnisse" });
const titles = (page: Page) => results(page).locator("[data-title]").allTextContents();
const row = (page: Page, title: string) =>
  results(page)
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: title, exact: true }) });
const checkbox = (page: Page, title: string) =>
  page.getByRole("checkbox", { name: `Erledigt: ${title}`, exact: true });
const select = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true });
/** Like a person: on the label, which is the target. */
const choose = (page: Page, name: string) =>
  page.getByRole("group").locator("label").getByText(name, { exact: true }).click();
const chips = (page: Page) => page.getByRole("list", { name: "Aktive Filter" });
const moreFilters = (page: Page) => page.getByRole("button", { name: /^Weitere Filter/ });
const count = (page: Page, text: string) =>
  main(page).locator("p:not([role])").getByText(text, { exact: true });
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const stale = (page: Page) => main(page).getByText("Darunter das vorige Ergebnis");
const historyLength = (page: Page) => page.evaluate(() => history.length);
const address = (page: Page) => new URL(page.url()).search;

/** What a request of the view asked for. */
const asked = (route: Route) => route.request().postDataJSON() as { type: string; query: string };

test("the search is a step away from the tasks, on every size", async ({ page }) => {
  const { project } = await garden();
  await open(page);
  await main(page).getByRole("link", { name: "Suchen", exact: true }).click();
  await expect(page).toHaveURL("/tasks/search");
  await expect(page).toHaveTitle("Suche · Daymo");
  await expect(field(page)).toBeFocused();
  await expect(page.getByRole("search")).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Hauptmenü" }).getByRole("link", { name: "Aufgaben" }),
  ).toHaveAttribute("aria-current", "true");

  const toggle = page.getByRole("button", { name: "Listen: Suche" });
  if (await toggle.isVisible()) await toggle.click();
  await expect(
    page.getByRole("navigation", { name: "Listen" }).getByRole("link", { name: "Suche" }),
  ).toHaveAttribute("aria-current", "page");

  // From a project, the search is in that project.
  await open(page, `/tasks/projects/${project}`);
  await main(page).getByRole("link", { name: "Suchen", exact: true }).click();
  await expect(page).toHaveURL(`/tasks/search?project=${project}`);
  await expect(chips(page)).toContainText("Projekt: Garten");
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben", "Saat bestellen"]);
});

test("search finds parts of words in titles and notes, whatever the case", async ({ page }) => {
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
});

test("typing keeps one entry of the history, and is never written over", async ({ page }) => {
  await garden();
  await open(page);
  await main(page).getByRole("link", { name: "Suchen", exact: true }).click();
  await expect.poll(() => titles(page)).toHaveLength(3);
  const before = await historyLength(page);

  await field(page).pressSequentially("  beet   um ", { delay: 120 });
  await expect.poll(() => address(page)).toBe("?q=beet+um");
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben"]);
  await expect(field(page)).toHaveValue("  beet   um ");
  expect(await historyLength(page)).toBe(before);

  // A choice is a step of its own.
  await select(page, "Status").selectOption("Alle");
  await expect.poll(() => address(page)).toBe("?q=beet+um&status=all");
  await expect(chips(page)).toContainText("Status: Alle");
  expect(await historyLength(page)).toBe(before + 1);

  await field(page).fill("äpfel");
  await expect.poll(() => titles(page)).toEqual(["Äpfel pflücken"]);
  await page.goBack();
  await expect.poll(() => address(page)).toBe("?q=beet+um");
  await expect(field(page)).toHaveValue("beet um");
  await expect(select(page, "Status")).toHaveValue("open");
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben"]);
  await page.goForward();
  await expect(field(page)).toHaveValue("äpfel");
  await expect.poll(() => titles(page)).toEqual(["Äpfel pflücken"]);

  // Leaving at once, before the pause has passed, keeps what was typed.
  await field(page).fill("saat");
  await page.getByRole("navigation", { name: "Hauptmenü" }).getByRole("link", { name: "Heute" }).click();
  await expect(page).toHaveURL("/");
  await page.goBack();
  await expect(field(page)).toHaveValue("saat");
  await expect.poll(() => titles(page)).toEqual(["Saat bestellen"]);
  await field(page).fill("äpfel");
  await expect.poll(() => titles(page)).toEqual(["Äpfel pflücken"]);

  // Leaving the search and coming back keeps it too.
  await page.getByRole("navigation", { name: "Hauptmenü" }).getByRole("link", { name: "Heute" }).click();
  await expect(page).toHaveURL("/");
  await page.goBack();
  await expect(field(page)).toHaveValue("äpfel");
  await expect.poll(() => titles(page)).toEqual(["Äpfel pflücken"]);
});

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
  await page.getByLabel("Von").fill("2020-01-01");
  await page.getByLabel("Bis").fill("2020-12-31");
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
  await expect(page.getByLabel("Bis")).toHaveValue("2020-12-31");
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

test("sorting by each key, and filtering by date and priority", async ({ page }) => {
  await garden();
  await open(page, "/tasks/search");
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben", "Ölwechsel", "Saat bestellen"]);
  for (const [sort, order, found] of [
    ["Priorität", "Höchste zuerst", ["Beet umgraben", "Saat bestellen", "Ölwechsel"]],
    ["Titel", "A bis Z", ["Beet umgraben", "Ölwechsel", "Saat bestellen"]],
    ["Erstellt", "Neueste zuerst", ["Ölwechsel", "Saat bestellen", "Beet umgraben"]],
  ] as const) {
    await select(page, "Sortieren nach").selectOption(sort);
    await expect(select(page, "Reihenfolge").locator("option:checked")).toHaveText(order);
    await expect.poll(async () => (await titles(page)).sort()).toEqual([...found].sort());
  }
  await select(page, "Sortieren nach").selectOption("Fälligkeit");
  await select(page, "Reihenfolge").selectOption("Späteste zuerst");
  await expect.poll(() => titles(page)).toEqual(["Saat bestellen", "Ölwechsel", "Beet umgraben"]);
  await select(page, "Fälligkeit").selectOption("Ohne Datum");
  await select(page, "Status").selectOption("Erledigt");
  await expect.poll(() => titles(page)).toEqual(["Äpfel pflücken"]);
});

test("a result says where it is, and the trash never appears", async ({ page }) => {
  await garden();
  await open(page, "/tasks/search?status=all");
  await expect.poll(() => titles(page)).toHaveLength(4);
  await expect(row(page, "Beet umgraben")).toContainText("Garten");
  await expect(row(page, "Beet umgraben")).toContainText("Draußen");
  await expect(row(page, "Beet umgraben")).toContainText("Überfällig seit");
  await expect(row(page, "Saat bestellen")).toContainText("Unteraufgabe von „Beet umgraben“");
  await expect(row(page, "Ölwechsel")).toContainText("Eingang");
  await field(page).fill("weggeworfen");
  await expect(main(page).getByRole("heading", { name: "Keine Aufgaben gefunden" })).toBeVisible();
  await main(page).getByRole("button", { name: "Zurücksetzen" }).last().click();
  await expect.poll(() => titles(page)).toHaveLength(3);
});

test("an old address says what it could not use", async ({ page }) => {
  const { project } = await garden();
  const gone = "0198a000-0000-7000-8000-000000000001";
  await open(page, `/tasks/search?project=${project}&project=${gone}&tag=${gone}&nonsense=1`);
  await expect(main(page)).toContainText(
    "Aus der Adresse ausgelassen, weil es sie nicht mehr gibt: 1 Projekt und 1 Tag.",
  );
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben", "Saat bestellen"]);
  await expect(chips(page).getByRole("button")).toHaveCount(1);
  await open(page, "/tasks/search?from=2030-01-01&to=2020-01-01&status=nope");
  await expect(main(page)).toContainText("„Bis“ liegt vor „Von“");
});

test("a change keeps the row in place and says that it no longer matches", async ({ page }) => {
  await garden();
  await open(page, "/tasks/search");
  await expect.poll(() => titles(page)).toHaveLength(3);
  const order = await titles(page);

  await checkbox(page, "Ölwechsel").click();
  await expect(row(page, "Ölwechsel")).toContainText("Passt nicht mehr zur Suche.");
  await expect(checkbox(page, "Ölwechsel")).toBeChecked();
  await expect(checkbox(page, "Ölwechsel")).toBeFocused();
  await expect(count(page, "2 Treffer")).toBeVisible();
  expect(await titles(page)).toEqual(order);

  await checkbox(page, "Ölwechsel").click();
  await expect(row(page, "Ölwechsel")).not.toContainText("Passt nicht mehr");
  await expect(count(page, "3 Treffer")).toBeVisible();

  // Completing a parent completes its subtasks.
  await checkbox(page, "Beet umgraben").click();
  await expect(row(page, "Saat bestellen")).toContainText("Passt nicht mehr zur Suche.");
  await expect(checkbox(page, "Saat bestellen")).toBeChecked();
});

test("the dialog gets the whole task, and saving and trashing show", async ({ page }) => {
  await garden();
  await open(page, "/tasks/search");
  await button(results(page), "Beet umgraben").click();
  await expect(dialog(page).getByLabel("Notizen")).toHaveValue("Die Kräuter zurückschneiden");
  await expect(dialog(page)).toContainText("Saat bestellen");
  await dialog(page).getByLabel("Titel", { exact: true }).fill("Beet neu anlegen");
  await button(dialog(page), "Speichern").click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => titles(page)).toContain("Beet neu anlegen");
  await expect(row(page, "Saat bestellen")).toContainText("Unteraufgabe von „Beet neu anlegen“");

  await button(results(page), "Ölwechsel").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(row(page, "Ölwechsel")).toContainText("Liegt im Papierkorb.");
  await expect(checkbox(page, "Ölwechsel")).toHaveAttribute("aria-disabled", "true");
  await expect(count(page, "2 Treffer")).toBeVisible();
  // Until the next search.
  await field(page).press("Enter");
  await field(page).fill("e");
  await expect.poll(() => titles(page)).not.toContain("Ölwechsel");

  // Also a completed task that no list shows anymore.
  await query(
    `insert into tasks (title, position, status, completed_at)
     select 'Alt ' || n, 1000 + n, 'completed', now() from generate_series(1, 60) as n`,
  );
  await seed("Uralt", { completed: true, notes: "von früher" });
  await query("update tasks set completed_at = '2020-01-01' where title = 'Uralt'");
  await open(page, "/tasks/search?q=uralt&status=completed");
  await button(results(page), "Uralt").click();
  await expect(dialog(page).getByLabel("Notizen")).toHaveValue("von früher");
});

test("a task that is gone is explained when it is opened", async ({ page }) => {
  await garden();
  await open(page, "/tasks/search");
  await expect.poll(() => titles(page)).toHaveLength(3);
  await query("update tasks set deleted_at = now() where title = 'Ölwechsel'");
  await button(results(page), "Ölwechsel").click();
  await expect(notice(page, "„Ölwechsel“ gibt es nicht mehr.")).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  await expect(row(page, "Ölwechsel")).toContainText("Liegt im Papierkorb.");
});

test("a change that fails is taken back, one without answer is said to be open", async ({
  page,
}) => {
  await garden();
  await open(page, "/tasks/search");
  const held = await holdChanges(page);
  await checkbox(page, "Ölwechsel").click();
  await expect(checkbox(page, "Ölwechsel")).toBeChecked();
  await held.fail();
  await expect(checkbox(page, "Ölwechsel")).not.toBeChecked();
  await expect(notice(page, "„Ölwechsel“ wurde vielleicht nicht gespeichert")).toBeVisible();
  await page.unroute(changes);

  // It arrives, and asking the server again fails for a while.
  await loseAnswer(page);
  let down = true;
  await page.route(endpoint, (route) =>
    down && asked(route).type === "recheck" ? route.abort() : route.fallback(),
  );
  await checkbox(page, "Ölwechsel").click();
  await expect(row(page, "Ölwechsel")).toContainText("noch offen");
  down = false;
  await expect(checkbox(page, "Ölwechsel")).toBeChecked({ timeout: 15_000 });
  await expect(row(page, "Ölwechsel")).not.toContainText("noch offen");
});

test("an answer to an older search never replaces a newer one", async ({ page }) => {
  await garden();
  await open(page, "/tasks/search");
  await expect.poll(() => titles(page)).toHaveLength(3);
  const held: Route[] = [];
  await page.route(endpoint, async (route) => {
    if (asked(route).query === "q=beet") held.push(route);
    else await route.fallback();
  });

  await field(page).fill("beet");
  await expect.poll(() => held.length).toBe(1);
  // The old results stay, and say that they are old.
  await expect(stale(page)).toBeVisible();
  await expect.poll(() => titles(page)).toHaveLength(3);
  await field(page).fill("saat");
  await expect.poll(() => titles(page)).toEqual(["Saat bestellen"]);
  // The browser may have dropped the request already.
  await held[0]!.continue().catch(() => {});
  await page.waitForTimeout(1_000);
  expect(await titles(page)).toEqual(["Saat bestellen"]);
  await expect(stale(page)).toBeHidden();
});

test("a search that never answers leaves the app usable, and says so", async ({ page }) => {
  test.slow();
  await garden();
  await open(page, "/tasks/search");
  await expect.poll(() => titles(page)).toHaveLength(3);
  let silent = true;
  await page.route(endpoint, async (route) => {
    if (!silent) await route.fallback();
  });

  await field(page).fill("beet");
  await expect(stale(page)).toBeVisible();
  await expect.poll(() => titles(page)).toHaveLength(3);
  await expect(main(page).getByText("Nicht aktualisiert")).toBeVisible({ timeout: 15_000 });
  await expect(notice(page, "Daymo hat nicht rechtzeitig geantwortet")).toBeVisible();
  silent = false;
  await button(main(page), "Erneut versuchen").click();
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben"]);
  await expect(notice(page, "nicht rechtzeitig")).toBeHidden();

  // Also while one is on its way.
  silent = true;
  await field(page).fill("saat");
  await expect(stale(page)).toBeVisible();
  await page.getByRole("navigation", { name: "Hauptmenü" }).getByRole("link", { name: "Heute" }).click();
  await expect(page).toHaveURL("/");
});

test("a task that loads slowly does not open once the user has moved on", async ({ page }) => {
  await garden();
  await open(page, "/tasks/search");
  let held: Route | undefined;
  await page.route(endpoint, async (route) => {
    if (asked(route).type === "task") held = route;
    else await route.fallback();
  });
  await button(results(page), "Ölwechsel").click();
  await expect(row(page, "Ölwechsel")).toContainText("Wird geöffnet");
  await field(page).fill("öl");
  await expect.poll(() => !!held).toBe(true);
  await held!.continue();
  await page.waitForTimeout(1_000);
  await expect(dialog(page)).toBeHidden();
});

test("there is a loading state and an error state", async ({ page }) => {
  await garden();
  let release: (() => void) | undefined;
  await page.route(endpoint, async (route) => {
    await new Promise<void>((resolve) => (release = resolve));
    await route.fulfill({ status: 500, body: "" });
  });
  await page.goto("/tasks/search");
  await expect(main(page).getByText("Wird geladen")).toBeVisible();
  await expect.poll(() => !!release).toBe(true);
  release!();
  await expect(main(page).getByRole("heading", { name: "Die Suche hat nicht geklappt" })).toBeVisible();
  await page.unroute(endpoint);
  await button(main(page), "Erneut versuchen").click();
  await expect.poll(() => titles(page)).toHaveLength(3);
});

test("more results come on demand, each once", async ({ page }) => {
  await query(
    `insert into tasks (title, position) select 'Nummer ' || n, n from generate_series(1, 120) as n`,
  );
  await open(page, "/tasks/search?sort=title");
  await expect(count(page, "120 Treffer")).toBeVisible();
  await expect.poll(() => titles(page)).toHaveLength(50);
  // Completed here, so the server counts one less before the next page.
  await checkbox(page, "Nummer 1").click();
  await expect(row(page, "Nummer 1")).toContainText("Passt nicht mehr");
  await button(page, "Mehr anzeigen (50 geladen)").click();
  await expect.poll(() => titles(page)).toHaveLength(100);
  await button(page, "Mehr anzeigen (100 geladen)").click();
  await expect.poll(() => titles(page)).toHaveLength(120);
  expect(new Set(await titles(page)).size).toBe(120);
  await expect(button(results(page), "Nummer 101")).toBeFocused();
});

test("the text of a search goes to the server in the body of its request only", async ({
  page,
}) => {
  await garden();
  const addresses: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/")) addresses.push(request.url());
  });
  await open(page, "/tasks/search");
  await field(page).fill("beet");
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben"]);
  expect(addresses.length).toBeGreaterThan(0);
  expect(addresses.filter((url) => url.includes("beet"))).toEqual([]);
});

test("the route of the search refuses other sites and missing sessions", async ({
  page,
  request,
  browser,
  baseURL,
  watch,
}) => {
  const data = { type: "search", query: "", offset: 0 };
  const foreign = await request.post("/api/tasks/search", {
    data,
    headers: { origin: "https://other.example.test" },
  });
  expect(foreign.status()).toBe(403);
  const nobody = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  watch(nobody);
  const refused = await nobody.request.post(`${baseURL}/api/tasks/search`, {
    data,
    headers: { origin: baseURL! },
  });
  expect(refused.status()).toBe(401);
  await nobody.close();
  await open(page, "/tasks/search");
});

test("everything works by keyboard", async ({ page }) => {
  await garden();
  await open(page, "/tasks/search");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("beet");
  await page.keyboard.press("Enter");
  await expect.poll(() => titles(page)).toEqual(["Beet umgraben"]);
  await page.keyboard.press("Tab");
  await expect(select(page, "Status")).toBeFocused();
  await moreFilters(page).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("checkbox", { name: "Hoch" }).focus();
  await page.keyboard.press("Space");
  await expect.poll(() => address(page)).toBe("?q=beet&priority=high");
  await checkbox(page, "Beet umgraben").focus();
  await page.keyboard.press("Space");
  await expect(row(page, "Beet umgraben")).toContainText("Passt nicht mehr");
  await expect(checkbox(page, "Beet umgraben")).toBeFocused();
  await button(results(page), "Beet umgraben").focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(button(results(page), "Beet umgraben")).toBeFocused();
});

test("the search works in English", async ({ page }) => {
  await garden();
  await query("update users set locale = 'en'");
  await open(page, "/tasks/search?q=beet&status=all");
  await expect(page.getByRole("searchbox", { name: "Search titles and notes" })).toHaveValue("beet");
  await expect(main(page)).toContainText("1 match");
  await expect(main(page)).toContainText("Overdue since");
});

for (const theme of ["light", "dark"] as const) {
  test(`the search is accessible and fits in the ${theme} theme`, async ({ page }) => {
    const { project, tag } = await garden();
    await seed("x".repeat(300), { project, tags: [tag] });
    await page.emulateMedia({ colorScheme: theme });
    await open(page, "/tasks/search");
    await expect.poll(() => titles(page)).toHaveLength(4);
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);

    await moreFilters(page).click();
    await choose(page, "Hoch");
    await choose(page, "Garten");
    await select(page, "Status").selectOption("Alle");
    await expect.poll(() => titles(page)).toEqual(["Beet umgraben"]);
    await checkbox(page, "Beet umgraben").click();
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);

    await field(page).fill("nirgends");
    await expect(main(page).getByRole("heading", { name: "Keine Aufgaben gefunden" })).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await page.route(endpoint, () => {});
    await field(page).fill("noch");
    await expect(stale(page)).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });
}
