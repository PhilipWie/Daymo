// Logins and sessions. They are not user data that could be undone, so they are
// not part of the audit log. Only rejected attempts are logged, by `login-log.ts`.
import { createHash, randomBytes } from "node:crypto";

import { and, eq, gt, lt, lte, ne, or, sql } from "drizzle-orm";

import type { Locale } from "../../lib/locale";
import { dummyHash, hashPassword, verifyPassword } from "../auth/password";
import { getDb, type Database } from "../db/client";
import { sessions, users } from "../db/schema";

import type { Actor } from "./actor";
import { clearFailures, reserveAttempt, type Transaction } from "./login-limit";
import { logRejected } from "./login-log";
import { withoutQueryDetails } from "./query-error";

export const SESSION_MAX_DAYS = 90;
export const SESSION_IDLE_DAYS = 30;
const TOUCH_AFTER_MINUTES = 60;
/** 32 random bytes as base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type Session = {
  actor: Actor;
  userId: string;
  sessionId: string;
  username: string;
  locale: Locale;
};
export type NewSession = { token: string; expiresAt: Date; locale: Locale };

const newToken = () => randomBytes(32).toString("base64url");
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const idleSince = sql`now() - make_interval(days => ${SESSION_IDLE_DAYS})`;
const usable = () => and(gt(sessions.expiresAt, sql`now()`), gt(sessions.lastUsedAt, idleSince));

/** The session that belongs to a token, if it is still valid. Counts as a use. */
export function findSession(
  actor: Actor,
  token: string | undefined,
  db: Database = getDb(),
): Promise<Session | null> {
  if (!token || !TOKEN_PATTERN.test(token)) return Promise.resolve(null);
  return withoutQueryDetails(async () => {
    const [found] = await db
      .select({
        sessionId: sessions.id,
        userId: users.id,
        username: users.username,
        locale: users.locale,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, hashToken(token)), usable()));
    if (!found) return null;

    // At most one write an hour.
    await db
      .update(sessions)
      .set({ lastUsedAt: sql`now()` })
      .where(
        and(
          eq(sessions.id, found.sessionId),
          lt(sessions.lastUsedAt, sql`now() - make_interval(mins => ${TOUCH_AFTER_MINUTES})`),
        ),
      );
    return { actor, ...found };
  });
}

export type LoginResult =
  | ({ status: "ok" } & NewSession)
  | { status: "invalid" }
  | { status: "limited"; retryInMinutes: number };

export function login(
  actor: Actor,
  input: { username: string; password: string; previousToken?: string },
  db: Database = getDb(),
): Promise<LoginResult> {
  return withoutQueryDetails<LoginResult>(async () => {
    const attempt = await reserveAttempt(db);
    if (!attempt.allowed) return { status: "limited", retryInMinutes: attempt.retryInMinutes };

    const [user] = await db.select().from(users);
    const known = user?.username.normalize("NFC") === input.username.trim().normalize("NFC");
    // Always one hash, so that a wrong username takes as long as a wrong password.
    const matches = await verifyPassword(input.password, known ? user.passwordHash : dummyHash);
    if (!user || !known || !matches) return { status: "invalid" };

    const token = newToken();
    const expiresAt = await db.transaction(async (tx) => {
      // Waits for a running password change. A session must not outlive the
      // password that it was created with.
      const [current] = await tx
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, user.id))
        .for("update");
      if (current?.passwordHash !== user.passwordHash) return null;

      await tx
        .delete(sessions)
        .where(or(lte(sessions.expiresAt, sql`now()`), lte(sessions.lastUsedAt, idleSince)));
      // The session of the cookie that came with the login is replaced.
      if (input.previousToken) {
        await tx.delete(sessions).where(eq(sessions.tokenHash, hashToken(input.previousToken)));
      }
      const [created] = await tx
        .insert(sessions)
        .values({
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt: sql`now() + make_interval(days => ${SESSION_MAX_DAYS})`,
        })
        .returning({ expiresAt: sessions.expiresAt });
      await clearFailures(tx);
      return created!.expiresAt;
    });
    if (!expiresAt) return { status: "invalid" };

    return { status: "ok", token, expiresAt, locale: user.locale };
  }).then(logRejected("login"));
}

