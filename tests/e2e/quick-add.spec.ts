// Quick add. The clock of the browser is fixed, so that the day of the run does
// not matter. Every test starts with empty lists, see `playwright.config.ts`.
import { query } from "./support/database";
import { logIn, submitLogin } from "./support/login";
import { destinations } from "./support/pages";
import { button, fits, loseAnswer, measure, open, violations } from "./support/task-views";
import { expect, test, type Page } from "./support/test";

// The worker would answer instead of `page.route`.
test.use({ serviceWorkers: "block" });

// Friday, 10 May 2030, 13:00 in Berlin.
const now = new Date("2030-05-10T11:00:00Z");

async function reset() {
  await query("truncate projects, tasks, tags, task_tags, audit_log");
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}
test.beforeEach(async ({ page }) => {
  await reset();
  await page.clock.setFixedTime(now);
});
test.afterAll(reset);

const tasks = () =>
  query(
    `select t.title, t.priority, t.due_date::text as date, t.due_time::text as time,
       t.recurrence_rule as rule, p.name as project,
       (select string_agg(tags.name, ',' order by tags.name) from task_tags
          join tags on tags.id = task_tags.tag_id where task_id = t.id) as tags
     from tasks t left join projects p on p.id = t.project_id order by t.created_at, t.title`,
  );
const addProject = async (name: string) => {
  const [row] = await query(
    `insert into projects (name, color, position) values ('${name}', '#64748b', 1) returning id`,
  );
  return row!.id as string;
};

const trigger = (page: Page, name = "Schnell erfassen") => button(page, name);
const quickAdd = (page: Page, name = "Schnell erfassen") => page.getByRole("dialog", { name });
const input = (page: Page) => page.getByRole("textbox", { name: "Neue Aufgabe in einem Satz" });
const taskDialog = (page: Page) => page.getByRole("dialog", { name: "Neue Aufgabe" });

/** The recognised parts as they are shown, by their labels. */
const shown = (page: Page) =>
  page.locator("dialog[open] dl > div").evaluateAll((rows) =>
    Object.fromEntries(
      rows.map((row) => [
        row.querySelector("dt")!.textContent,
        row.querySelector("dd")!.textContent,
      ]),
    ),
  );

async function start(page: Page, path = "/tasks") {
  await open(page, path);
  await trigger(page).click();
  await expect(input(page)).toBeFocused();
}

async function type(page: Page, text: string) {
  await input(page).fill(text);
  await expect(page.getByRole("region", { name: "So wird gespeichert" })).toBeVisible();
}

async function enter(page: Page) {
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
}

test("a sentence becomes a task, shown before it is saved", async ({ page }) => {
  await start(page);
  await type(page, "Zahnarzt morgen 14 Uhr");

  expect(await shown(page)).toEqual({
    Titel: "Zahnarzt",
    "Fällig am": "Sa., 11. Mai 2030",
    Uhrzeit: "14:00",
    Projekt: "Eingang",
  });
  expect(await tasks()).toEqual([]);
  await expect(page.getByRole("status").filter({ hasText: "Erkannt:" })).toHaveText(
    "Erkannt: Fällig am Sa., 11. Mai 2030, Uhrzeit 14:00, Projekt Eingang",
  );
  await enter(page);

  await expect(input(page)).toBeFocused();
  await expect(quickAdd(page)).toContainText("„Zahnarzt“ angelegt.");
  expect(await tasks()).toMatchObject([
    { title: "Zahnarzt", date: "2030-05-11", time: "14:00:00", project: null },
  ]);
  // Ready for the next one.
  await type(page, "Milch");
  await enter(page);
  await expect.poll(async () => (await tasks()).length).toBe(2);

  await quickAdd(page).getByRole("link", { name: "Liste ansehen" }).click();
  await expect(quickAdd(page)).toBeHidden();
  await expect(page.getByRole("main")).toContainText("Zahnarzt");
});

test("English input works, also with the German interface and the other way", async ({ page }) => {
  await start(page);
  await type(page, "dentist tomorrow 2pm");
  expect(await shown(page)).toMatchObject({
    Titel: "dentist",
    "Fällig am": "Sa., 11. Mai 2030",
    Uhrzeit: "14:00",
  });
  await enter(page);
  await expect.poll(async () => (await tasks()).length).toBe(1);

  await query("update users set locale = 'en'");
  await page.context().addCookies([{ name: "daymo-locale", value: "en", url: page.url() }]);
  await open(page);
  await trigger(page, "Quick add").click();
  const field = page.getByRole("textbox", { name: "New task in one sentence" });
  await field.fill("Zahnarzt morgen 14 Uhr");
  await expect(quickAdd(page, "Quick add")).toContainText("Sat, 11 May 2030");
  await field.press("Enter");
  await expect.poll(async () => (await tasks()).map((task) => task.title)).toEqual([
    "dentist",
    "Zahnarzt",
  ]);
});

