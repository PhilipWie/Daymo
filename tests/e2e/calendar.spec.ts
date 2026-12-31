// The calendar with an event and a due task, on a wide screen and at 320 px.
// The dates are years ahead, so that the day of the run does not matter.
import { query } from "./support/database";
import { fits, measure, open, violations } from "./support/task-views";
import { expect, test } from "./support/test";

async function clear() {
  await query("truncate focus_sessions, time_blocks, event_exceptions, events, projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}
test.beforeAll(async () => {
  await clear();
  await query(
    `insert into events (calendar_id, title, all_day, starts_at, ends_at, timezone)
     values ((select id from calendars limit 1), 'Zahnreinigung', false,
       '2031-03-12 09:00+01', '2031-03-12 10:30+01', 'Europe/Berlin')`,
  );
  await query(
    `insert into events (calendar_id, title, all_day, starts_at, ends_at, timezone)
     values ((select id from calendars limit 1), 'Anruf', false,
       '2031-03-12 11:00+01', '2031-03-12 11:30+01', 'Europe/Berlin')`,
  );
  await query(
    "insert into tasks (title, due_date, position) values ('Müll rausbringen', '2031-03-12', 1)",
  );
});
test.afterAll(clear);

const week = "/calendar?view=week&date=2031-03-12";

test("week, day and month show the event and the task, and back returns", async ({ page }) => {
  await open(page, week);
  const day = page.getByRole("region", { name: "Mittwoch, 12. März" });
  const event = day.getByRole("button", { name: "Zahnreinigung 09:00 – 10:30" });
  const task = day.getByRole("link", { name: /Müll rausbringen/ });
  await expect(event).toBeVisible();
  await expect(task).toBeVisible();
  expect(await violations(page)).toEqual([]);

  await event.click();
  const title = page.getByRole("dialog").getByRole("textbox", { name: "Titel" });
  await expect(title).toHaveValue("Zahnreinigung");
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.getByRole("link", { name: "Tag", exact: true }).click();
  await expect(page).toHaveURL("/calendar?view=day&date=2031-03-12");
  await expect(event).toBeVisible();

  await page.keyboard.press("m");
  await expect(page).toHaveURL("/calendar?view=month&date=2031-03-12");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("März 2031");
  await expect(page.getByRole("button", { name: /Zahnreinigung/ })).toBeVisible();
  expect(await violations(page)).toEqual([]);

  await page.goBack();
  await expect(page).toHaveURL("/calendar?view=day&date=2031-03-12");
  await page.goBack();
  await expect(page).toHaveURL(week);
  await expect(task).toBeVisible();
});

test("fits 320 px, with the day first and the month as numbers and a list", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });

  await open(page, "/calendar?date=2031-03-12");
  await expect(page.getByRole("button", { name: /Zahnreinigung/ })).toBeVisible();
  // The day, and the tasks that are not planned.
  await expect(page.getByRole("region")).toHaveCount(2);
  expect((await measure(page)).overflow).toBe(0);
  expect(await violations(page)).toEqual([]);
  const short = await page.getByRole("button", { name: /Anruf/ }).boundingBox();
  expect(short!.height).toBeGreaterThanOrEqual(44);

  // Many tasks scroll above the axis. Going back to the first shows it again.
  await query(
    `insert into tasks (title, due_date, position)
     select 'Karton ' || n, '2031-03-20', 10 + n from generate_series(1, 6) n`,
  );
  await open(page, "/calendar?date=2031-03-20");
  const boxes = page.getByRole("link", { name: /Karton/ });
  await boxes.first().focus();
  for (let i = 1; i < 6; i += 1) await page.keyboard.press("Tab");
  await expect(boxes.last()).toBeFocused();
  await expect(boxes.first()).not.toBeInViewport();
  for (let i = 1; i < 6; i += 1) await page.keyboard.press("Shift+Tab");
  await expect(boxes.first()).toBeFocused();
  await expect(boxes.first()).toBeInViewport({ ratio: 0.9 });

  await open(page, week);
  await expect(page.getByRole("button", { name: /Zahnreinigung/ })).toBeVisible();
  expect((await measure(page)).overflow).toBe(0);
  expect(await violations(page)).toEqual([]);

  await open(page, "/calendar?view=month&date=2031-03-12");
  await expect(page.getByRole("list", { name: "Einträge" })).toContainText("Zahnreinigung");
  expect(await measure(page)).toEqual(fits);
  expect(await violations(page)).toEqual([]);
});
