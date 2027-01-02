// Invented data, so that the accessibility and layout tests check pages with
// content. All tests share one database, so it is removed again.
import { query } from "./database";
import { paths } from "./pages";
import { expect, type Page } from "./test";

export const longTitle =
  "Alle Unterlagen für die Steuererklärung des vergangenen Jahres zusammensuchen und sortieren";

const projectId = "00000000-0000-4000-8000-000000000001";
const unknownId = "00000000-0000-4000-8000-000000000009";
/** The focus page while a session runs, which `openWithData` starts for it. */
const running = "/focus?running";

/**
 * The pages, the views of the calendar, and what a page shows in another state.
 * The last two change the session, so they stay at the end.
 */
export const dataPaths = [
  ...paths,
  "/calendar?view=day",
  "/calendar?view=3days",
  "/calendar?view=week",
  "/calendar?view=month",
  "/tasks/tags",
  `/tasks/projects/${projectId}`,
  `/tasks/projects/${unknownId}`,
  "/tasks/search?q=nichtvorhanden",
  "/offline",
  running,
  "/login",
];

export async function clearData() {
  await query(
    "truncate focus_sessions, time_blocks, event_exceptions, event_completions, events, projects, tasks, tags, task_tags, audit_log, api_tokens",
  );
  await query("update users set timezone = 'Europe/Berlin', locale = 'de'");
}

/** Today in the zone of the user. */
const today = "(now() at time zone 'Europe/Berlin')::date";

/** `page` is logged in. Its requests make the entry of the history. */
export async function seedData(page: Page, baseURL: string) {
  await clearData();
  await query(
    `insert into projects (id, name, color, position) values ('${projectId}', 'Haushalt', '#64748b', 1)`,
  );
  // The first one made, so that the month shows it before it counts the rest.
  await query(
    `insert into tasks (title, position, due_date, last_date)
     values ('Betriebsausflug', 6, ${today}, ${today})`,
  );
  await query(
    `insert into tasks (title, due_date, position) values ('${longTitle}', ${today}, 1)`,
  );
  await query(
    `insert into tasks (title, position, project_id)
     values ('Fenster putzen', 2, (select id from projects))`,
  );
  await query(
    `update tasks set due_date = ${today}, due_time = '13:00', estimate_minutes = 60
     where title = 'Fenster putzen'`,
  );
  await query(
    `insert into tasks (title, position, due_date, due_time, estimate_minutes)
     values ('Zahnreinigung', 4, ${today}, '09:00', 90), ('Anruf', 5, ${today}, '11:00', 30)`,
  );
  // A done one, which the calendar and Today show crossed out.
  await query(
    `insert into tasks (title, position, due_date, due_time, status, completed_at)
     values ('Post holen', 7, ${today}, '10:00', 'completed', now())`,
  );
  await query(
    "insert into tasks (title, position, deleted_at) values ('Alter Entwurf', 3, now())",
  );
  await query("insert into tags (name) values ('Unterwegs')");
  await query(
    "insert into task_tags (task_id, tag_id) select tasks.id, tags.id from tasks, tags where title = 'Fenster putzen'",
  );
  // An active and a revoked token, with made-up hashes.
  await query(
    `insert into api_tokens (user_id, token_hash, name, scope, revoked_at)
     select id, token.hash, token.name, 'read', token.revoked_at from users,
     (values ('demo-hash-1', 'Assistent', null::timestamptz), ('demo-hash-2', 'Altes Gerät', now()))
     as token (hash, name, revoked_at)`,
  );
  // Through the app, so that the history has what it would have. The series
  // began yesterday, so that it has a missed date, which is shown muted.
  const [{ yesterday }] = await query(`select to_char(${today} - 1, 'YYYY-MM-DD') as yesterday`);
  for (const input of [
    { title: "Blumen gießen" },
    { title: "Training", dueDate: yesterday, dueTime: "15:00", recurrenceRule: "FREQ=DAILY" },
  ]) {
    const response = await page.request.post("/api/tasks", {
      data: { type: "create", input },
      headers: { Origin: baseURL },
    });
    expect((await response.json()).result.status).toBe("ok");
  }
}

/** Opens a page and waits until its data is there. */
export async function openWithData(page: Page, path: string) {
  if (path === running) {
    await query(
      `insert into focus_sessions (kind, status, planned_seconds, started_at)
       values ('focus', 'running', 1500, now())`,
    );
  }
  // With a session, the login leads into the app.
  if (path === "/login") await page.context().clearCookies({ name: "__Host-daymo-session" });
  await page.goto(path);
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true }).first();
  if (path === "/" || path === "/tasks" || path === "/tasks/inbox" || path === "/tasks/search") {
    await expect(button(longTitle)).toBeVisible();
  } else if (path === `/tasks/projects/${projectId}`) {
    await expect(button("Fenster putzen")).toBeVisible();
  } else if (path === "/tasks/tags") {
    await expect(button(/Unterwegs/)).toBeVisible();
  } else if (path === "/settings") {
    await expect(page.getByText("Altes Gerät")).toBeVisible();
  } else if (path === running) {
    await expect(page.getByRole("timer")).toBeVisible();
  } else if (path === "/tasks/search?q=nichtvorhanden") {
    await expect(page.getByRole("heading", { name: "Keine Aufgaben gefunden" })).toBeVisible();
  } else if (path === "/calendar?view=month") {
    // On a phone the entries of the month are no buttons.
    await expect(page.getByText(/Betriebsausflug/).filter({ visible: true }).first()).toBeVisible();
  } else if (path.startsWith("/calendar")) {
    await expect(button(/Betriebsausflug/)).toBeVisible();
  } else if (path === "/trash") {
    await expect(page.getByRole("heading", { name: "Alter Entwurf" })).toBeVisible();
  } else if (path === "/history") {
    await expect(page.getByRole("heading", { name: /Blumen gießen/ })).toBeVisible();
  }
}
