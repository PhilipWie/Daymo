// Focus sessions against a real database: the services, undo, the trash and history.
// No test waits for real time: it moves the timestamps of the stored session.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { instantOf, today as dateIn } from "@/lib/due-date";
import { addDays } from "@/lib/recurrence/dates";
import { defaultTimeZone } from "@/lib/time-zone";
import * as focus from "@/server/services/focus";
import { loadItem } from "@/server/services/records";
import * as tasks from "@/server/services/tasks";
import * as trash from "@/server/services/trash";
import { readFocusLengths, readTimeZone, setFocusLengths } from "@/server/services/user-settings";

import { helpers, type ServiceDatabase } from "./support/history";
import { openServiceDatabase, value } from "./support/services";
import { mcp, ui, userId } from "./support/authors";

let database: ServiceDatabase;
beforeAll(async () => {
  database = await openServiceDatabase();
  await database.pool.query(
    `insert into users (id, username, password_hash) values ('${userId}', 'demo', 'x')`,
  );
});
afterAll(async () => {
  await database?.close();
});
beforeEach(async () => {
  await database.clear();
  await database.pool.query(
    "update users set timezone = 'Europe/Berlin', focus_minutes = 25, short_break_minutes = 5, long_break_minutes = 15",
  );
});

const h = helpers(() => database);
const { db, query, done, task, undo, undone, history, entry, auditCount } = h;

const unknownId = "0198a000-0000-7000-8000-000000000000";

const startResult = (input: object = {}) =>
  focus.startFocus(ui, { kind: "focus", ...input }, db());
const start = async (input: object = {}) => done<focus.FocusSession>(startResult(input));
const act = (
  name: "pauseFocus" | "resumeFocus" | "finishFocus" | "cancelFocus" | "removeFocus",
  id: string,
  input: object = {},
) => focus[name](ui, id, input, db());

const get = async (id: string) => (await loadItem(db(), "focus_session", id))!;
const state = async () => value(await focus.getFocus(ui, db()));
const totals = async (...taskIds: string[]) =>
  value(await focus.focusTotals(ui, { taskIds }, db()));

/** Moves all times of a session into the past, as if that much time had gone by. */
const pass = (id: string, seconds: number) =>
  database.pool.query(
    `update focus_sessions set started_at = started_at - make_interval(secs => $2),
       paused_at = paused_at - make_interval(secs => $2),
       ended_at = ended_at - make_interval(secs => $2) where id = $1`,
    [id, seconds],
  );

/** A session that is over, written directly with given timestamps. */
async function recorded(startedAt: string, kind = "focus", seconds = 1500) {
  const result = await database.pool.query<{ id: string }>(
    `insert into focus_sessions (kind, status, planned_seconds, started_at, ended_at)
     values ($1, 'completed', $3::int, $2, $2::timestamptz + make_interval(secs => $3::int)) returning id`,
    [kind, startedAt, seconds],
  );
  return result.rows[0]!.id;
}

const sessionRows = () =>
  query<{ actor: string; action: string; after: Record<string, unknown> | null }>(
    "select actor, action, before, after from audit_log where entity_type = 'focus_session' order by seq",
  );

const elapsed = (session: focus.FocusSession) =>
  (session.endedAt!.getTime() - session.startedAt.getTime() - session.pausedMs) / 1000;

