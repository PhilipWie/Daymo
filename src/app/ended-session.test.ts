// A session that ends while the password for a new token is checked.
import { expect, it, vi } from "vitest";

import { createToken } from "./(app)/settings/actions";

const deleteSessionCookie = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/server/auth/session", () => ({
  requireSession: async () => ({}),
  setSessionCookie: async () => {},
  deleteSessionCookie,
}));
vi.mock("@/server/services/api-tokens", () => ({
  createApiToken: async () => ({ status: "ended" }),
}));

it("leads to the login, without its cookie", async () => {
  await expect(createToken({})).rejects.toMatchObject({
    digest: expect.stringMatching(/^NEXT_REDIRECT;.*;\/login;/),
  });
  expect(deleteSessionCookie).toHaveBeenCalledOnce();
});
