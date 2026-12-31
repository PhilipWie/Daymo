import { describe, expect, it } from "vitest";

import { suggestedBlockMinutes } from "./block-length";

describe("suggestedBlockMinutes", () => {
  it("is the estimate, at most a day, else half an hour", () => {
    expect([45, null, undefined, 5000].map(suggestedBlockMinutes)).toEqual([45, 30, 30, 1440]);
  });
});