describe("startFocus", () => {
  it("takes the length of the settings, or the given one", async () => {
    await database.pool.query("update users set focus_minutes = 50, long_break_minutes = 20");
    const first = (await start()).value;
    expect(first).toMatchObject({ status: "running", plannedSeconds: 3000, version: 1 });
    await act("finishFocus", first.id);
    const long = (await start({ kind: "long_break" })).value;
    expect(long.plannedSeconds).toBe(1200);
    await act("cancelFocus", long.id);
    expect((await start({ minutes: 1 })).value.plannedSeconds).toBe(60);
  });

  it("refuses what cannot be", async () => {
    const one = await task();
    const finished = await task();
    value(await tasks.completeTask(ui, finished.id, {}, db()));
    const gone = await task();
    value(await tasks.trashTask(ui, gone.id, {}, db()));

    expect(await startResult({ kind: "short_break", taskId: one.id })).toMatchObject({
      reason: "break_with_task",
    });
    expect(await startResult({ taskId: finished.id })).toMatchObject({ reason: "task_completed" });
    expect(await startResult({ taskId: gone.id })).toMatchObject({ reason: "task_not_found" });
    expect(await startResult({ taskId: unknownId })).toMatchObject({ reason: "task_not_found" });
    expect(await startResult({ kind: "short_break", minutes: 61 })).toMatchObject({
      fields: ["minutes"],
    });
    expect(await startResult({ minutes: 0 })).toMatchObject({ status: "invalid" });
    expect(await startResult({ id: one.id })).toMatchObject({ fields: ["id"] });
    expect(await state()).toMatchObject({ session: null });
  });

  it("never replaces the active session, also a paused one", async () => {
    const { value: first } = await start();
    expect(await startResult()).toMatchObject({
      status: "already_active",
      current: { id: first.id },
    });
    await act("pauseFocus", first.id);
    expect(await startResult()).toMatchObject({ status: "already_active" });
  });

  it("gives one session to two that start at the same moment", async () => {
    const results = await Promise.all([startResult(), startResult()]);
    expect(results.map((result) => result.status).sort()).toEqual(["already_active", "ok"]);
    expect(await query("select 1 from focus_sessions")).toHaveLength(1);
  });

  it("does nothing for the same ID again, also after removal", async () => {
    const first = (await start({ id: unknownId })).value;
    expect(await startResult({ id: unknownId })).toMatchObject({ status: "ok", changeId: null });
    await act("finishFocus", first.id);
    expect(await startResult({ id: unknownId })).toMatchObject({
      status: "ok",
      changeId: null,
      value: { status: "completed" },
    });
    await act("removeFocus", first.id);
    expect(await startResult({ id: unknownId })).toEqual({ status: "not_found" });
  });
});

describe("pause, resume and the end", () => {
  it("counts the time without the pauses", async () => {
    const { value: one } = await start();
    await pass(one.id, 600);
    await act("pauseFocus", one.id);
    await pass(one.id, 3600);
    const resumed = value(await act("resumeFocus", one.id));
    expect(resumed).toMatchObject({ status: "running", pausedAt: null, version: 5 });
    expect(resumed.pausedMs).toBeGreaterThanOrEqual(3_600_000);
    await pass(one.id, 300);
    const over = value(await act("finishFocus", one.id));
    expect(over.status).toBe("completed");
    expect(elapsed(over)).toBeGreaterThanOrEqual(900);
    expect(elapsed(over)).toBeLessThan(910);
  });

  it("adds up pauses to the millisecond", async () => {
    const { value: one } = await start();
    let pauses = 0;
    for (let round = 0; round < 2; round++) {
      await act("pauseFocus", one.id);
      await pass(one.id, 0.6);
      const resumed = value(await act("resumeFocus", one.id));
      expect(resumed.pausedMs - pauses).toBeGreaterThanOrEqual(600);
      pauses = resumed.pausedMs;
    }
  });

  /** As if the clock of the database had stepped back by half a minute since then. */
  const later = (id: string, column: "started_at" | "paused_at") =>
    database.pool.query(
      `update focus_sessions
       set ${column} = date_trunc('milliseconds', clock_timestamp()) + interval '30 seconds'
       where id = $1`,
      [id],
    );

  it.each(["finishFocus", "cancelFocus"] as const)(
    "writes no time before the start or the pause, and can %s",
    async (name) => {
      const { value: one } = await start();
      await later(one.id, "started_at");
      const paused = value(await act("pauseFocus", one.id));
      expect(paused.pausedAt).toEqual(paused.startedAt);

      await later(one.id, "paused_at");
      const resumed = value(await act("resumeFocus", one.id));
      expect(resumed).toMatchObject({ status: "running", pausedMs: 0 });

      await later(one.id, "started_at");
      const over = value(await act(name, one.id));
      expect(over.endedAt).toEqual(over.startedAt);

      const { value: other } = await start();
      await act("pauseFocus", other.id);
      await later(other.id, "paused_at");
      const { pausedAt } = await get(other.id);
      const ended = value(await act(name, other.id));
      expect(ended).toMatchObject({ endedAt: pausedAt, pausedMs: 0 });
      expect(await startResult()).toMatchObject({ status: "ok" });
    },
  );

  it("can finish and cancel a paused session", async () => {
    for (const name of ["finishFocus", "cancelFocus"] as const) {
      const { value: one } = await start();
      await pass(one.id, 100);
      await act("pauseFocus", one.id);
      await pass(one.id, 1000);
      const over = value(await act(name, one.id));
      expect(over).toMatchObject({ pausedAt: null, endedAt: expect.any(Date) });
      expect(elapsed(over)).toBeGreaterThanOrEqual(100);
      expect(elapsed(over)).toBeLessThan(110);
    }
  });

  it("answers a repeated request without a new change", async () => {
    const { value: one } = await start();
    const steps = [
      ["pauseFocus", 1],
      ["resumeFocus", 2],
      ["finishFocus", 3],
    ] as const;
    for (const [name, expectedVersion] of steps) {
      await done(act(name, one.id, { expectedVersion }));
      expect(await act(name, one.id, { expectedVersion })).toMatchObject({
        status: "ok",
        changeId: null,
      });
    }
  });

  it("refuses transitions that do not exist", async () => {
    const { value: one } = await start();
    expect(await act("removeFocus", one.id)).toMatchObject({ reason: "session_active" });
    await act("finishFocus", one.id);
    for (const name of ["pauseFocus", "resumeFocus", "cancelFocus"] as const) {
      expect(await act(name, one.id)).toMatchObject({ reason: "session_over" });
    }
    const { value: other } = await start();
    await act("cancelFocus", other.id);
    expect(await act("finishFocus", other.id)).toMatchObject({ reason: "session_over" });
    expect(await act("pauseFocus", unknownId)).toEqual({ status: "not_found" });
  });

  it("checks the version", async () => {
    const { value: one } = await start();
    await act("pauseFocus", one.id);
    expect(await act("finishFocus", one.id, { expectedVersion: 1 })).toMatchObject({
      status: "conflict",
      current: { version: 2 },
    });
  });
});

