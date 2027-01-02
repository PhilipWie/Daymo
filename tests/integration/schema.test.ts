import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { migrateDatabase } from "@/server/db/migrate";
import * as schema from "@/server/db/schema";

import { createTestDatabase } from "./support/database";

const { sessions, users } = schema;
const owner = { username: "demo", passwordHash: "placeholder-hash" };
const inAnHour = () => new Date(Date.now() + 3_600_000);

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let pool: Pool;
let db: ReturnType<typeof connect>;

function connect(client: Pool) {
  return drizzle(client, { schema, casing: "snake_case" });
}

beforeAll(async () => {
  database = await createTestDatabase();
  await migrateDatabase(database.url);
  pool = new Pool({ connectionString: database.url });
  // Dropping the database may end an idle connection first.
  pool.on("error", () => {});
  db = connect(pool);
});
afterAll(async () => {
  await pool?.end();
  await database?.drop();
});
beforeEach(async () => {
  await db.delete(users);
});

async function insertOwner(values: Partial<typeof users.$inferInsert> = {}) {
  const [user] = await db
    .insert(users)
    .values({ ...owner, ...values })
    .returning();
  return user!;
}

/** Drizzle wraps the PostgreSQL error, which names the violated constraint. */
function violates(constraint: string) {
  return { cause: { constraint } };
}

