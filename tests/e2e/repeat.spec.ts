// Repeating tasks in the dialog, the list and the trash. Every test starts with an
// empty list. The dates are years ahead, so that the day of the run, which the
// server takes as today, does not matter.
import { query } from "./support/database";
import { button, fits, loseAnswer, measure, open, toList, violations } from "./support/task-views";
import { expect, test, type Page } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

async function clear() {
  await query("truncate projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}
test.beforeEach(clear);
test.afterAll(clear);

async function seed(title: string, date: string, rule: string | null = null) {
  const repeats = rule ? `'${rule}', '${date}'` : "null, null";
  await query(
    `insert into tasks (title, due_date, recurrence_rule, recurrence_start, position)
     values ('${title}', '${date}', ${repeats}, 1)`,
  );
}

/** The next dates and words, as screen readers get them. */
const spoken = (page: Page) => dialog(page).getByRole("status").first();

const stored = () =>
  query(
    `select title, status, due_date::text as date, recurrence_rule as rule,
       deleted_at is not null as trashed
     from tasks order by due_date, created_at`,
  );

const dialog = (page: Page) => page.getByRole("dialog");
const field = (page: Page, label: string) =>
  dialog(page).getByLabel(label, { exact: true }).and(page.locator("input, select, textarea"));
const save = (page: Page) => button(dialog(page), "Speichern");
const summary = (page: Page) => dialog(page).locator("[data-repeat-summary]");
const openList = (page: Page) => page.getByRole("list", { name: "Offene Aufgaben" });
const completedList = (page: Page) => page.getByRole("list", { name: "Erledigte Aufgaben" });
const checkbox = (page: Page, title = "Blumen gießen") =>
  openList(page).getByRole("checkbox", { name: `Erledigt: ${title}`, exact: true });
/** The text in the box of a notification, not the announcement. */
const notice = (page: Page, text: string) =>
  page.locator("p:not([role])").filter({ hasText: text });

async function newTask(page: Page, date: string) {
  await open(page);
  await button(page, "Neue Aufgabe").click();
  await field(page, "Titel").fill("Blumen gießen");
  if (date) await field(page, "Fällig am").fill(date);
}

type Case = {
  name: string;
  date: string;
  choose: (page: Page) => Promise<unknown>;
  rule: string;
  words: string;
  dates: string;
  next: string;
  hint?: string;
};

const custom = async (page: Page, unit: string, every = "1") => {
  await field(page, "Wiederholen").selectOption({ label: "Benutzerdefiniert" });
  await field(page, "Einheit").selectOption({ label: unit });
  await field(page, "Alle").fill(every);
};
const preset = (label: string) => (page: Page) =>
  field(page, "Wiederholen").selectOption({ label });

const cases: Case[] = [
  {
    name: "daily over a month end",
    date: "2031-01-31",
    choose: preset("Täglich"),
    rule: "FREQ=DAILY",
    words: "Täglich",
    dates: "Danach: 01.02.2031 · 02.02.2031 · 03.02.2031",
    next: "01.02.2031",
  },
  {
    name: "weekly",
    date: "2031-01-31",
    choose: preset("Wöchentlich"),
    rule: "FREQ=WEEKLY",
    words: "Wöchentlich am Freitag",
    dates: "Danach: 07.02.2031 · 14.02.2031 · 21.02.2031",
    next: "07.02.2031",
  },
  {
    name: "monthly on the 31st, which skips short months",
    date: "2031-01-31",
    choose: preset("Monatlich"),
    rule: "FREQ=MONTHLY",
    words: "Monatlich am 31.",
    dates: "Danach: 31.03.2031 · 31.05.2031 · 31.07.2031",
    next: "31.03.2031",
    hint: "Monate ohne den 31. werden übersprungen.",
  },
  {
    name: "a custom day of the month",
    date: "2031-01-15",
    choose: async (page) => {
      await custom(page, "Monate");
      await field(page, "Tag im Monat").fill("31");
    },
    rule: "FREQ=MONTHLY;BYMONTHDAY=31",
    words: "Monatlich am 31.",
    dates: "Danach: 31.01.2031 · 31.03.2031 · 31.05.2031",
    next: "31.01.2031",
  },
  {
    name: "every two weeks on two weekdays",
    date: "2031-01-06",
    choose: async (page) => {
      await custom(page, "Wochen", "2");
      await dialog(page).getByRole("checkbox", { name: "Montag" }).check();
      await dialog(page).getByRole("checkbox", { name: "Mittwoch" }).check();
    },
    rule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE",
    words: "Alle 2 Wochen am Montag und Mittwoch",
    dates: "Danach: 08.01.2031 · 20.01.2031 · 22.01.2031",
    next: "08.01.2031",
  },
  {
    name: "yearly on 29 February",
    date: "2032-02-29",
    choose: preset("Jährlich"),
    rule: "FREQ=YEARLY",
    words: "Jährlich am 29. Februar",
    dates: "Danach: 29.02.2036 · 29.02.2040 · 29.02.2044",
    next: "29.02.2036",
    hint: "Nur in Schaltjahren.",
  },
];

for (const { name, date, choose, rule, words, dates, next, hint } of cases) {
  test(`a task that repeats ${name} gets its next date`, async ({ page }) => {
    await newTask(page, date);
    await choose(page);
    await expect(summary(page)).toContainText(words);
    await expect(summary(page)).toContainText(dates);
    if (hint) await expect(summary(page)).toContainText(hint);
    await save(page).click();

    await expect(openList(page)).toContainText(`Wiederholt sich: ${words}`);
    await checkbox(page).click();

    await expect(
      notice(page, `„Blumen gießen“ wiederholt sich: Nächster Termin am ${next}.`),
    ).toBeVisible();
    await expect(openList(page)).toContainText(`Fällig am ${next}`);
    await expect(openList(page).getByRole("checkbox")).toHaveCount(1);
    expect(await stored()).toHaveLength(2);
    expect((await stored()).map((task) => task.rule)).toEqual([rule, rule]);
  });
}

test("a series with an end stops, and says so", async ({ page }) => {
  await newTask(page, "2031-03-01");
  await custom(page, "Tage");
  await field(page, "Endet").selectOption({ label: "Nach einer Anzahl" });
  await field(page, "Anzahl der Termine").fill("2");
  await expect(summary(page)).toContainText("Täglich, insgesamt 2 Mal");
  await expect(summary(page)).toContainText("Danach: 02.03.2031");
  await save(page).click();

  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  // What has just appeared cannot be completed: it would be a double click.
  await page.waitForTimeout(600);
  await checkbox(page).click();

  await expect(
    notice(page, "„Blumen gießen“ war der letzte Termin: Die Serie ist beendet."),
  ).toBeVisible();
  await expect(openList(page)).toHaveCount(0);
  expect(await stored()).toHaveLength(2);
});

test("an end date before the next one is shown before saving", async ({ page }) => {
  await newTask(page, "2031-03-01");
  await custom(page, "Wochen");
  await field(page, "Endet").selectOption({ label: "An einem Datum" });
  await field(page, "Letztes Datum").fill("2031-03-05");

  await expect(summary(page)).toContainText("bis 05.03.2031");
  await expect(summary(page)).toContainText("Kein weiterer Termin");

  await field(page, "Letztes Datum").fill("2031-02-01");
  await save(page).click();
  await expect(field(page, "Letztes Datum")).toHaveAccessibleDescription(
    "Das Ende liegt vor dem Fälligkeitsdatum.",
  );
  expect(await stored()).toEqual([]);
});

test("unusable numbers are explained at their field", async ({ page }) => {
  await newTask(page, "2031-03-01");
  await custom(page, "Monate", "0");

  await save(page).click();
  await expect(field(page, "Alle")).toHaveAccessibleDescription(
    "Gib eine ganze Zahl von 1 bis 999 ein.",
  );
  await expect(field(page, "Alle")).toBeFocused();

  await field(page, "Alle").fill("1");
  await field(page, "Tag im Monat").fill("40");
  await save(page).click();
  await expect(field(page, "Tag im Monat")).toHaveAccessibleDescription(
    /Gib einen Tag von 1 bis 31 ein\./,
  );
  expect(await stored()).toEqual([]);
});

for (const [zone, day, iso] of [
  ["Pacific/Kiritimati", "11.03.2031", "2031-03-11"],
  ["America/Los_Angeles", "10.03.2031", "2031-03-10"],
] as const) {
  test(`without a date, today in ${zone} is proposed`, async ({ page }) => {
    await query(`update users set timezone = '${zone}'`);
    await page.clock.setFixedTime(new Date("2031-03-10T23:30:00Z"));
    await newTask(page, "");

    await preset("Täglich")(page);

    await expect(field(page, "Fällig am")).toHaveValue(iso);
    await expect(summary(page)).toContainText(
      `Eine Wiederholung braucht ein Fälligkeitsdatum, daher ist ${day}, heute, eingetragen.`,
    );
    // Removing the date removes the repetition, as it does the time.
    await button(dialog(page), "Datum entfernen").click();
    await expect(field(page, "Wiederholen")).toHaveValue("never");
  });
}

test("a quick double click creates one next occurrence", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await open(page);

  await checkbox(page).dblclick();

  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await page.waitForLoadState("networkidle");
  expect((await stored()).map((task) => task.status)).toEqual(["completed", "open"]);
});

test("a lost answer is said to be unknown and repeats nothing twice", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await open(page);
  await loseAnswer(page);

  await checkbox(page).click();

  await expect(notice(page, "wurde vielleicht nicht gespeichert")).toBeVisible();
  // The list is read again.
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  expect(await stored()).toHaveLength(2);
});