describe("when the time is up", () => {
  const ended = (session: focus.FocusSession) =>
    session.endedAt!.getTime() - session.startedAt.getTime();

  it("completes at the planned end, once, by the system", async () => {
    const { value: one } = await start();
    await pass(one.id, 86_400 * 3);
    const [first, second] = await Promise.all([state(), state()]);
    expect([first.session, second.session]).toEqual([null, null]);
    const stored = await get(one.id);
    expect(stored).toMatchObject({ status: "completed", version: 3 });
    expect(ended(stored)).toBe(1_500_000);
    const rows = await sessionRows();
    expect(rows.map((row) => `${row.actor} ${row.action}`)).toEqual([
      "ui create",
      "system complete",
    ]);
  });

  it("is the system also if a token asked, in the history too", async () => {
    const { value: one } = await start();
    await pass(one.id, 2000);
    await focus.getFocus(mcp(unknownId), db());
    const rows = await query("select actor, token_id, action from audit_log order by seq");
    expect(rows.at(-1)).toEqual({ actor: "system", token_id: null, action: "complete" });
    expect((await history()).entries[0]).toMatchObject({ actor: "system", tokenId: null });
  });

  it("keeps the pauses in the planned end", async () => {
    const { value: one } = await start();
    await act("pauseFocus", one.id);
    await pass(one.id, 600);
    await act("resumeFocus", one.id);
    await pass(one.id, 5000);
    await state();
    const stored = await get(one.id);
    expect(ended(stored)).toBe(1_500_000 + stored.pausedMs);
  });

  it("never ends a paused session", async () => {
    const { value: one } = await start();
    await act("pauseFocus", one.id);
    await pass(one.id, 86_400);
    expect((await state()).session).toMatchObject({ status: "paused" });
  });

  it("lets a write see it first", async () => {
    const { value: one } = await start();
    await pass(one.id, 2000);
    expect(await act("pauseFocus", one.id)).toMatchObject({ reason: "session_over" });
    expect(await act("finishFocus", one.id)).toMatchObject({ status: "ok", changeId: null });
    expect(await act("cancelFocus", one.id)).toMatchObject({ reason: "session_over" });
    expect(await startResult()).toMatchObject({ status: "ok" });
  });

  it("completes it if the time runs out while a write waits for its turn", async () => {
    const { value: one } = await start();
    // It ends in 1.5 s, so that a slow machine still begins to wait before.
    await pass(one.id, 1498.5);
    const end = (await get(one.id)).startedAt.getTime() + 1_500_000;
    const holder = await database.pool.connect();
    let pausing: ReturnType<typeof act> | undefined;
    try {
      await holder.query("begin");
      await holder.query("select pg_advisory_xact_lock(3270003)");
      pausing = act("pauseFocus", one.id);
      await vi.waitFor(
        async () => {
          const waiting = await query(
            `select 1 from pg_locks where locktype = 'advisory' and not granted
             and database = (select oid from pg_database where datname = current_database())`,
          );
          expect(waiting).toHaveLength(1);
        },
        { interval: 10 },
      );
      // It was not due yet when the write began to wait.
      expect(Date.now()).toBeLessThan(end);
      await holder.query("select pg_sleep(greatest($1 - extract(epoch from clock_timestamp()), 0))", [
        end / 1000 + 0.02,
      ]);
    } finally {
      await holder.query("rollback");
      holder.release();
      // Not into the next test, also if this one failed.
      await pausing;
    }
    expect(await pausing).toMatchObject({ reason: "session_over" });
    const stored = await get(one.id);
    expect(stored.status).toBe("completed");
    expect(stored.endedAt!.getTime()).toBe(end);
    const rows = await sessionRows();
    expect(rows.map((row) => `${row.actor} ${row.action}`)).toEqual([
      "ui create",
      "system complete",
    ]);
  });

  it("shows it as completed if it cannot be written in time", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { value: one } = await start();
    await pass(one.id, 2000);
    const holder = await database.pool.connect();
    try {
      await holder.query("begin");
      await holder.query("select pg_advisory_xact_lock(3270003)");
      expect((await state()).session).toBeNull();
      expect((await get(one.id)).status).toBe("running");
    } finally {
      await holder.query("rollback");
      holder.release();
      log.mockRestore();
    }
  });
});