describe("users", () => {
  it("fills in defaults and a UUIDv7 key", async () => {
    const user = await insertOwner();

    expect(user).toMatchObject({
      timezone: "Europe/Berlin",
      locale: "de",
      focusMinutes: 25,
      shortBreakMinutes: 5,
      longBreakMinutes: 15,
    });
    expect(user.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(user.createdAt).toBeInstanceOf(Date);
    expect(user.updatedAt).toEqual(user.createdAt);
  });

  it("rejects a second user", async () => {
    await insertOwner();

    await expect(insertOwner({ username: "other" })).rejects.toMatchObject(
      violates("users_singleton_unique"),
    );
    await expect(insertOwner({ username: "other", singleton: false })).rejects.toMatchObject(
      violates("users_singleton_check"),
    );
  });

  it("accepts English", async () => {
    expect((await insertOwner({ locale: "en" })).locale).toBe("en");
  });

  it("rejects other locales", async () => {
    // The type forbids this value. The database must reject it as well.
    await expect(insertOwner({ locale: "fr" as "de" })).rejects.toMatchObject(
      violates("users_locale_check"),
    );
  });

  it.each([
    ["focusMinutes", "users_focus_minutes_check", 180],
    ["shortBreakMinutes", "users_short_break_minutes_check", 60],
    ["longBreakMinutes", "users_long_break_minutes_check", 120],
  ] as const)("limits %s", async (column, constraint, max) => {
    for (const value of [0, max + 1]) {
      await expect(insertOwner({ [column]: value })).rejects.toMatchObject(violates(constraint));
    }
    for (const value of [1, max]) {
      await db.delete(users);
      expect((await insertOwner({ [column]: value }))[column]).toBe(value);
    }
  });

  it.each([
    ["username", "users_username_check"],
    ["timezone", "users_timezone_check"],
  ] as const)("rejects a blank %s", async (column, constraint) => {
    await expect(insertOwner({ [column]: "  " })).rejects.toMatchObject(violates(constraint));
  });

  it("moves updated_at forward on update", async () => {
    const past = new Date("2000-01-01T00:00:00Z");
    const user = await insertOwner({ createdAt: past, updatedAt: past });

    const [updated] = await db
      .update(users)
      .set({ locale: "en" })
      .where(eq(users.id, user.id))
      .returning();

    expect(updated!.createdAt).toEqual(past);
    expect(updated!.updatedAt.getTime()).toBeGreaterThan(past.getTime());
  });
});

describe("sessions", () => {
  async function insertSession(
    userId: string,
    tokenHash: string,
    values: Partial<typeof sessions.$inferInsert> = {},
  ) {
    const [session] = await db
      .insert(sessions)
      .values({ userId, tokenHash, expiresAt: inAnHour(), ...values })
      .returning();
    return session!;
  }

  it("rejects a duplicate token hash", async () => {
    const user = await insertOwner();
    await insertSession(user.id, "hash-a");

    await expect(insertSession(user.id, "hash-a")).rejects.toMatchObject(
      violates("sessions_token_hash_unique"),
    );
  });

  it("is deleted with its user", async () => {
    const user = await insertOwner();
    await insertSession(user.id, "hash-a");

    await db.delete(users).where(eq(users.id, user.id));

    expect(await db.select().from(sessions)).toEqual([]);
  });

  it("moves updated_at forward on update", async () => {
    const user = await insertOwner();
    const past = new Date("2000-01-01T00:00:00Z");
    const session = await insertSession(user.id, "hash-a", { updatedAt: past });

    const [updated] = await db
      .update(sessions)
      .set({ lastUsedAt: new Date() })
      .where(eq(sessions.id, session.id))
      .returning();

    expect(updated!.updatedAt.getTime()).toBeGreaterThan(past.getTime());
  });
});

describe("event_exceptions", () => {
  // The conversion closes the old tables; here their constraints are tested.
  const closed = async (action: "disable" | "enable") => {
    for (const table of ["events", "event_exceptions"]) {
      await pool.query(`alter table ${table} ${action} trigger ${table}_converted`);
    }
  };
  beforeAll(() => closed("disable"));
  afterAll(() => closed("enable"));

  let eventId: string;
  beforeEach(async () => {
    await pool.query("truncate events, event_exceptions, event_completions");
    const { rows } = await pool.query<{ id: string }>(
      `insert into events (calendar_id, title, notes, all_day, start_date, end_date, recurrence_rule)
       select id, 'Course', '', true, '2026-03-02', '2026-03-02', 'FREQ=WEEKLY'
       from calendars limit 1 returning id`,
    );
    eventId = rows[0]!.id;
  });

  const insert = (columns: Partial<typeof schema.eventExceptions.$inferInsert>) =>
    db.insert(schema.eventExceptions).values({ eventId, occurrenceDate: "2026-03-09", ...columns });
  const days = { allDay: true, startDate: "2026-03-10", endDate: "2026-03-10" };
  const times = {
    allDay: false,
    startsAt: new Date("2026-03-10T08:00:00Z"),
    endsAt: new Date("2026-03-10T09:00:00Z"),
    timezone: "Europe/Berlin",
  };

  it.each([
    ["a cancelled date", { cancelled: true }],
    ["a new title", { title: "Exam" }],
    ["other days", days],
    ["other times", times],
  ])("takes %s", async (_, columns) => {
    await expect(insert(columns)).resolves.toBeDefined();
  });

  it.each([
    ["a blank title", { title: " " }, "title_check"],
    ["nothing that differs", {}, "content_check"],
    ["a cancelled date with a title", { cancelled: true, title: "Exam" }, "content_check"],
    ["times without their form", { title: "Exam", startDate: "2026-03-10" }, "form_check"],
    ["days with an instant", { ...days, startsAt: times.startsAt }, "form_check"],
    ["times without a zone", { ...times, timezone: null }, "form_check"],
    ["a last day before the first", { ...days, endDate: "2026-03-09" }, "end_date_check"],
    ["an end before the start", { ...times, endsAt: new Date(0) }, "ends_at_check"],
  ])("refuses %s", async (_, columns, constraint) => {
    await expect(insert(columns)).rejects.toMatchObject(
      violates(`event_exceptions_${constraint}`),
    );
  });

  it("has one row for each date", async () => {
    await insert({ cancelled: true });
    await expect(insert({ title: "Exam" })).rejects.toMatchObject(
      violates("event_exceptions_occurrence_unique"),
    );
  });
});