export function logout(session: Session, db: Database = getDb()): Promise<void> {
  return withoutQueryDetails(async () => {
    await db.delete(sessions).where(eq(sessions.id, session.sessionId));
  });
}

/** Ends all sessions of the user except the current one. */
export function logoutOtherDevices(session: Session, db: Database = getDb()): Promise<void> {
  return withoutQueryDetails(async () => {
    await db
      .delete(sessions)
      .where(and(eq(sessions.userId, session.userId), ne(sessions.id, session.sessionId)));
  });
}

export type PasswordCheck =
  | { status: "ok"; passwordHash: string }
  | { status: "wrongPassword" }
  | { status: "limited"; retryInMinutes: number };

/**
 * Checks the current password of a logged in user, against the same limit of
 * failed attempts as the login. The failures stay until the caller has made its
 * change: in that transaction it calls `lockPassword` and `clearFailures`.
 */
export async function checkCurrentPassword(
  session: Session,
  password: string,
  db: Database,
): Promise<PasswordCheck> {
  const attempt = await reserveAttempt(db);
  if (!attempt.allowed) return { status: "limited", retryInMinutes: attempt.retryInMinutes };

  const [user] = await db.select().from(users).where(eq(users.id, session.userId));
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return { status: "wrongPassword" };
  }
  return { status: "ok", passwordHash: user.passwordHash };
}

/**
 * Locks the row of the user until the end of the transaction. False if the
 * password is no longer the checked one.
 */
export async function lockPassword(
  tx: Transaction,
  userId: string,
  checkedHash: string,
): Promise<boolean> {
  const [current] = await tx
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  return current?.passwordHash === checkedHash;
}

/** Whether the session can still be used, as part of a transaction. */
export async function isSessionUsable(tx: Transaction, session: Session): Promise<boolean> {
  const [found] = await tx
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.id, session.sessionId), usable()))
    .for("update");
  return !!found;
}

/** The same on its own, for work that takes longer than one request usually does. */
export function isSessionStillUsable(session: Session, db: Database = getDb()): Promise<boolean> {
  return withoutQueryDetails(() => db.transaction((tx) => isSessionUsable(tx, session)));
}

export type ChangePasswordResult =
  | { status: "ok"; token: string; expiresAt: Date }
  /** The current password is wrong. */
  | { status: "invalid" }
  | { status: "limited"; retryInMinutes: number }
  /** The session ended while the password was checked. */
  | { status: "ended" };

/**
 * Changes the password, ends all other sessions and gives the current one a new
 * token. The new password must already be validated.
 */
export function changePassword(
  session: Session,
  input: { currentPassword: string; newPassword: string },
  db: Database = getDb(),
): Promise<ChangePasswordResult> {
  return withoutQueryDetails<ChangePasswordResult>(async () => {
    const check = await checkCurrentPassword(session, input.currentPassword, db);
    if (check.status === "limited") return check;
    if (check.status === "wrongPassword") return { status: "invalid" };

    const passwordHash = await hashPassword(input.newPassword);
    const token = newToken();

    return db.transaction<ChangePasswordResult>(async (tx) => {
      // Another change won the race, so the checked password is not current.
      if (!(await lockPassword(tx, session.userId, check.passwordHash))) {
        return { status: "invalid" };
      }

      const [renewed] = await tx
        .update(sessions)
        .set({ tokenHash: hashToken(token), lastUsedAt: sql`now()` })
        .where(and(eq(sessions.id, session.sessionId), usable()))
        .returning({ expiresAt: sessions.expiresAt });
      if (!renewed) return { status: "ended" };

      await tx.update(users).set({ passwordHash }).where(eq(users.id, session.userId));
      await tx
        .delete(sessions)
        .where(and(eq(sessions.userId, session.userId), ne(sessions.id, session.sessionId)));
      await clearFailures(tx);
      return { status: "ok", token, expiresAt: renewed.expiresAt };
    });
  }).then(logRejected("password change"));
}
