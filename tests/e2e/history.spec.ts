// The history and undoing. Every test starts with an empty database, so these
// run one after the other, see `playwright.config.ts`.
import { query } from "./support/database";
import {
  button,
  fits,
  measure,
  open,
  toList,
  violations,
  warnsOnClose,
} from "./support/task-views";
import { expect, test, type Page, type Route } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

async function clear() {
  // The audit log first: a page of the history that is still being read locks it
  // first, so this waits for it instead of running into a deadlock.
  await query("truncate audit_log, projects, tasks, tags, task_tags");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}
test.beforeEach(clear);
test.afterAll(clear);

/** A change as the page makes it, so that the history has what it would have. */
async function change(page: Page, type: string, input?: object, id?: string) {
  const origin = new URL(page.url()).origin;
  const response = await page.request.post("/api/tasks", {
    data: { type, id, input },
    headers: { Origin: origin },
  });
  const { result } = await response.json();
  expect(result.status).toBe("ok");
  return result.item as { id: string };
}

/** Opens the history after making the changes of `prepare`. */
async function withHistory(page: Page, prepare: () => Promise<unknown>) {
  await open(page, "/tasks");
  await prepare();
  await open(page, "/history");
}

const stored = async (title: string) =>
  (
    await query(
      `select title, status, priority, deleted_at is not null as trashed
       from tasks where title = '${title}'`,
    )
  )[0];
const undos = async () =>
  (await query("select count(*)::int as n from audit_log where undo_of is not null"))[0].n;

const list = (page: Page) => page.getByRole("list", { name: "Änderungen" });
const entry = (page: Page, text: string) =>
  list(page).getByRole("listitem", { name: text, exact: true });
const undoButton = (page: Page, text: string) => button(page, `Rückgängig: ${text}`);
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const details = (page: Page, text: string) =>
  entry(page, text).getByRole("button", { name: `Details: ${text}`, exact: true });

test("says that there is nothing yet", async ({ page }) => {
  await open(page, "/tasks");
  await toList(page, "Verlauf");
  await expect(page).toHaveURL("/history");
  await expect(page.getByRole("heading", { name: "Noch keine Änderungen" })).toBeVisible();
  expect(await violations(page)).toEqual([]);
  expect(await measure(page)).toEqual(fits);
});

test("an edit shows its old and new values and can be undone and redone", async ({ page }) => {
  await withHistory(page, async () => {
    const { id } = await change(page, "create", { title: "Blumen gießen" });
    await change(page, "update", { priority: "high", dueDate: "2031-05-02" }, id);
  });
  const edit = entry(page, "„Blumen gießen“ geändert");
  await expect(edit).toContainText("Du");
  await details(page, "„Blumen gießen“ geändert").click();
  await expect(edit).toContainText("Vorher: Keine");
  await expect(edit).toContainText("Nachher: Hoch");
  await expect(edit).toContainText("Nachher: 02.05.2031");

  await undoButton(page, "„Blumen gießen“ geändert").press("Enter");
  await expect(notice(page, "Rückgängig gemacht: „Blumen gießen“.")).toBeVisible();
  const original = list(page).locator("> li").nth(1);
  await expect(original.getByRole("link", { name: "Rückgängig gemacht" })).toBeVisible();
  await expect(original).toBeFocused();
  await expect(original.getByRole("button", { name: /^(Rückgängig|Wiederholen):/ })).toHaveCount(0);
  expect((await stored("Blumen gießen")).priority).toBe("none");

  const undo = list(page).locator("> li").first();
  await expect(undo.getByRole("link", { name: /Macht die Änderung vom .* \(Du\)/ })).toBeVisible();
  await undo.getByRole("button", { name: /^Wiederholen:/ }).click();
  await expect.poll(async () => (await stored("Blumen gießen")).priority).toBe("high");
});

