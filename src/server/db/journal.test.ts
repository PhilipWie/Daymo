import { describe, expect, it } from "vitest";

import journal from "../../../drizzle/meta/_journal.json";

// The migrator applies only migrations with a `when` newer than the last applied
// one. An older `when` would be skipped silently on existing databases.
describe("migration journal", () => {
  const { entries } = journal;

  it("has consecutive indexes", () => {
    expect(entries.map((entry) => entry.idx)).toEqual(entries.map((_, position) => position));
  });

  it("has strictly increasing timestamps", () => {
    for (const [position, entry] of entries.entries()) {
      if (position > 0) expect(entry.when).toBeGreaterThan(entries[position - 1]!.when);
    }
  });
});