test("completing on two devices creates one next occurrence", async ({ page, context }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  const other = await context.newPage();
  await open(page);
  await open(other);

  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await checkbox(other).click();

  await expect(notice(other, "Nächster Termin am 02.03.2031.")).toBeVisible();
  await expect(openList(other)).toContainText("Fällig am 02.03.2031");
  expect(await stored()).toHaveLength(2);
});

test("reopening says what happens to the next occurrence", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await open(page);
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await page.locator("summary").click();
  const reopen = completedList(page).getByRole("checkbox");

  await reopen.click();

  await expect(
    notice(page, "Der nächste Termin von „Blumen gießen“ am 02.03.2031 wurde zurückgenommen."),
  ).toBeVisible();
  await expect(openList(page)).toContainText("Fällig am 01.03.2031");
  await expect(openList(page)).not.toContainText("02.03.2031");

  // The same one comes back, and stays once the user has changed it.
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await button(openList(page), "Blumen gießen").click();
  await field(page, "Notizen").fill("Auch im Flur");
  await save(page).click();
  await expect(dialog(page)).toBeHidden();
  await reopen.click();

  await expect(notice(page, "bleibt, weil er geändert wurde.")).toBeVisible();
  await expect(openList(page).getByRole("checkbox")).toHaveCount(2);
  expect(await stored()).toHaveLength(2);
});