test("every kind of part is named, and each can be removed", async ({ page }) => {
  await addProject("Haus");
  await query("insert into tags (name) values ('Garten')");
  await start(page);
  await type(page, "Gießen jeden Montag 8 Uhr !hoch @haus #garten #neu");

  expect(await shown(page)).toMatchObject({
    Titel: "Gießen",
    "Fällig am": "Mo., 13. Mai 2030",
    Uhrzeit: "08:00",
    Priorität: "Hoch",
    Projekt: "Haus",
  });
  const region = page.getByRole("region", { name: "So wird gespeichert" });
  await expect(region).toContainText("Wiederholen");
  await expect(region).toContainText("Montag");
  await expect(region).toContainText("Garten");
  await expect(region).toContainText("neu (neu)");

  const remove = (part: RegExp) => quickAdd(page).getByRole("button", { name: part });
  await remove(/^Entfernen: Uhrzeit/).click();
  await expect(input(page)).toBeFocused();
  expect((await shown(page)).Titel).toBe("Gießen 8 Uhr");
  await remove(/^Entfernen: Tag neu/).click();
  await remove(/^Entfernen: Priorität/).click();
  await remove(/^Entfernen: Projekt/).click();
  expect(await shown(page)).toMatchObject({
    Titel: "Gießen 8 Uhr !hoch @haus #neu",
    Projekt: "Eingang",
  });
  await remove(/^Entfernen: Wiederholen/).click();
  expect((await shown(page)).Titel).toBe("Gießen jeden Montag 8 Uhr !hoch @haus #neu");
  await enter(page);

  await expect.poll(async () => (await tasks()).length).toBe(1);
  expect(await tasks()).toMatchObject([
    {
      title: "Gießen jeden Montag 8 Uhr !hoch @haus #neu",
      priority: "none",
      date: null,
      rule: null,
      project: null,
      tags: "Garten",
    },
  ]);
});

test("repetition, priority, project and tags are saved", async ({ page }) => {
  await addProject("Haus");
  await start(page);
  await type(page, "Gießen jeden Montag !hoch @Haus #balkon");
  await enter(page);
  await expect.poll(async () => (await tasks()).length).toBe(1);
  expect(await tasks()).toMatchObject([
    {
      title: "Gießen",
      priority: "high",
      date: "2030-05-13",
      rule: "FREQ=WEEKLY;BYDAY=MO",
      project: "Haus",
      tags: "balkon",
    },
  ]);
});

test("the open project takes the task, and an unknown one is not created", async ({ page }) => {
  const garden = await addProject("Garten");
  await start(page, `/tasks/projects/${garden}`);
  await expect(quickAdd(page)).toContainText("Kommt nach: Garten");
  await type(page, "Säen @Keller");

  await expect(quickAdd(page)).toContainText("Es gibt kein Projekt „Keller“");
  expect(await shown(page)).toMatchObject({ Titel: "Säen @Keller", Projekt: "Garten" });
  await enter(page);
  await expect.poll(async () => (await tasks()).length).toBe(1);
  expect(await tasks()).toMatchObject([{ title: "Säen @Keller", project: "Garten" }]);
  expect(await query("select name from projects")).toEqual([{ name: "Garten" }]);
});

test("what cannot be saved is explained at the field", async ({ page }) => {
  await start(page);
  await input(page).press("Enter");
  await expect(input(page)).toHaveAccessibleDescription(/Gib einen Titel ein\./);

  await type(page, `${"a".repeat(500)} zu viel`);
  await input(page).press("Enter");
  await expect(input(page)).toHaveAccessibleDescription(/Der Titel ist zu lang/);
  await expect(input(page)).toHaveValue(/zu viel$/);

  // With every part removed, the whole text is the title.
  await type(page, "morgen");
  await quickAdd(page).getByRole("button", { name: /^Entfernen: Fällig/ }).click();
  expect((await shown(page)).Titel).toBe("morgen");
  expect(await tasks()).toEqual([]);
});

