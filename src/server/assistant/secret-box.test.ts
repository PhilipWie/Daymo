import { afterEach, describe, expect, it, vi } from "vitest";

import { databasePassword, open, seal } from "./secret-box";

const text = "sk-or-v1-invented-key";

describe("the secret box", () => {
  const box = seal(text, "user-a", "password-a");

  it("opens with the same owner and password, and shows nothing of the text", () => {
    expect(open(box, "user-a", "password-a")).toBe(text);
    expect(box).toMatch(/^v1\.[\w-]{16}\.[\w-]+$/);
    expect(box).not.toContain(text);
    expect(seal(text, "user-a", "password-a")).not.toBe(box);
  });

  it("stays closed for another user or password", () => {
    expect(open(box, "user-b", "password-a")).toBeNull();
    expect(open(box, "user-a", "password-b")).toBeNull();
  });

  it("stays closed if anything of it was changed", () => {
    const [version, nonce, sealed] = box.split(".") as [string, string, string];
    const flipped = (part: string) => `${part[0] === "A" ? "B" : "A"}${part.slice(1)}`;
    for (const changed of [
      `v2.${nonce}.${sealed}`,
      `${version}.${flipped(nonce)}.${sealed}`,
      `${version}.${nonce}.${flipped(sealed)}`,
      `${version}.${nonce}.${sealed.slice(0, 10)}`,
      `${version}.${nonce}`,
      `${box}.more`,
      "",
    ]) {
      expect(open(changed, "user-a", "password-a"), changed).toBeNull();
    }
  });

});

describe("the database password", () => {
  afterEach(() => void vi.unstubAllEnvs());

  it("is that of the address, decoded", () => {
    vi.stubEnv("PGPASSWORD", "other");
    expect(databasePassword("postgres://daymo:a%40b%2Fc@db:5432/daymo")).toBe("a@b/c");
    expect(databasePassword("postgres://daymo@db:5432/daymo?password=q")).toBe("q");
  });

  it("is else PGPASSWORD as it is, as Compose passes it", () => {
    vi.stubEnv("DATABASE_URL", "postgres://daymo@db:5432/daymo");
    vi.stubEnv("PGPASSWORD", "a%b/c@");
    expect(databasePassword()).toBe("a%b/c@");
  });

  it("must be there", () => {
    vi.stubEnv("PGPASSWORD", "");
    expect(() => databasePassword("postgres://daymo@db:5432/daymo")).toThrow("no database password");
  });
});