test("the dialog says what an edit applies to, and keeps the rule", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=WEEKLY;BYDAY=SA");
  await open(page);
  await button(openList(page), "Blumen gießen").click();

  await expect(field(page, "Wiederholen")).toHaveValue("custom");
  await expect(summary(page)).toContainText(
    "Änderungen gelten für diese Aufgabe und alle, die aus ihr folgen.",
  );
  await field(page, "Titel").fill("Kräuter gießen");
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  expect(await stored()).toMatchObject([{ title: "Kräuter gießen", rule: "FREQ=WEEKLY;BYDAY=SA" }]);
});

test("a rule that the form cannot show is kept until another is chosen", async ({ page }) => {
  const rule = "FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO";
  await seed("Blumen gießen", "2031-03-03", rule);
  await open(page);
  await expect(openList(page)).toContainText("Wiederholt sich: Eigene Regel");
  await button(openList(page), "Blumen gießen").click();

  await expect(summary(page)).toContainText(rule);
  await field(page, "Titel").fill("Kräuter gießen");
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  expect(await stored()).toMatchObject([{ title: "Kräuter gießen", rule }]);
});

test("a subtask is not offered a repetition", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01");
  await query(
    `insert into tasks (title, parent_id, position) select 'Kanne füllen', id, 1 from tasks`,
  );
  await open(page);

  await button(openList(page), "Kanne füllen").click();

  await expect(dialog(page)).toContainText("Unteraufgaben wiederholen sich nicht einzeln.");
  await expect(field(page, "Wiederholen")).toHaveCount(0);
});

