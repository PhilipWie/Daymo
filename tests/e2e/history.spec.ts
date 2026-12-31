// The history and undoing. Every test starts with an empty database, so these
// run one after the other, see `playwright.config.ts`.
import { query } from "./support/database";
import { button, fits, measure, open, violations } from "./support/task-views";
import { expect, test, type Page } from "./support/test";

async function clear() {
  // The audit log first: a page of the history that is still being read locks it
  // first, so this waits for it instead of running into a deadlock.
  await query("truncate focus_sessions, time_blocks, audit_log, projects, tasks, tags, task_tags");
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
  await open(page, "/tasks/inbox");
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
/** The entries of all days. */
const entries = (page: Page) => list(page).locator("li[id^=change-]");
const entry = (page: Page, text: string) =>
  list(page).getByRole("listitem", { name: text, exact: true });
const undoButton = (page: Page, text: string) => button(page, `Rückgängig: ${text}`);
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string | RegExp) =>
  page.locator("p:not([role])").filter({ hasText: text });
const details = (page: Page, text: string) =>
  entry(page, text).getByRole("button", { name: `Details: ${text}`, exact: true });

test("an edit shows its old and new values and can be undone and redone", { tag: "@phone" }, async ({ page }) => {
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
  const original = entries(page).nth(1);
  await expect(original.getByRole("link", { name: "Rückgängig gemacht" })).toBeVisible();
  await expect(original).toBeFocused();
  await expect(original.getByRole("button", { name: /^(Rückgängig|Wiederholen):/ })).toHaveCount(0);
  expect((await stored("Blumen gießen")).priority).toBe("none");

  const undo = entries(page).first();
  await expect(undo.getByRole("link", { name: /Macht die Änderung vom .* \(Du\)/ })).toBeVisible();
  await undo.getByRole("button", { name: /^Wiederholen:/ }).click();
  await expect.poll(async () => (await stored("Blumen gießen")).priority).toBe("high");
});

test("a conflict shows both values and changes nothing", async ({ page }) => {
  await open(page, "/tasks/inbox");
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
