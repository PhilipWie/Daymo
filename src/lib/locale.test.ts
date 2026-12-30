import { describe, expect, it } from "vitest";

import { parseLocale } from "./locale";

describe("parseLocale", () => {
  it.each(["de", "en"] as const)("accepts %s", (locale) => {
    expect(parseLocale(locale)).toBe(locale);
  });

  it.each([undefined, null, "", "EN", "en-US", "fr", "../en", 1])("uses German for %j", (value) => {
    expect(parseLocale(value)).toBe("de");
  });
});
