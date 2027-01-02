// The main flow of the app: add a task, plan it, focus on it, complete it and
// see it in Today. On the real clock, as the server decides what today is.
import { query } from "./support/database";
import { button, open } from "./support/task-views";
import { expect, test } from "./support/test";

async function reset() {
  await query("truncate focus_sessions, time_blocks, projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}
test.beforeEach(reset);
test.afterAll(reset);

test("a task goes from quick add through a time block and focus to done", async ({ page }) => {
  const title = "Unterlagen sortieren";
  const [{ today }] = await query(
    "select to_char(now() at time zone 'Europe/Berlin', 'YYYY-MM-DD') as today",
  );
  await open(page, "/");

  const sentence = page.getByRole("textbox", { name: "Neue Aufgabe" });
  await sentence.fill(`${title} heute`);
  await expect(page.getByRole("region", { name: "So wird gespeichert" })).toBeVisible();
  await sentence.press("Enter");
  await expect(sentence).toHaveValue("");

  const todo = page.getByRole("region", { name: "Heute anstehend" });
  // The name of the row also has the time, once it is planned.
  const row = todo.getByRole("button", { name: new RegExp(`^${title}`) });
  await row.click();
  await button(page.getByRole("dialog"), "Mehr").click();
  await button(page.getByRole("dialog"), "Einplanen").click();
  const form = page.getByRole("dialog", { name: "Aufgabe einplanen" });
  // The form suggests the next half hour, which late in the evening is tomorrow.
  await form.getByLabel("Tag", { exact: true }).fill(today);
  await form.getByLabel("Beginn").fill("23:00");
  await form.getByLabel("Dauer in Minuten").fill("30");
  await form.locator('button[type="submit"]').click();
  await expect(form).toBeHidden();
  // The dialog of the task is still there.
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const entries = page
    .getByRole("region", { name: "Tagesplan" })
    .getByRole("list", { name: "Termine" });
  await expect(entries.getByRole("button", { name: new RegExp(`${title} 23:00`) })).toBeVisible();

  await row.click();
  await button(page.getByRole("dialog"), "Mehr").click();
  await button(page.getByRole("dialog"), `Fokus starten: ${title}`).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  const line = page.getByRole("main").getByRole("link", { name: new RegExp(`Zum Timer: ${title}`) });
  await line.click();
  const focus = page.getByRole("region", { name: "Im Fokus", exact: true });
  await expect(focus.getByRole("timer")).toBeVisible();
  await expect(focus.getByText(title)).toBeVisible();
  await button(focus, "Beenden").click();
  await expect(button(page, "Starten")).toBeVisible();

  await open(page, "/");
  await expect(line).toHaveCount(0);
  await todo.getByRole("checkbox", { name: new RegExp(title) }).click();
  // Completed tasks are folded away.
  const done = todo.locator("details");
  const struck = done.getByText(title, { exact: true });
  await done.locator("summary").click();
  await expect(struck).toHaveCSS("text-decoration-line", "line-through");
  // Also as the server has it.
  await page.reload();
  await done.locator("summary").click();
  await expect(struck).toHaveCSS("text-decoration-line", "line-through");
});
