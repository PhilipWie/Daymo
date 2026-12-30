import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it } from "vitest";

import { withoutQueryDetails } from "./query-error";

const thrownBy = (error: unknown) =>
  withoutQueryDetails(() => Promise.reject(error)).then(
    () => {
      throw new Error("Expected an error");
    },
    (replaced: Error) => replaced,
  );

/** All that a logger could print. */
const printed = (error: Error) => `${error.message}\n${error.stack}\n${JSON.stringify(error)}`;

describe("withoutQueryDetails", () => {
  it("replaces an error of the database, keeping only its code", async () => {
    const cause = Object.assign(new Error("secret detail"), { code: "23514" });
    const error = await thrownBy(new DrizzleQueryError("insert", ["secret"], cause));

    expect(error.message).toBe("Database query failed (23514).");
    expect(error.cause).toBeUndefined();
    expect(printed(error)).not.toContain("secret");
  });

  it("keeps the kind and the stack of an error of the code, not its message", async () => {
    const original = new TypeError("secret\n    at secret (content)");
    const error = await thrownBy(original);

    expect(error.message).toBe("Unexpected TypeError.");
    expect(error.stack).toContain("query-error.test.ts");
    expect(printed(error)).not.toContain("secret");
  });
});