test("saving an edit offers to undo it in the notification", async ({ page }) => {
  await open(page, "/tasks");
  await change(page, "create", { title: "Alt" });
  await open(page, "/tasks");
  await button(page, "Alt").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Titel" }).fill("Neu");
  await button(dialog, "Speichern").click();

  await expect(notice(page, "„Neu“ wurde gespeichert.")).toBeVisible();
  await button(page, "Rückgängig").click();
  await expect(notice(page, "Rückgängig gemacht: „Neu“.")).toBeVisible();
  await expect(page.getByRole("list", { name: "Offene Aufgaben" })).toContainText("Alt");
  expect(await stored("Alt")).toBeTruthy();

  // The dialog opens with the version after the undo, so saving is no conflict.
  await button(page, "Alt").click();
  await dialog.getByRole("textbox", { name: "Titel" }).fill("Noch neuer");
  await button(dialog, "Speichern").click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => !!(await stored("Noch neuer"))).toBe(true);
});

test("completing can be undone, from the message and from the history", async ({ page }) => {
  await open(page, "/tasks");
  await change(page, "create", { title: "Müll" });
  await open(page, "/tasks");
  const box = page.getByRole("checkbox", { name: "Erledigt: Müll", exact: true });

  await box.click();
  await expect(notice(page, "„Müll“ ist erledigt.")).toBeVisible();
  await button(page, "Rückgängig").click();
  await expect(notice(page, "Rückgängig gemacht: „Müll“.")).toBeVisible();
  await expect(box).not.toBeChecked();
  expect((await stored("Müll")).status).toBe("open");

  await box.click();
  await expect.poll(async () => (await stored("Müll")).status).toBe("completed");
  await open(page, "/history");
  // The newest first.
  await undoButton(page, "„Müll“ erledigt").first().click();
  await expect.poll(async () => (await stored("Müll")).status).toBe("open");
});

test("moving to the trash and restoring can be undone", async ({ page }) => {
  await open(page, "/tasks");
  const { id } = await change(page, "create", { title: "Keller" });
  await change(page, "trash", {}, id);
  await open(page, "/history");

  await undoButton(page, "„Keller“ in den Papierkorb gelegt").click();
  await expect.poll(async () => (await stored("Keller")).trashed).toBe(false);
  // Undoing that restore puts it back.
  await list(page)
    .getByRole("button", { name: "Wiederholen: „Keller“ wiederhergestellt" })
    .click();
  await expect.poll(async () => (await stored("Keller")).trashed).toBe(true);

  await open(page, "/trash");
  await button(page, "Wiederherstellen: Keller").click();
  await button(page, "Rückgängig").click();
  await expect.poll(async () => (await stored("Keller")).trashed).toBe(true);
  await expect(page.getByRole("main").getByRole("heading", { name: "Keller" })).toBeVisible();
});

test("undoing a creation moves the task to the trash, only once", async ({ page }) => {
  await withHistory(page, () =>
    change(page, "create", { title: "Versehen", tagNames: ["neu"], subtasks: [{ title: "Teil" }] }),
  );
  const made = "„Versehen“ angelegt, mit 2 weiteren Einträgen";
  await undoButton(page, made).dblclick();
  await expect(entry(page, made).first()).toContainText("Rückgängig gemacht");
  expect((await stored("Versehen")).trashed).toBe(true);
  expect((await stored("Teil")).trashed).toBe(true);
  // The task, its subtask and the tag, in one change.
  expect(await undos()).toBe(3);
  await expect(undoButton(page, made)).toHaveCount(0);
});

test("a change of the agent can be undone", async ({ page }) => {
  await open(page, "/tasks");
  const { id } = await change(page, "create", { title: "Bericht" });
  await change(page, "update", { title: "Bericht vom Agenten" }, id);
  await query("update audit_log set actor = 'mcp' where action = 'update'");
  await open(page, "/history");

  const byAgent = entry(page, "„Bericht vom Agenten“ geändert");
  await expect(byAgent).toContainText("Agent");
  await undoButton(page, "„Bericht vom Agenten“ geändert").click();
  await expect.poll(async () => !!(await stored("Bericht"))).toBe(true);
});

