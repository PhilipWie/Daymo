// A repeating task, from the dialog to its next occurrence. Every test starts
// with an empty list. The dates are years ahead, so that the day of the run,
// which the server takes as today, does not matter.
import { query } from "./support/database";
import { button, open } from "./support/task-views";
import { expect, test, type Page } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

async function clear() {
  await query("truncate focus_sessions, time_blocks, projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}
test.beforeEach(clear);
test.afterAll(clear);

const stored = () => query("select recurrence_rule as rule from tasks order by due_date, created_at");

const dialog = (page: Page) => page.getByRole("dialog");
const field = (page: Page, label: string) =>
  dialog(page).getByLabel(label, { exact: true }).and(page.locator("input, select, textarea"));
const openList = (page: Page) => page.getByRole("list", { name: "Offene Aufgaben" });

test("a task that repeats weekly gets its next date", async ({ page }) => {
  await open(page);
  await button(page, "Neue Aufgabe").click();
  await field(page, "Titel").fill("Blumen gießen");
  await field(page, "Fällig am").fill("2031-01-31");
  await field(page, "Wiederholen").selectOption({ label: "Wöchentlich" });
  const summary = dialog(page).locator("[data-repeat-summary]");
  await expect(summary).toContainText("Wöchentlich am Freitag");
  await expect(summary).toContainText("Danach: 07.02.2031 · 14.02.2031 · 21.02.2031");
  await button(dialog(page), "Speichern").click();

  await expect(openList(page)).toContainText("Wiederholt sich: Wöchentlich am Freitag");
  await openList(page).getByRole("checkbox", { name: "Erledigt: Blumen gießen", exact: true }).click();

  await expect(
    page
      .locator("p:not([role])")
      .filter({ hasText: "„Blumen gießen“ wiederholt sich: Nächste Wiederholung am 07.02.2031." }),
  ).toBeVisible();
  await expect(openList(page)).toContainText("Fällig am 07.02.2031");
  await expect(openList(page).getByRole("checkbox")).toHaveCount(1);
  expect((await stored()).map((task) => task.rule)).toEqual(["FREQ=WEEKLY", "FREQ=WEEKLY"]);
});
