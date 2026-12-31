// Input that the actions with a password reject before any check is logged, but not
// more than once per window.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { changePassword, createToken } from "./(app)/settings/actions";
import { login } from "./login/actions";

vi.mock("@/server/auth/session", () => ({
  requireSession: async () => ({}),
  getSessionToken: async () => undefined,
  setSessionCookie: async () => {},
  deleteSessionCookie: async () => {},
}));

// Nothing here reaches the database.
vi.mock("@/server/db/client", () => ({ getDb: () => ({}) }));

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const tooLong = "x".repeat(1001);

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("unusable input", () => {
  it.each([
    [
      "login",
      async (fields: Record<string, string>) => login({ attempt: 0, username: "" }, form(fields)),
    ],
    [
      "password change",
      async (fields: Record<string, string>) => changePassword({ attempt: 0 }, form(fields)),
    ],
    ["token creation", async (fields: Record<string, string>) => createToken(fields)],
  ])("writes one line for a %s", async (action, send) => {
    await send({});
    await send({ username: tooLong, password: tooLong, currentPassword: tooLong });

    expect(warn.mock.calls).toEqual([
      [expect.stringMatching(new RegExp(`^\\S+Z Rejected ${action}: invalid$`))],
    ]);
  });
});