describe("the day", () => {
  const list = async (date: string) =>
    value(await focus.listFocus(ui, { date }, db())).map((session) => session.id);

  // The days of the clock changes have 23 and 25 hours.
  it.each([
    ["2027-03-28", "2027-03-27T23:00:00Z", "2027-03-28T21:59:59Z", "2027-03-28T22:00:00Z"],
    ["2027-10-31", "2027-10-30T22:00:00Z", "2027-10-31T22:59:59Z", "2027-10-31T23:00:00Z"],
  ])("of %s runs from midnight to midnight of the user", async (date, first, last, next) => {
    const before = await recorded(new Date(Date.parse(first) - 1000).toISOString());
    const inside = [await recorded(first), await recorded(last)];
    const after = await recorded(next);
    expect(await list(date)).toEqual(inside);
    expect(await list(date)).not.toContain(before);
    expect(await list(date)).not.toContain(after);
  });

  it("has the rounds and what comes next", async () => {
    // Sessions of today: each starts a second after the one before, before now.
    const today = async (kind: string, secondsAgo: number) =>
      recorded(new Date(Date.now() - secondsAgo * 1000).toISOString(), kind, 1);
    await recorded("2020-01-01T10:00:00Z");
    expect(await state()).toMatchObject({ rounds: 0, suggested: "focus" });
    await database.pool.query("update users set timezone = $1", [zoneAtNoon()]);
    await today("focus", 50);
    expect(await state()).toMatchObject({ rounds: 1, suggested: "short_break" });
    for (const ago of [40, 30, 20]) await today("focus", ago);
    expect(await state()).toMatchObject({ rounds: 4, suggested: "long_break" });
    await today("long_break", 10);
    expect(await state()).toMatchObject({ rounds: 0, suggested: "focus" });
  });

  it.each(["written", "not written yet"])(
    "counts a session over midnight for the day it ended on, %s",
    async (how) => {
      const zone = zoneAtNoon();
      await database.pool.query("update users set timezone = $1", [zone]);
      const date = dateIn(new Date(), zone);
      // From 23:50 to 00:15.
      const startedAt = new Date(instantOf(date, "00:00", zone).getTime() - 600_000).toISOString();
      let id: string;
      const holder = await database.pool.connect();
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await holder.query("begin");
        if (how === "written") {
          id = await recorded(startedAt);
        } else {
          id = (await start()).value.id;
          await database.pool.query("update focus_sessions set started_at = $2 where id = $1", [
            id,
            startedAt,
          ]);
          await holder.query("select pg_advisory_xact_lock(3270003)");
        }
        expect(await state()).toMatchObject({ session: null, rounds: 1, suggested: "short_break" });
        expect((await get(id)).status).toBe(how === "written" ? "completed" : "running");
        expect(await list(date)).toEqual([]);
        expect(await list(addDays(date, -1)!)).toEqual([id]);
      } finally {
        await holder.query("rollback");
        holder.release();
        log.mockRestore();
      }
    },
  );

  it("does not fail on a time zone that is not known", async () => {
    await database.pool.query("update users set timezone = 'Nowhere/Town'");
    const id = await recorded("2027-01-01T10:00:00Z");
    expect(await state()).toMatchObject({ session: null });
    expect(await list("2027-01-01")).toEqual([id]);
  });

  it("gives the settings, the time and the active session with its task", async () => {
    const one = await task({ title: "Write" });
    await start({ taskId: one.id });
    const found = await state();
    expect(found).toMatchObject({
      lengths: { focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15 },
      session: { taskId: one.id, title: "Write", taskInTrash: false },
    });
    expect(Math.abs(found.now.getTime() - Date.now())).toBeLessThan(10_000);
  });
});