test("a conflict shows both values and changes nothing", async ({ page }) => {
  await open(page, "/tasks");
  const { id } = await change(page, "create", { title: "Eins" });
  await change(page, "update", { title: "Zwei" }, id);
  await change(page, "update", { title: "Drei" }, id);
  await open(page, "/history");

  const first = entry(page, "„Zwei“ geändert");
  await expect(first).toContainText("Seitdem weiter geändert.");
  await undoButton(page, "„Zwei“ geändert").click();
  const conflict = first.getByRole("group", { name: /^Nicht rückgängig gemacht/ });
  await expect(conflict).toContainText("In „Drei“:");
  await expect(conflict).toContainText("Diese Änderung hatte geschrieben: Zwei");
  await expect(conflict).toContainText("Jetzt steht da: Drei");
  expect(await violations(page)).toEqual([]);
  expect(await measure(page)).toEqual(fits);
  expect(await stored("Drei")).toBeTruthy();
  expect(await undos()).toBe(0);

  await button(conflict, "Verstanden").click();
  await expect(conflict).toBeHidden();
  await expect(first).toBeFocused();
});

test("a lost answer is called unknown, and trying again undoes only once", async ({ page }) => {
  await withHistory(page, () => change(page, "create", { title: "Funkloch" }));
  let lost = false;
  await page.route("**/api/history", async (route: Route) => {
    if (lost) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  // Reading again fails too, for now.
  await page.route("**/api/history?*", (route) => route.abort("internetdisconnected"));

  const made = "„Funkloch“ angelegt";
  await undoButton(page, made).click();
  await expect(entry(page, made).getByRole("alert")).toContainText("ist unbekannt");
  expect(await undos()).toBe(1);

  await undoButton(page, made).click();
  await expect(notice(page, "„Funkloch“ war schon rückgängig gemacht.")).toBeVisible();
  await expect(entry(page, made).first()).toContainText("Rückgängig gemacht");
  expect(await undos()).toBe(1);
});

test("an unanswered undo blocks neither navigation nor anything else", async ({ page }) => {
  await withHistory(page, () => change(page, "create", { title: "Langsam" }));
  const held: Route[] = [];
  await page.route("**/api/history", (route) => void held.push(route));

  const made = "„Langsam“ angelegt";
  await undoButton(page, made).click();
  await expect.poll(() => held.length).toBe(1);
  await expect(undoButton(page, made)).toHaveAttribute("aria-disabled", "true");
  expect(await warnsOnClose(page)).toBe(true);
  await toList(page, "Tags");
  await expect(page).toHaveURL("/tasks/tags");

  await held[0]!.continue();
  await expect(notice(page, "Rückgängig gemacht: „Langsam“.")).toBeVisible();
  await expect.poll(async () => (await stored("Langsam")).trashed).toBe(true);
  expect(await warnsOnClose(page)).toBe(false);
});

test("what was deleted for good says that it cannot be undone", async ({ page }) => {
  await open(page, "/tasks");
  const { id } = await change(page, "create", { title: "Geheim" });
  await change(page, "trash", {}, id);
  await open(page, "/trash");
  await button(page, "Endgültig löschen: Geheim").click();
  await button(page.getByRole("dialog"), "Endgültig löschen").click();
  await expect(page.getByRole("heading", { name: "Der Papierkorb ist leer" })).toBeVisible();

  await open(page, "/history");
  const gone = entry(page, "Aufgabe endgültig gelöscht");
  await expect(gone).toContainText("Endgültig Gelöschtes lässt sich nicht rückgängig machen.");
  await expect(list(page).getByRole("button", { name: /^(Rückgängig|Wiederholen):/ })).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText("Geheim");
});

test("older changes come on demand", async ({ page }) => {
  await withHistory(page, async () => {
    for (let n = 1; n <= 31; n++) await change(page, "create", { title: `Aufgabe ${n}` });
  });
  await expect(list(page).locator("> li")).toHaveCount(30);
  await page.getByRole("link", { name: "Ältere anzeigen" }).click();
  await expect(list(page).locator("> li")).toHaveCount(31);
  await expect(entry(page, "„Aufgabe 1“ angelegt")).toBeFocused();
});

test("a conflict about the trash says it in words", async ({ page }) => {
  await open(page, "/tasks");
  const { id } = await change(page, "create", { title: "Koffer", subtasks: [{ title: "Pass" }] });
  await change(page, "trash", {}, id);
  await open(page, "/trash");
  await button(page, "Wiederherstellen: Koffer").click();
  await expect.poll(async () => (await stored("Koffer")).trashed).toBe(false);
  await open(page, "/history");

  const trashed = "„Koffer“ in den Papierkorb gelegt, mit einem weiteren Eintrag";
  await undoButton(page, trashed).click();
  const conflict = entry(page, trashed).getByRole("group", { name: /^Nicht rückgängig gemacht/ });
  await expect(conflict).toContainText("Papierkorb");
  await expect(conflict).toContainText("Diese Änderung hatte geschrieben: im Papierkorb");
  await expect(conflict).toContainText("Jetzt steht da: nicht im Papierkorb");
  await expect(conflict).not.toContainText(/Weitere Angabe|\d{4}-\d\d-\d\d|[0-9a-f]{8}-[0-9a-f]{4}/);
  expect(await violations(page)).toEqual([]);
});

test("a retry that works withdraws the error of the message", async ({ page }) => {
  await open(page, "/tasks");
  await change(page, "create", { title: "Post" });
  await open(page, "/tasks");
  let lost = false;
  await page.route("**/api/history", async (route: Route) => {
    if (lost) return route.fallback();
    lost = true;
    await route.abort("connectionreset");
  });

  await page.getByRole("checkbox", { name: "Erledigt: Post", exact: true }).click();
  await button(page, "Rückgängig").click();
  await expect(notice(page, /ist unbekannt/)).toBeVisible();
  await page.getByRole("link", { name: "Zum Verlauf" }).click();
  await undoButton(page, "„Post“ erledigt").click();
  await expect(notice(page, "Rückgängig gemacht: „Post“.")).toBeVisible();
  await expect(notice(page, /ist unbekannt/)).toHaveCount(0);
});

test("fits 320 px with text twice as large", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await open(page, "/tasks");
  const { id } = await change(page, "create", { title: "Gartenschlauch" });
  await change(page, "update", { priority: "high" }, id);
  await open(page, "/history");
  for (const size of ["100%", "200%"]) {
    // Set from a script, which the content security policy allows.
    await page.evaluate((value) => void (document.documentElement.style.fontSize = value), size);
    const toggle = details(page, "„Gartenschlauch“ geändert");
    const undo = undoButton(page, "„Gartenschlauch“ geändert");
    const [left, right] = [(await toggle.boundingBox())!, (await undo.boundingBox())!];
    if (size === "100%") expect(right.y).toBe(left.y);
    expect(left.height).toBeGreaterThanOrEqual(44);
    expect(right.height).toBeGreaterThanOrEqual(44);
    await toggle.press("Enter");
    await expect(entry(page, "„Gartenschlauch“ geändert")).toContainText("Nachher: Hoch");
    expect(await measure(page)).toEqual(fits);
    await toggle.press("Tab");
    await expect(undo).toBeFocused();
    await toggle.press("Enter");
  }
});

test("is accessible and fits, in light and dark and in English", async ({ page }) => {
  await open(page, "/tasks");
  const project = await change(page, "project-create", { name: "Haushalt" });
  const { id } = await change(page, "create", { title: "x".repeat(120) });
  await change(page, "update", { notes: "lang ".repeat(300), projectId: project.id }, id);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page, "/history");
    for (const toggle of await list(page).getByRole("button", { name: /^Details:/ }).all()) {
      await toggle.click();
    }
    expect(await violations(page)).toEqual([]);
    expect(await measure(page)).toEqual(fits);
  }
  await query("update users set locale = 'en'");
  await page.context().addCookies([
    { name: "NEXT_LOCALE", value: "en", url: new URL(page.url()).origin },
  ]);
  await open(page, "/history");
  expect(await violations(page)).toEqual([]);
});
