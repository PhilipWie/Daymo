import { describe, expect, it } from "vitest";

import { parseLocale, parseLocaleCookie } from "./locale";

describe("parseLocale", () => {
  it.each(["de", "en"] as const)("accepts %s", (locale) => {
    expect(parseLocale(locale)).toBe(locale);
  });

  it.each([undefined, null, "", "EN", "en-US", "fr", "../en", 1])("uses German for %j", (value) => {
    expect(parseLocale(value)).toBe("de");
  });
});

describe("parseLocaleCookie", () => {
  it.each(["", "theme=dark"])("uses German without the cookie (%j)", (cookies) => {
    expect(parseLocaleCookie(cookies)).toBe("de");
  });

  it("reads a valid value", () => {
    expect(parseLocaleCookie("daymo-locale=en")).toBe("en");
  });

  it.each(["daymo-locale=fr", "daymo-locale=", "daymo-locale=en=x"])(
    "uses German for %j",
    (cookies) => {
      expect(parseLocaleCookie(cookies)).toBe("de");
    },
  );

  it("finds the cookie among others", () => {
    expect(parseLocaleCookie("a=1; daymo-locale=en; b=2")).toBe("en");
  });

  it.each(["daymo-locale-old=en", "x-daymo-locale=en", "daymo-localex=en"])(
    "ignores the similar name in %j",
    (cookies) => {
      expect(parseLocaleCookie(cookies)).toBe("de");
      expect(parseLocaleCookie(`${cookies}; daymo-locale=en`)).toBe("en");
    },
  );
});
