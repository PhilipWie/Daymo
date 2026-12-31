// The access of agents. Tokens are a setting of the user and not an item, so they
// are not part of the audit log. Only their hashes are stored.
import { createHash, randomBytes } from "node:crypto";

import { and, count, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";

import { maxActiveApiTokens, newApiTokenSchema, type ApiTokenScope } from "../../lib/api-token";
import { currentPasswordMaxLength } from "../../lib/credentials";
import { getDb, type Database } from "../db/client";
import { apiTokens } from "../db/schema";

import { checkCurrentPassword, isSessionUsable, lockPassword, type Session } from "./auth";
import { clearFailures } from "./login-limit";
import { logRejected, logUnusableInput } from "./login-log";
import { withoutQueryDetails } from "./query-error";

const PREFIX = "daymo_";
/** The prefix and 32 random bytes as base64url. */
const TOKEN_PATTERN = /^daymo_[A-Za-z0-9_-]{43}$/;
const TOUCH_AFTER_MINUTES = 1;

export const MAX_TOKEN_FAILURES = 20;
export const TOKEN_WINDOW_MINUTES = 15;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** What may be shown of a token: never the token or its hash. */
const shown = {
  id: apiTokens.id,
  name: apiTokens.name,
  scope: apiTokens.scope,
  createdAt: apiTokens.createdAt,
  lastUsedAt: apiTokens.lastUsedAt,
  revokedAt: apiTokens.revokedAt,
};

export type ApiToken = {
  id: string;
  name: string;
  scope: ApiTokenScope;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

export type CreateApiTokenResult =
  /** The only time that the token is handed out. */
  | { status: "ok"; token: string }
  | { status: "invalid" }
  | { status: "wrongPassword" }
  | { status: "limited"; retryInMinutes: number }
  /** There are as many active tokens as there may be. */
  | { status: "full" }
  /** The session ended while the password was checked. */
  | { status: "ended" };

const createSchema = newApiTokenSchema.extend({
  currentPassword: z.string().min(1).max(currentPasswordMaxLength),
});

/**
 * Creates a token, for which the current password is needed: the token stays
 * valid for good, also when the password changes.
 */
export function createApiToken(
  session: Session,
  input: unknown,
  db: Database = getDb(),
): Promise<CreateApiTokenResult> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    logUnusableInput("token creation");
    return Promise.resolve({ status: "invalid" });
  }
  const { currentPassword, ...values } = parsed.data;

  return withoutQueryDetails<CreateApiTokenResult>(async () => {
    const check = await checkCurrentPassword(session, currentPassword, db);
    if (check.status !== "ok") return check;

    return db.transaction<CreateApiTokenResult>(async (tx) => {
      // Also makes parallel creations take turns, so none gets past the limit.
      if (!(await lockPassword(tx, session.userId, check.passwordHash))) {
        return { status: "wrongPassword" };
      }
      if (!(await isSessionUsable(tx, session))) return { status: "ended" };

      // The password was right, also if there is no room for another token.
      await clearFailures(tx);
      const [active] = await tx
        .select({ tokens: count() })
        .from(apiTokens)
        .where(and(eq(apiTokens.userId, session.userId), isNull(apiTokens.revokedAt)));
      if (active!.tokens >= maxActiveApiTokens) return { status: "full" };

      const token = PREFIX + randomBytes(32).toString("base64url");
      await tx
        .insert(apiTokens)
        .values({ userId: session.userId, tokenHash: hashToken(token), ...values });
      return { status: "ok", token };
    });
  }).then(logRejected("token creation"));
}

/** The tokens of the user: the active ones first, each group with the newest first. */
export function listApiTokens(session: Session, db: Database = getDb()): Promise<ApiToken[]> {
  return withoutQueryDetails(() =>
    db
      .select(shown)
      .from(apiTokens)
      .where(eq(apiTokens.userId, session.userId))
      .orderBy(
        sql`${apiTokens.revokedAt} is not null`,
        desc(apiTokens.createdAt),
        desc(apiTokens.id),
      ),
  );
}

/**
 * Takes the access away for good. Returns false if the user has no such token,
 * and true also for one that was revoked before.
 */
export function revokeApiToken(
  session: Session,
  id: unknown,
  db: Database = getDb(),
): Promise<boolean> {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return Promise.resolve(false);

  return withoutQueryDetails(async () => {
    const [found] = await db
      .update(apiTokens)
      // The first time counts.
      .set({ revokedAt: sql`coalesce(${apiTokens.revokedAt}, now())` })
      .where(and(eq(apiTokens.id, parsed.data), eq(apiTokens.userId, session.userId)))
      .returning({ id: apiTokens.id });
    return !!found;
  });
}

export type TokenCheck =
  | { status: "ok"; userId: string; tokenId: string; scope: ApiTokenScope }
  | { status: "invalid" }
  | { status: "limited" };

// Failed checks, apart from the login limit, so that wrong tokens cannot lock out
// the login. With 256 bits there is nothing to guess: this limits the answers and
// the log lines, so a count in memory for all callers is enough. It does not save
// work, as a well-formed wrong token still costs one query.
let windowEnds = 0;
let failures = 0;
let logged = false;

function refuse(): TokenCheck {
  const now = Date.now();
  if (now >= windowEnds) {
    windowEnds = now + TOKEN_WINDOW_MINUTES * 60_000;
    failures = 0;
    logged = false;
  }
  if (failures < MAX_TOKEN_FAILURES) {
    failures++;
    return { status: "invalid" };
  }
  // One line per window, without token, hash or address.
  if (!logged) console.warn(`${new Date(now).toISOString()} Rejected API token: limited`);
  logged = true;
  return { status: "limited" };
}

/**
 * Who a token belongs to and what it may do. A valid one always works, also
 * while the limit of failed attempts is reached. `again` is for a second look at
 * a token within one request: it counts no failed attempt and notes no use.
 */
export async function authenticateToken(
  token: string | undefined,
  db: Database = getDb(),
  { again = false } = {},
): Promise<TokenCheck> {
  const refused = (): TokenCheck => (again ? { status: "invalid" } : refuse());
  if (!token || !TOKEN_PATTERN.test(token)) return refused();

  const found = await withoutQueryDetails(async () => {
    const [row] = await db
      .select({ tokenId: apiTokens.id, userId: apiTokens.userId, scope: apiTokens.scope })
      .from(apiTokens)
      .where(and(eq(apiTokens.tokenHash, hashToken(token)), isNull(apiTokens.revokedAt)));
    return row;
  });
  if (!found) return refused();
  if (again) return { status: "ok", ...found };

  try {
    await db
      .update(apiTokens)
      .set({ lastUsedAt: sql`now()` })
      .where(
        and(
          eq(apiTokens.id, found.tokenId),
          or(
            isNull(apiTokens.lastUsedAt),
            lt(apiTokens.lastUsedAt, sql`now() - make_interval(mins => ${TOUCH_AFTER_MINUTES})`),
          ),
        ),
      );
  } catch {
    // The last use is only shown in the settings. It must not refuse the request.
  }
  return { status: "ok", ...found };
}
