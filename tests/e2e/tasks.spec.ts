// The task list and dialog. Every test starts with an empty list, so these run
// one after the other. Dates are far in the past or the future, so that the day
// of the run does not matter.
import { query } from "./support/database";
import { madeUpSession } from "./support/login";
import { button, fits, holdChanges, measure, open, violations } from "./support/task-views";
import { expect, test, type Locator, type Page } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

test.beforeEach(async () => {
  await query("truncate focus_sessions, time_blocks, projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
});
test.afterAll(async () => {
  await query("truncate focus_sessions, time_blocks, projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
});

type Seed = {
  title: string;
  notes?: string;
  date?: string;
  completed?: boolean;
};

const literal = (value: string | undefined) =>
  value === undefined ? "null" : `'${value.replaceAll("'", "''")}'`;

let seeded = 0;
async function seed(...items: Seed[]) {
  for (const item of items) {
    await query(
      `insert into tasks (title, notes, due_date, status, completed_at, position)
       values (${literal(item.title)}, ${literal(item.notes ?? "")}, ${literal(item.date)},
         '${item.completed ? "completed" : "open"}',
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
const titles = (list: Locator) => list.locator("[data-title]").allTextContents();
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const announced = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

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
  ];
  const send = (body: string, type = "application/json") =>
    page.request.post("/api/tasks", {
      data: Buffer.from(body),
      headers: { Origin: baseURL!, "Content-Type": type },
    });
  for (const body of bodies) {
    expect((await send(body)).status(), body.slice(0, 60)).toBe(400);
  }
  const long = JSON.stringify({ type: "create", input: { title: "x".repeat(600_000) } });
  expect((await send(long)).status()).toBe(413);
  expect((await send(JSON.stringify(data), "text/plain")).status()).toBe(415);

  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  // A cookie, or the proxy would answer instead of the route.
  const own = { Origin: baseURL!, Cookie: madeUpSession };
  expect((await context.request.get("/api/tasks", { headers: own })).status()).toBe(401);
  expect((await context.request.post("/api/tasks", { data, headers: own })).status()).toBe(401);
  await context.close();
  expect(await query("select * from tasks")).toEqual([]);
});

test("a task can be created with all its fields", { tag: "@phone" }, async ({ page }) => {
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
  await expect(item(page, "Blumen gießen")).toContainText("Wichtig");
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
  await open(other, new URL("/tasks/inbox", page.url()).href);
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
