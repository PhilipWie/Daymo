import { describe, expect, it } from "vitest";

import { parseEnv } from "./env";

describe("parseEnv", () => {
  it.each([
    "postgres://user:password@127.0.0.1:5433/daymo",
    "postgresql://user:password@db/daymo",
  ])("accepts %s", (DATABASE_URL) => {
    expect(parseEnv({ DATABASE_URL })).toEqual({ DATABASE_URL });
  });

  it.each([undefined, ""])("reports %j as not set", (DATABASE_URL) => {
    expect(() => parseEnv({ DATABASE_URL })).toThrow(
      new Error("Invalid environment: DATABASE_URL is not set."),
    );
  });

  it.each([
    "mysql://user:secret-marker@127.0.0.1/daymo",
    "secret-marker",
    "postgres://user:secret-marker@[broken/daymo",
    "postgres:secret-marker",
    "postgres://",
    "postgres:///secret-marker",
    "postgresql:///daymo?password=secret-marker",
  ])("rejects an invalid URL without repeating it (%#)", (DATABASE_URL) => {
    let message = "";
    try {
      parseEnv({ DATABASE_URL });
    } catch (error) {
      message = String((error as Error).stack) + JSON.stringify(error);
    }

    expect(message).toContain("DATABASE_URL must be a postgres:// or postgresql:// URL");
    expect(message).not.toContain("secret-marker");
  });
});