test("more details opens the dialog with everything filled in", async ({ page }) => {
  await addProject("Haus");
  await start(page);
  await type(page, "Gießen morgen 8 Uhr jeden Tag !hoch @Haus #balkon");
  await quickAdd(page).getByRole("button", { name: "Mehr Angaben" }).click();

  await expect(quickAdd(page)).toBeHidden();
  const dialog = taskDialog(page);
  await expect(dialog.getByLabel("Titel", { exact: true })).toHaveValue("Gießen");
  await expect(dialog.getByLabel("Fällig am", { exact: true })).toHaveValue("2030-05-11");
  await expect(dialog.getByLabel("Uhrzeit", { exact: true })).toHaveValue("08:00");
  await expect(dialog.getByLabel("Priorität", { exact: true })).toHaveValue("high");
  await expect(dialog).toContainText("balkon");
  // Not lost by Escape.
  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("Eingaben verwerfen?");
  await button(dialog, "Weiter bearbeiten").click();
  await button(dialog, "Speichern").click();
  await expect.poll(async () => (await tasks()).length).toBe(1);
  expect(await tasks()).toMatchObject([
    { title: "Gießen", rule: "FREQ=DAILY", project: "Haus", tags: "balkon", time: "08:00:00" },
  ]);
});

test("Escape closes, asks if there is text, and the focus returns", async ({ page }) => {
  await start(page);
  await page.keyboard.press("Escape");
  await expect(quickAdd(page)).toBeHidden();
  await expect(trigger(page)).toBeFocused();

  await trigger(page).click();
  await input(page).fill("Angefangen");
  await page.keyboard.press("Escape");
  await expect(quickAdd(page)).toContainText("Eingaben verwerfen?");
  await page.keyboard.press("Escape");
  await expect(input(page)).toHaveValue("Angefangen");
  // The back button asks too and stays on the page.
  await page.goBack();
  await expect(quickAdd(page)).toContainText("Eingaben verwerfen?");
  await expect(page).toHaveURL("/tasks");
  await button(quickAdd(page), "Verwerfen").click();
  await expect(quickAdd(page)).toBeHidden();
  expect(await tasks()).toEqual([]);
});

test("what was shown is saved, also after midnight", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2030-05-10T21:59:00Z"));
  await start(page);
  await type(page, "Müll morgen");
  expect((await shown(page))["Fällig am"]).toBe("Sa., 11. Mai 2030");

  await page.clock.setFixedTime(new Date("2030-05-10T22:01:00Z"));
  await enter(page);
  await expect.poll(async () => (await tasks()).map((task) => task.date)).toEqual(["2030-05-11"]);
});

test("a lost answer creates no second task", async ({ page }) => {
  await start(page);
  await loseAnswer(page);
  await type(page, "Nur einmal morgen");
  await input(page).press("Enter");

  // It waits behind quick add, which says so.
  await expect(quickAdd(page)).toContainText("Eine Aufgabe wurde nicht gespeichert.");
  // Not said to be on its way at the same time.
  await expect(quickAdd(page)).not.toContainText("wird gespeichert");
  await button(quickAdd(page), "Ansehen").click();
  const dialog = taskDialog(page);
  await expect(dialog.getByRole("alert")).toContainText("vielleicht nicht gespeichert");
  await expect(dialog.getByLabel("Titel", { exact: true })).toHaveValue("Nur einmal");
  await expect(dialog.getByLabel("Fällig am", { exact: true })).toHaveValue("2030-05-11");
  await button(dialog, "Speichern").click();

  await expect(dialog).toBeHidden();
  // Quick add comes back.
  await expect(input(page)).toBeVisible();
  await expect(quickAdd(page)).not.toContainText("wird gespeichert");
  expect((await tasks()).map((task) => task.title)).toEqual(["Nur einmal"]);
});

test("a failed request keeps the input, also after quick add is closed", async ({ page }) => {
  await start(page);
  await page.route("**/api/tasks", (route) =>
    route.request().method() === "POST" ? route.abort("internetdisconnected") : route.fallback(),
  );
  await type(page, "Offline geschrieben");
  await enter(page);
  await type(page, "Schon die nächste");
  await expect(quickAdd(page)).toContainText("Eine Aufgabe wurde nicht gespeichert.");
  await button(quickAdd(page), "Ansehen").click();
  const dialog = taskDialog(page);
  await expect(dialog.getByLabel("Titel", { exact: true })).toHaveValue("Offline geschrieben");
  // Neither of the two is lost: the next one comes back after this one.
  await page.unroute("**/api/tasks");
  await button(dialog, "Speichern").click();
  await expect(input(page)).toHaveValue("Schon die nächste");
  await expect.poll(async () => (await tasks()).map((task) => task.title)).toEqual([
    "Offline geschrieben",
  ]);
});