/** A zone in which it is about noon now, so that nothing here crosses midnight. */
function zoneAtNoon() {
  const offset = 12 - new Date().getUTCHours();
  // The signs of these names are reversed.
  return offset === 0 ? "UTC" : `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}`;
}

describe("totals", () => {
  const spend = async (taskId: string, seconds: number) => {
    const { value: one } = await start({ taskId });
    await pass(one.id, seconds);
    await act("finishFocus", one.id);
    return one.id;
  };
  const about = (seconds: number) => expect.closeTo(seconds, -1);

  it("adds the completed time, for a parent with its subtasks", async () => {
    const parent = await task();
    const child = await task({ parentId: parent.id });
    await spend(parent.id, 100);
    await spend(child.id, 200);
    const { value: dropped } = await start({ taskId: child.id });
    await act("cancelFocus", dropped.id);

    expect(await totals(parent.id, child.id)).toEqual({
      [parent.id]: about(300),
      [child.id]: about(200),
    });
    value(await tasks.trashTask(ui, child.id, {}, db()));
    expect(await totals(parent.id, child.id)).toEqual({ [parent.id]: about(100) });
  });

  it("is kept when the task is completed", async () => {
    const one = await task();
    const { value: running } = await start({ taskId: one.id });
    value(await tasks.completeTask(ui, one.id, {}, db()));
    expect((await get(running.id)).status).toBe("running");
    await pass(running.id, 5000);
    expect(await totals(one.id)).toEqual({ [one.id]: 1500 });
  });
});

describe("undo and history", () => {
  it("brings a removed session back, and removes it again", async () => {
    const one = await task({ title: "Write" });
    const { value: session } = await start({ taskId: one.id });
    await act("finishFocus", session.id);
    const removal = await done(act("removeFocus", session.id));
    expect(await entry(removal.changeId)).toMatchObject({
      undo: { possible: true },
      items: [{ title: "Write", session: { kind: "focus", status: "completed" } }],
    });

    const back = await undone(removal.changeId);
    expect(await get(session.id)).toMatchObject({ status: "completed", taskId: one.id });
    await undone(back.changeId);
    expect(await loadItem(db(), "focus_session", session.id)).toBeUndefined();
  });

  it("offers nothing else to undo", async () => {
    const changes = [await start()];
    const id = changes[0]!.value.id;
    changes.push(await done(act("pauseFocus", id)));
    changes.push(await done(act("resumeFocus", id)));
    changes.push(await done(act("cancelFocus", id)));
    const before = await auditCount();
    for (const { changeId } of changes) {
      expect(await undo(changeId)).toEqual({ status: "refused", reason: "session_not_undoable" });
      expect((await entry(changeId)).undo).toEqual({
        possible: false,
        reason: "session_not_undoable",
      });
    }
    expect(await auditCount()).toBe(before);
  });

  it("can bring a session back while another one is active", async () => {
    const { value: old } = await start();
    await act("finishFocus", old.id);
    const removal = await done(act("removeFocus", old.id));
    await start();
    await undone(removal.changeId);
    expect(await query("select 1 from focus_sessions")).toHaveLength(2);
  });
});

