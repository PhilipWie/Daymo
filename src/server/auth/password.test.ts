import { describe, expect, it } from "vitest";

import { argon2Parameters, dummyHash, hashPassword, verifyPassword } from "./password";

const password = "correct horse battery";
const format = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/;

describe("password hashing", () => {
  it("uses at least the OWASP minimum for Argon2id", () => {
    expect(argon2Parameters.memory).toBeGreaterThanOrEqual(19_456);
    expect(argon2Parameters.passes).toBeGreaterThanOrEqual(2);
    expect(argon2Parameters.parallelism).toBeGreaterThanOrEqual(1);
  });

  it("stores a salted PHC string that only the password matches", async () => {
    const [first, second] = await Promise.all([hashPassword(password), hashPassword(password)]);

    expect(first).toMatch(format);
    expect(first).not.toBe(second);
    expect(await verifyPassword(password, first)).toBe(true);
    expect(await verifyPassword(`${password} `, first)).toBe(false);
  });

  it("reads the parameters from the stored hash", async () => {
    // Made with Node.js 24.22 and m=19456, t=2, p=1, so below the current values.
    const older = await import("node:crypto").then(({ argon2Sync }) => {
      const salt = Buffer.alloc(16, 7);
      const hash = argon2Sync("argon2id", {
        message: password,
        nonce: salt,
        memory: 19_456,
        passes: 2,
        parallelism: 1,
        tagLength: 32,
      });
      const base64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");
      return `$argon2id$v=19$m=19456,t=2,p=1$${base64(salt)}$${base64(hash)}`;
    });

    expect(await verifyPassword(password, older)).toBe(true);
  });

  it("treats the same characters in another Unicode form as the same password", async () => {
    const hash = await hashPassword("pässword-long".normalize("NFD"));

    expect(await verifyPassword("pässword-long".normalize("NFC"), hash)).toBe(true);
  });

  it("matches nothing against a malformed hash or the dummy", async () => {
    expect(await verifyPassword(password, "not-a-hash")).toBe(false);
    expect(dummyHash).toMatch(format);
    expect(await verifyPassword(password, dummyHash)).toBe(false);
  });

  it("finishes more calls than may run at once", async () => {
    const results = await Promise.all(
      Array.from({ length: 7 }, () => verifyPassword(password, dummyHash)),
    );

    expect(results).toEqual(Array(7).fill(false));
  });
});