test("an ended session keeps the input until after signing in again", async ({
  browser,
  baseURL,
  watch,
}) => {
  // A session of its own, which the test ends.
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    serviceWorkers: "block",
  });
  watch(context);
  const page = await context.newPage();
  await page.clock.setFixedTime(now);
  await logIn(page);
  await open(page, "/calendar");
  await context.clearCookies();
  // Nothing is loaded yet, so it says why there is no preview.
  await trigger(page).click();
  await input(page).fill("Gerettet morgen");
  await expect(quickAdd(page)).toContainText("Deine Sitzung ist beendet.");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("Gerettet morgen");

  const popup = page.waitForEvent("popup");
  await quickAdd(page).getByRole("link", { name: "In neuem Tab anmelden" }).click();
  const other = await popup;
  await submitLogin(other);
  await expect(other).toHaveURL("/");
  await other.close();
  await button(quickAdd(page), "Erneut versuchen").click();
  await expect(quickAdd(page)).toContainText("Sa., 11. Mai 2030");

  // A session that ends between typing and saving.
  await context.clearCookies();
  await enter(page);
  await button(quickAdd(page), "Ansehen").click();
  const dialog = taskDialog(page);
  await expect(dialog.getByLabel("Titel", { exact: true })).toHaveValue("Gerettet");
  await expect(dialog.getByRole("alert")).toContainText("Melde dich in einem neuen Tab an");
  await context.close();
});

test("input survives the login page", async ({ browser, baseURL, watch }) => {
  const context = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    serviceWorkers: "block",
  });
  watch(context);
  const page = await context.newPage();
  await page.clock.setFixedTime(now);
  await logIn(page);
  await open(page, "/calendar");
  await trigger(page).click();
  await input(page).fill("Über den Login hinweg");
  await context.clearCookies();
  // As a navigation of the app would: the server sends it to the login.
  await page.evaluate(() =>
    (window as unknown as { next: { router: { push: (to: string) => void } } }).next.router.push(
      "/settings",
    ),
  );
  await expect(page).toHaveURL(/\/login/);
  await expect(quickAdd(page)).toBeHidden();
  await submitLogin(page);
  await expect(input(page)).toHaveValue("Über den Login hinweg");
  await context.close();
});

test("the key opens quick add on every page, and only when nothing else takes it", async ({
  page,
}) => {
  for (const { path } of destinations) {
    await open(page, path);
    await page.keyboard.press("n");
    await expect(input(page), path).toBeFocused();
    // The key itself does not land in the field.
    await expect(input(page)).toHaveValue("");
    // Typing it there does not open anything else.
    await page.keyboard.press("n");
    await expect(input(page)).toHaveValue("n");
    await input(page).fill("");
    await page.keyboard.press("Escape");
    await expect(quickAdd(page)).toBeHidden();
    for (const combination of ["Control+n", "Alt+n", "Meta+n", "Shift+N"]) {
      await page.keyboard.press(combination);
    }
    await expect(quickAdd(page)).toBeHidden();
  }

  await open(page, "/settings");
  await page.getByRole("combobox").first().focus();
  await page.keyboard.press("n");
  await expect(quickAdd(page)).toBeHidden();

  await open(page);
  await button(page, "Neue Aufgabe").click();
  await button(taskDialog(page), "Schließen").focus();
  await page.keyboard.press("n");
  await expect(quickAdd(page)).toBeHidden();
});

test("the key is shown and can be turned off", async ({ page, isMobile }) => {
  await open(page);
  await expect(trigger(page)).toHaveAttribute("aria-keyshortcuts", "n");
  test.skip(isMobile, "The key and its setting are not shown on a phone.");
  await expect(trigger(page)).toContainText("N");
  await trigger(page).click();
  await quickAdd(page).getByRole("checkbox", { name: "Mit der Taste N öffnen" }).uncheck();
  await page.keyboard.press("Escape");
  await expect(trigger(page)).not.toHaveAttribute("aria-keyshortcuts");
  await page.keyboard.press("n");
  await expect(quickAdd(page)).toBeHidden();
  await page.reload();
  await expect(trigger(page)).not.toHaveAttribute("aria-keyshortcuts");
});

test("the login has no quick add", async ({ browser, baseURL, watch }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  watch(context);
  const page = await context.newPage();
  await open(page, "/login");
  await expect(trigger(page)).toHaveCount(0);
  await page.locator("body").press("n");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await context.close();
});