test("the rule is in words in English too", async ({ page }) => {
  await query("update users set locale = 'en'");
  await seed("Water the plants", "2031-03-03", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE");
  await open(page);

  await expect(page.getByRole("list", { name: "Open tasks" })).toContainText(
    "Repeats: Every 2 weeks on Monday and Wednesday",
  );
});

test("an occurrence that was taken back is restored only after a warning", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await open(page);
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await page.locator("summary").click();
  await completedList(page).getByRole("checkbox").click();
  await expect(notice(page, "wurde zurückgenommen.")).toBeVisible();

  await toList(page, "Papierkorb");
  const entry = page.getByRole("list", { name: "Einträge im Papierkorb" }).getByRole("listitem");
  await expect(entry).toContainText(
    "Zurückgenommen, weil der vorherige Termin wieder geöffnet wurde.",
  );
  const restore = button(entry, "Wiederherstellen: Blumen gießen");
  await restore.click();
  await expect(entry.getByRole("alert")).toContainText("zwei offene Kopien");
  await expect(button(entry, "Im Papierkorb lassen")).toBeFocused();
  expect(await violations(page)).toEqual([]);
  expect(await measure(page)).toEqual(fits);

  await button(entry, "Im Papierkorb lassen").click();
  await expect(restore).toBeFocused();
  await restore.click();
  await button(entry, "Trotzdem wiederherstellen").click();

  await expect(entry).toHaveCount(0);
  const openCopies = async () =>
    (await stored()).filter((task) => task.status === "open" && !task.trashed).length;
  await expect.poll(openCopies).toBe(2);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`the custom repetition is accessible and fits, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await newTask(page, "2031-01-15");
    await custom(page, "Wochen", "2");
    await field(page, "Endet").selectOption({ label: "Nach einer Anzahl" });
    await field(page, "Anzahl der Termine").fill("5");
    await expect(summary(page)).toContainText("Danach:");

    expect(await violations(page)).toEqual([]);
    const size = await measure(page);
    // The boxes of the weekdays are small, their labels are the target.
    expect({ ...size, small: size.small.filter((html) => !html.includes('"weekdays"')) }).toEqual(
      fits,
    );
    const labels = dialog(page).locator("label:has(input[name=weekdays])");
    for (const label of await labels.all()) {
      expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });
}

test("with the keyboard, the focus moves on and the next occurrence appears", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await query(`insert into tasks (title, position) values ('Brot backen', 2)`);
  await open(page);

  await checkbox(page).focus();
  await page.keyboard.press("Space");

  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await expect(checkbox(page, "Brot backen")).toBeFocused();
  // It takes the place of the completed one.
  await expect(openList(page).locator("[data-title]")).toHaveText(["Blumen gießen", "Brot backen"]);
});

test("the route of the preview needs a session and usable input", async ({
  page,
  browser,
  baseURL,
}) => {
  const good = "rule=FREQ%3DDAILY&start=2031-03-01&dueDate=2031-03-01";
  const ask = (query: string) => page.request.get(`/api/tasks/preview?${query}`);
  expect(await (await ask(good)).json()).toEqual({
    dates: ["2031-03-02", "2031-03-03", "2031-03-04"],
  });
  for (const bad of ["", "rule=FREQ%3DHOURLY&start=2031-03-01&dueDate=2031-03-01", `${good}&x=1`]) {
    expect((await ask(bad)).status(), bad).toBe(400);
  }
  expect((await ask(`${good}&task=1`)).status()).toBe(400);

  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  expect((await context.request.get(`/api/tasks/preview?${good}`)).status()).toBe(401);
  await context.close();
});

test("a next occurrence that has just appeared is not completed", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await page.clock.setFixedTime(new Date("2031-02-01T12:00:00Z"));
  await open(page);
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");

  // No time has passed: this is still the double click.
  await checkbox(page).click();
  await page.waitForLoadState("networkidle");
  expect((await stored()).map((task) => task.status)).toEqual(["completed", "open"]);

  await page.clock.setFixedTime(new Date("2031-02-01T12:00:01Z"));
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 03.03.2031");
});

const editFirst = async (page: Page) => {
  await open(page);
  await button(openList(page), "Blumen gießen").click();
};

for (const restart of [false, true]) {
  test(`a corrected date ${restart ? "can start the series again" : "keeps the rhythm"}`, async ({
    page,
  }) => {
    await seed("Blumen gießen", "2031-03-03", "FREQ=YEARLY");
    await editFirst(page);
    const choice = dialog(page).getByRole("checkbox", {
      name: "Serie ab diesem Datum neu beginnen",
    });
    await expect(choice).toHaveCount(0);

    await field(page, "Fällig am").fill("2031-03-04");
    await expect(choice).not.toBeChecked();
    await expect(summary(page)).toContainText("Sonst bleibt der Rhythmus");
    if (restart) await choice.check();
    const year = restart ? "04.03.2032" : "03.03.2032";
    await expect(summary(page)).toContainText(`Danach: ${year}`);
    expect(await violations(page)).toEqual([]);
    await save(page).click();
    await expect(dialog(page)).toBeHidden();

    await checkbox(page).click();
    await expect(notice(page, `Nächster Termin am ${year}.`)).toBeVisible();
  });
}

test("adding a subtask to a completed task says what was taken back", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await open(page);
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await page.locator("summary").click();
  await button(completedList(page), "Blumen gießen").click();

  await dialog(page).getByPlaceholder("Neue Unteraufgabe").fill("Kanne füllen");
  await dialog(page).getByPlaceholder("Neue Unteraufgabe").press("Enter");

  await expect(
    notice(page, "Der nächste Termin von „Blumen gießen“ am 02.03.2031 wurde zurückgenommen."),
  ).toBeVisible();
});

test("restoring a subtask says what was taken back", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await query(
    `insert into tasks (title, parent_id, position, deleted_at)
     select 'Kanne füllen', id, 1, now() from tasks`,
  );
  await open(page);
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");

  await toList(page, "Papierkorb");
  await button(page.getByRole("main"), "Wiederherstellen: Kanne füllen").click();

  await expect(notice(page, "am 02.03.2031 wurde zurückgenommen.")).toBeVisible();
});

test("the preview promises nothing after the next one was deleted", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await open(page);
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await button(openList(page), "Blumen gießen").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(openList(page).getByRole("checkbox")).toHaveCount(0);
  await page.locator("summary").click();
  await completedList(page).getByRole("checkbox").click();
  // Saved, before the page is loaded again.
  await expect.poll(async () => (await stored())[0].status).toBe("open");
  await editFirst(page);

  await expect(summary(page)).toContainText("Du hast den nächsten Termin gelöscht");
  await expect(summary(page)).not.toContainText("Danach:");

  // Another rule begins a new series.
  await field(page, "Wiederholen").selectOption({ label: "Wöchentlich" });
  await expect(summary(page)).toContainText("Danach: 08.03.2031");
  await save(page).click();
  await expect(dialog(page)).toBeHidden();
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 08.03.2031");
});

test("what the dialog fills in and shows is announced once it has settled", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2031-03-10T12:00:00Z"));
  await newTask(page, "");
  await expect(spoken(page)).toHaveText("");

  await preset("Täglich")(page);

  await expect(spoken(page)).toContainText("daher ist 10.03.2031, heute, eingetragen.");
  await expect(spoken(page)).toContainText("Täglich Danach: 11.03.2031");
});

test("the repetition comes back with a retyped date", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await editFirst(page);

  await field(page, "Fällig am").fill("");
  await field(page, "Fällig am").blur();
  await expect(field(page, "Wiederholen")).toHaveValue("never");
  await field(page, "Fällig am").fill("2031-03-05");

  await expect(field(page, "Wiederholen")).toHaveValue("daily");
});

test("a changed rule with a count says that it begins again", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY;COUNT=10");
  await editFirst(page);
  const again = "Die Anzahl von 10 beginnt ab diesem Fälligkeitsdatum neu.";
  await expect(summary(page)).not.toContainText(again);

  await field(page, "Alle").fill("2");

  await expect(summary(page)).toContainText(again);
});

test("an end before the start is explained at once", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY;UNTIL=20310401");
  await editFirst(page);
  let asked = false;
  page.on("request", (request) => {
    if (request.method() === "POST") asked = true;
  });

  await field(page, "Letztes Datum").fill("2031-02-01");
  await save(page).click();

  await expect(field(page, "Letztes Datum")).toBeFocused();
  await expect(field(page, "Letztes Datum")).toHaveAccessibleDescription(
    "Das Ende liegt vor dem Fälligkeitsdatum.",
  );
  expect(asked).toBe(false);
});

test("a rule that cannot be calculated is completed, and says why nothing follows", async ({
  page,
}) => {
  await seed("Blumen gießen", "2031-03-03", "FREQ=MONTHLY;BYSETPOS=1;BYDAY=MO");
  await open(page);

  await checkbox(page).click();

  await expect(notice(page, "Daymo kann die Wiederholungsregel nicht berechnen")).toBeVisible();
  await expect(openList(page)).toHaveCount(0);
});

test("a restart chosen after a lost answer is still saved", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-03", "FREQ=YEARLY");
  await editFirst(page);
  await loseAnswer(page);
  await field(page, "Fällig am").fill("2031-03-04");
  await save(page).click();
  await expect(dialog(page).getByRole("alert")).toContainText("vielleicht nicht gespeichert");

  await dialog(page).getByRole("checkbox", { name: "Serie ab diesem Datum neu beginnen" }).check();
  await save(page).click();

  await expect(dialog(page)).toBeHidden();
  await expect
    .poll(() => query("select recurrence_start::text as start from tasks"))
    .toEqual([{ start: "2031-03-04" }]);
});

test("deleting for good counts the occurrence that was taken back", async ({ page }) => {
  await seed("Blumen gießen", "2031-03-01", "FREQ=DAILY");
  await open(page);
  await checkbox(page).click();
  await expect(openList(page)).toContainText("Fällig am 02.03.2031");
  await page.locator("summary").click();
  await completedList(page).getByRole("checkbox").click();
  await expect(notice(page, "wurde zurückgenommen.")).toBeVisible();
  await button(openList(page), "Blumen gießen").click();
  await button(dialog(page), "In den Papierkorb").click();
  await expect(openList(page)).toHaveCount(0);

  await toList(page, "Papierkorb");
  await button(page.getByRole("main"), "Endgültig löschen: Blumen gießen").click();

  await expect(dialog(page)).toContainText("zusammen mit 1 weiteren Aufgabe");
  await button(dialog(page), "Endgültig löschen").click();
  await expect.poll(() => stored()).toEqual([]);
});