describe("a task that goes", () => {
  const emptyTrash = () => h.emptyTrash();

  it("leaves the session running in the trash, without its title", async () => {
    const one = await task({ title: "Secret" });
    const { value: session } = await start({ taskId: one.id });
    value(await tasks.trashTask(ui, one.id, {}, db()));
    expect((await state()).session).toMatchObject({
      id: session.id,
      title: null,
      taskInTrash: true,
    });
    await done(act("pauseFocus", session.id));
  });

  it.each([
    [
      "sessions",
      `insert into focus_sessions (task_id, kind, status, planned_seconds, started_at, ended_at)
       select $1, 'focus', 'completed', 60, '2027-01-01T10:00Z', '2027-01-01T10:01Z'
       from generate_series(1, 51)`,
    ],
    [
      "time blocks",
      `insert into time_blocks (task_id, starts_at, ends_at)
       select $1, '2027-01-01T10:00Z', '2027-01-01T10:30Z' from generate_series(1, 51)`,
    ],
  ])("does not push the deleted task out of the history behind its %s", async (_name, insert) => {
    const one = await task();
    // Blocks of before the conversion, which nothing can write any more.
    await database.pool.query("alter table time_blocks disable trigger time_blocks_converted");
    await database.pool.query(insert, [one.id]);
    await database.pool.query("alter table time_blocks enable trigger time_blocks_converted");
    value(await tasks.trashTask(ui, one.id, {}, db()));
    const { changeId } = await emptyTrash();
    const found = await entry(changeId);
    expect(found.totalItems).toBe(52);
    expect(found.items[0]).toMatchObject({ kind: "task", id: one.id, action: "delete" });
  });

  it("stays without it, also in the history, when the task is deleted for good", async () => {
    const one = await task({ title: "Secret" });
    const { value: kept } = await start({ taskId: one.id });
    await act("finishFocus", kept.id);
    const { value: removed } = await start({ taskId: one.id });
    await act("finishFocus", removed.id);
    const removal = await done(act("removeFocus", removed.id));
    value(await tasks.trashTask(ui, one.id, {}, db()));
    await emptyTrash();

    expect(await get(kept.id)).toMatchObject({ taskId: null, status: "completed" });
    const naming = await query(
      `select 1 from audit_log where before::text like '%${one.id}%' or after::text like '%${one.id}%'`,
    );
    expect(naming).toEqual([]);
    const items = (await history({ item: { kind: "focus_session", id: kept.id } })).entries;
    const own = items.flatMap((found) => found.items.filter((item) => item.id === kept.id));
    expect(own.map((item) => item.purged)).not.toContain(true);
    await undone(removal.changeId);
    expect(await get(removed.id)).toMatchObject({ taskId: null });
    expect((await trash.listTrash(ui, {}, db())).status).toBe("ok");
  });
});

describe("lengths", () => {
  const session = async () => {
    const [user] = await query<{ id: string }>("select id from users");
    return { id: "", userId: user!.id, username: "demo" } as never;
  };

  it("can be changed within their limits", async () => {
    const lengths = { focusMinutes: 180, shortBreakMinutes: 60, longBreakMinutes: 120 };
    expect(await setFocusLengths(await session(), lengths, db())).toBe(true);
    expect(await readFocusLengths(ui, db())).toEqual(lengths);
    for (const wrong of [
      { ...lengths, focusMinutes: 181 },
      { ...lengths, shortBreakMinutes: 0 },
      { ...lengths, longBreakMinutes: 1.5 },
      {},
    ]) {
      expect(await setFocusLengths(await session(), wrong, db())).toBe(false);
    }
    expect(await readFocusLengths(ui, db())).toEqual(lengths);
  });

  it("are those of the user who acts, not of any user", async () => {
    await setFocusLengths(await session(), { focusMinutes: 50 }, db());
    await query("update users set timezone = 'Asia/Tokyo'");
    expect(await readFocusLengths(ui, db())).toMatchObject({ focusMinutes: 50 });
    expect(await readTimeZone(ui, db())).toBe("Asia/Tokyo");
    // The database has room for one user, so another one only gets the defaults.
    const other = { ...ui, userId: unknownId };
    expect(await readFocusLengths(other, db())).toMatchObject({ focusMinutes: 25 });
    expect(await readTimeZone(other, db())).toBe(defaultTimeZone);
  });

  it("changes only those that are given", async () => {
    const before = await readFocusLengths(ui, db());
    expect(await setFocusLengths(await session(), { shortBreakMinutes: 7 }, db())).toBe(true);
    expect(await readFocusLengths(ui, db())).toEqual({ ...before, shortBreakMinutes: 7 });
  });
});