test("the button covers neither the navigation nor the last row", async ({ page }) => {
  await query(
    `insert into tasks (title, position)
     select 'Zeile ' || n, n from generate_series(1, 30) as n`,
  );
  await open(page);
  const box = async (locator: ReturnType<Page["locator"]>) => (await locator.boundingBox())!;
  const first = await box(trigger(page));
  expect(first.width).toBeGreaterThanOrEqual(44);
  expect(first.height).toBeGreaterThanOrEqual(44);

  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const last = await box(page.getByRole("main").getByRole("listitem").last());
  const navigation = await box(page.getByRole("navigation", { name: "Hauptmenü" }));
  const own = await box(trigger(page));
  const apart = (a: typeof first, b: typeof first) =>
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
  expect(apart(own, last)).toBe(true);
  expect(apart(own, navigation)).toBe(true);
});

test("quick add is accessible and fits, in both themes", async ({ page }) => {
  await addProject("Haus");
  await start(page);
  await type(page, `Gießen jeden Montag 8 Uhr !hoch @Haus #balkon ${"x".repeat(80)}`);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    expect(await violations(page), scheme).toEqual([]);
    expect(await measure(page), scheme).toMatchObject({ overflow: 0, inside: 0 });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await input(page).fill("");
  await input(page).press("Enter");
  expect(await violations(page)).toEqual([]);
  const { small, ...widths } = await measure(page);
  expect({ ...widths, small: [] }).toEqual(fits);
  // The checkbox of the key is small, and its label is the target.
  expect(small.filter((element) => !element.startsWith("<input"))).toEqual([]);
});

test("the parser is not part of the page itself", async ({ page }) => {
  const scripts: string[] = [];
  const response = await page.goto("/calendar");
  const html = await response!.text();
  page.on("response", async (loaded) => {
    if (loaded.url().endsWith(".js")) scripts.push(loaded.url());
  });
  await page.reload();
  await expect.poll(async () => scripts.length).toBeGreaterThan(0);
  await page.waitForTimeout(2_000);
  const parser: string[] = [];
  for (const url of new Set(scripts)) {
    const code = await (await page.request.get(url)).text();
    // A word that only the parser has.
    if (code.includes("uebermorgen")) parser.push(new URL(url).pathname);
  }
  expect(parser).toHaveLength(1);
  expect(html).not.toContain(parser[0]!.split("/").pop()!);
});

test("a tag is shown however it was typed, and all its occurrences are removed", async ({
  page,
}) => {
  await query("insert into tags (name) values ('Straße')");
  await start(page);
  await type(page, "Kehren #strasse #Strasse");
  expect(await shown(page)).toMatchObject({ Titel: "Kehren", Tag: "Straße" });
  await quickAdd(page)
    .getByRole("button", { name: /^Entfernen: Tag Straße/ })
    .click();
  expect(await shown(page)).not.toHaveProperty("Tag");
  expect((await shown(page)).Titel).toBe("Kehren #strasse #Strasse");
});

test("words that are typed again are recognised again", async ({ page }) => {
  await start(page);
  await type(page, "Karte morgen");
  await quickAdd(page)
    .getByRole("button", { name: /^Entfernen: Fällig/ })
    .click();
  await input(page).fill("Karte ");
  await input(page).fill("Karte morgen");
  expect(await shown(page)).toMatchObject({ Titel: "Karte", "Fällig am": "Sa., 11. Mai 2030" });
});

test("show opens the new task that failed, not an earlier failed edit", async ({ page }) => {
  await query("insert into tasks (title, position) values ('Vorhanden', 1)");
  await open(page);
  let fail = () => {};
  const waiting = new Promise<void>((resolve) => (fail = resolve));
  await page.route("**/api/tasks", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await waiting;
    await route.abort("internetdisconnected");
  });
  await button(page, "Vorhanden").click();
  const edit = page.getByRole("dialog", { name: "Aufgabe bearbeiten" });
  await edit.getByLabel("Titel", { exact: true }).fill("Geändert");
  await button(edit, "Speichern").click();
  await button(edit, "Schließen").click();
  await trigger(page).click();
  await type(page, "Ganz neu");
  await enter(page);
  fail();

  await expect(quickAdd(page)).toContainText("Eine Aufgabe wurde nicht gespeichert.");
  await button(quickAdd(page), "Ansehen").click();
  await expect(taskDialog(page).getByLabel("Titel", { exact: true })).toHaveValue("Ganz neu");
});
