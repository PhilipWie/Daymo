// The routes that the browser calls refuse requests without a session and
// changes from other sites.
import { query } from "./support/database";
import { madeUpSession } from "./support/login";
import { expect, test } from "./support/test";

async function clear() {
  await query("truncate focus_sessions, time_blocks, projects, tasks, tags, task_tags, audit_log");
}
test.beforeEach(clear);
test.afterAll(clear);

const foreign = { Origin: "https://other.example.test" };
// Past the proxy, so that the route itself refuses.
const nobody = { storageState: { cookies: [], origins: [] } };

const create = { type: "create", input: { title: "Fremd" } };
/**
 * A new route of the browser belongs into this list.
 * `data` is a change that the route takes by POST.
 */
const routes: { path: string; reads: boolean; data?: object }[] = [
  { path: "/api/tasks", reads: true, data: create },
  { path: "/api/tasks/search", reads: false, data: { type: "search", query: "", shown: [] } },
  { path: "/api/tasks/preview", reads: true },
  { path: "/api/trash", reads: true, data: { type: "empty", mark: "0".repeat(64), pages: 1 } },
  { path: "/api/calendar", reads: true, data: {} },
  { path: "/api/calendar/zoom", reads: false, data: { zoom: 1 } },
  { path: "/api/blocks", reads: true, data: {} },
  { path: "/api/focus", reads: true, data: {} },
  { path: "/api/history", reads: true, data: { type: "undo", changeId: "none", pages: 1 } },
];

test("the routes refuse other sites and missing sessions", async ({ page, browser, baseURL }) => {
  await query("insert into tasks (title, position, deleted_at) values ('Weg', 1, now())");
  const stored = () => query("select title, deleted_at is not null as trashed from tasks");
  const before = await stored();
  const context = await browser.newContext({ baseURL, ...nobody });
  const own = { Origin: baseURL!, Cookie: madeUpSession };

  for (const { path, reads, data } of routes) {
    if (reads) {
      expect((await context.request.get(path, { headers: own })).status(), path).toBe(401);
    }
    if (!data) continue;
    expect((await context.request.post(path, { data, headers: own })).status(), path).toBe(401);
    expect((await page.request.post(path, { data, headers: foreign })).status(), path).toBe(403);
  }
  await context.close();
  expect(await stored()).toEqual(before);
});

test("the routes of tasks and trash refuse changes that they cannot read", async ({
  page,
  baseURL,
}) => {
  // Without an origin.
  expect((await page.request.post("/api/tasks", { data: create })).status()).toBe(403);
  expect(
    (await page.request.post("/api/trash", { data: {}, headers: { Origin: baseURL! } })).status(),
  ).toBe(400);

  const send = (body: string, type = "application/json") =>
    page.request.post("/api/tasks", {
      data: Buffer.from(body),
      headers: { Origin: baseURL!, "Content-Type": type },
    });
  const bodies = [
    "not json",
    JSON.stringify({ ...create, extra: true }),
    JSON.stringify({ type: "delete" }),
  ];
  for (const body of bodies) {
    expect((await send(body)).status(), body.slice(0, 60)).toBe(400);
  }
  const long = JSON.stringify({ type: "create", input: { title: "x".repeat(600_000) } });
  expect((await send(long)).status()).toBe(413);
  expect((await send(JSON.stringify(create), "text/plain")).status()).toBe(415);
  expect(await query("select * from tasks")).toEqual([]);
});