describe("the database", () => {
  const insert = (columns: string, values: string) =>
    database.pool.query(`insert into focus_sessions (${columns}) values (${values})`);
  const base = "kind, status, planned_seconds, started_at";
  const running = "'focus', 'running', 60, '2027-01-01T10:00Z'";

  it.each([
    [base, "'focus', 'paused', 60, '2027-01-01T10:00Z'", "paused_at_check"],
    [base, "'focus', 'completed', 60, '2027-01-01T10:00Z'", "ended_at_check"],
    [`${base}, ended_at`, `${running}, '2027-01-01T11:00Z'`, "ended_at_check"],
    [`${base}, paused_at`, `${running}, '2027-01-01T11:00Z'`, "paused_at_check"],
    [base, "'focus', 'running', 0, '2027-01-01T10:00Z'", "planned_check"],
    [
      `${base}, paused_ms, ended_at`,
      "'focus', 'completed', 60, '2027-01-01T10:00Z', 60001, '2027-01-01T10:01Z'",
      "times_check",
    ],
  ])("refuses %s %s", async (columns, values, constraint) => {
    await expect(insert(columns, values)).rejects.toThrow(constraint);
  });

  it("allows one running or paused session", async () => {
    await insert(base, running);
    await expect(insert(`${base}, paused_at`, "'focus', 'paused', 60, '2027-01-01T10:00Z', '2027-01-01T10:00Z'")).rejects.toThrow(
      "focus_sessions_active_unique",
    );
  });
});

describe("focusStats", () => {
  const stats = async (period = "last_month") =>
    value(await focus.focusStats(ui, { period }, db()));
  /** A day of the last month in Berlin, which is always over. */
  const lastMonth = (day: number) => {
    const first = `${dateIn(new Date(), "Europe/Berlin").slice(0, 7)}-01`;
    const date = `${addDays(first, -1)!.slice(0, 7)}-${String(day).padStart(2, "0")}`;
    return instantOf(date, "10:00", "Europe/Berlin").toISOString();
  };

  it("sums by project, and hides the project of a task in the trash", async () => {
    const project = await database.pool.query<{ id: string }>(
      "insert into projects (name, color, position) values ('Demo', '#3566b0', 1) returning id",
    );
    const inProject = await task({ title: "Filing", projectId: project.rows[0]!.id });
    const trashed = await task({ title: "Old", projectId: project.rows[0]!.id });
    for (const [day, id] of [
      [3, inProject.id],
      [4, trashed.id],
      [5, null],
    ] as const) {
      const session = await recorded(lastMonth(day));
      await database.pool.query("update focus_sessions set task_id = $2 where id = $1", [
        session,
        id,
      ]);
    }
    await recorded(lastMonth(6), "short_break", 300);
    value(await tasks.trashTask(ui, trashed.id, {}, db()));

    const found = await stats();
    expect(found).toMatchObject({ total: 4500, sessions: 3, average: 1500, running: false });
    expect(found.projects).toEqual([
      { id: null, name: null, color: null, seconds: 3000 },
      { id: project.rows[0]!.id, name: "Demo", color: "#3566b0", seconds: 1500 },
    ]);
    expect(found.list.map(({ title, taskInTrash, kind }) => [title, taskInTrash, kind])).toEqual([
      ["Filing", false, "focus"],
      [null, true, "focus"],
      [null, false, "focus"],
      [null, false, "short_break"],
    ]);
    expect(found.previous).toBe(0);
    const next = await stats("this_month");
    expect(next).toMatchObject({ total: 0, list: [] });
  });

  it("counts a session whose time is up, and lists the one that runs", async () => {
    const first = (await start()).value;
    await pass(first.id, 1600);
    const second = (await start()).value;
    const found = await stats("this_week");
    expect(found.list.map(({ id }) => id)).toContain(second.id);
    // Around midnight on a Monday, the first one is in the week before.
    const both = found.total + (await stats("last_week")).total;
    expect(both).toBe(1500);
  });

  it("refuses another period or more input", async () => {
    for (const input of [{}, { period: "year" }, { period: "this_week", surplus: 1 }]) {
      expect(await focus.focusStats(ui, input, db())).toMatchObject({ status: "invalid" });
    }
  });
});
