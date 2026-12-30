import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

// Relative, because drizzle-kit does not resolve path aliases.
import { defaultLocale, locales } from "../../lib/locale.ts";
import { defaultTimeZone } from "../../lib/time-zone.ts";

const id = () =>
  uuid()
    .primaryKey()
    .default(sql`uuidv7()`);

// The supported locales as SQL string literals. Check constraints take no parameters.
const localeList = sql.raw(locales.map((locale) => `'${locale}'`).join(", "));

const timestamptz = () => timestamp({ withTimezone: true });

// A database trigger sets `updated_at` on every update, see `drizzle/`. Add the
// trigger in a custom migration for each new table that uses these columns.
const timestamps = {
  createdAt: timestamptz().notNull().defaultNow(),
  updatedAt: timestamptz().notNull().defaultNow(),
};

export const users = pgTable(
  "users",
  {
    id: id(),
    // Daymo has one user. The unique constraint and the check below allow only one row.
    singleton: boolean().notNull().default(true).unique(),
    username: text().notNull(),
    passwordHash: text().notNull(),
    timezone: text().notNull().default(defaultTimeZone),
    locale: text({ enum: locales }).notNull().default(defaultLocale),
    focusMinutes: integer().notNull().default(25),
    shortBreakMinutes: integer().notNull().default(5),
    longBreakMinutes: integer().notNull().default(15),
    ...timestamps,
  },
  (table) => [
    check("users_singleton_check", sql`${table.singleton}`),
    check("users_username_check", sql`length(btrim(${table.username})) > 0`),
    check("users_timezone_check", sql`length(btrim(${table.timezone})) > 0`),
    check("users_locale_check", sql`${table.locale} in (${localeList})`),
    check("users_focus_minutes_check", sql`${table.focusMinutes} between 1 and 180`),
    check("users_short_break_minutes_check", sql`${table.shortBreakMinutes} between 1 and 60`),
    check("users_long_break_minutes_check", sql`${table.longBreakMinutes} between 1 and 120`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Only ever a hash of the session token. Never store the token itself.
    tokenHash: text().notNull().unique("sessions_token_hash_unique"),
    expiresAt: timestamptz().notNull(),
    lastUsedAt: timestamptz().notNull().defaultNow(),
    ...timestamps,
  },
  (table) => [
    index("sessions_user_id_index").on(table.userId),
    index("sessions_expires_at_index").on(table.expiresAt),
  ],
);

// Failed logins and password checks of the last minutes, for the rate limit.
// Rows are never updated.
export const loginFailures = pgTable(
  "login_failures",
  {
    id: id(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (table) => [index("login_failures_created_at_index").on(table.createdAt)],
);
