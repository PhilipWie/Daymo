import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatDate, formatDateTime, formatNumber, formatPlainDate, formatTime } from "./format";

const berlin = { locale: "de", timeZone: "Europe/Berlin" } as const;
const losAngeles = { locale: "de", timeZone: "America/Los_Angeles" } as const;

// The helpers must not use the time zone of the machine, so set one far from the tests.
beforeEach(() => {
  vi.stubEnv("TZ", "Pacific/Kiritimati");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("points in time", () => {
  it("jumps from 01:59 to 03:00 when daylight saving time starts", () => {
    expect(formatTime(new Date("2026-03-29T00:59:00Z"), berlin)).toBe("01:59");
    expect(formatTime(new Date("2026-03-29T01:00:00Z"), berlin)).toBe("03:00");
  });

  it("repeats 02:30 when daylight saving time ends", () => {
    expect(formatTime(new Date("2026-10-25T00:30:00Z"), berlin)).toBe("02:30");
    expect(formatTime(new Date("2026-10-25T01:30:00Z"), berlin)).toBe("02:30");
  });

  it("uses the day of the given time zone", () => {
    const instant = new Date("2026-01-01T03:00:00Z");

    expect(formatDate(instant, berlin)).toBe("01.01.2026");
    expect(formatDate(instant, losAngeles)).toBe("31.12.2025");
    expect(formatDateTime(instant, losAngeles)).toBe("31.12.2025, 19:00");
  });

  it("follows the locale", () => {
    const instant = new Date("2026-07-04T12:00:00Z");

    expect(formatDate(instant, { ...berlin, locale: "en" })).toBe("4 Jul 2026");
    expect(formatTime(instant, { ...berlin, locale: "en" })).toBe("14:00");
  });

  it("applies own options in the given time zone", () => {
    const options = { hour: "2-digit", timeZoneName: "short" } as const;

    expect(formatTime(new Date("2026-07-04T12:00:00Z"), { ...berlin, options })).toBe(
      "14 Uhr MESZ",
    );
  });
});

describe("formatPlainDate", () => {
  it.each([
    "Pacific/Pago_Pago",
    "America/Los_Angeles",
    "UTC",
    "Europe/Berlin",
    "Pacific/Kiritimati",
  ])("keeps the day when the machine is in %s", (timeZone) => {
    vi.stubEnv("TZ", timeZone);

    expect(formatPlainDate("2026-03-29", { locale: "de" })).toBe("29.03.2026");
    expect(formatPlainDate("2026-10-25", { locale: "de" })).toBe("25.10.2026");
    expect(formatPlainDate("2026-01-01", { locale: "en" })).toBe("1 Jan 2026");
  });

  it("applies own options", () => {
    expect(formatPlainDate("2026-03-29", { locale: "de", options: { weekday: "long" } })).toBe(
      "Sonntag",
    );
  });

  it.each(["2026-02-30", "2026-3-9", "2026-03-29T00:00:00Z", ""])("rejects %j", (date) => {
    expect(() => formatPlainDate(date, { locale: "de" })).toThrow();
  });
});

describe("formatNumber", () => {
  it("uses the separators of the locale", () => {
    expect(formatNumber(1234.5, { locale: "de" })).toBe("1.234,5");
    expect(formatNumber(1234.5, { locale: "en" })).toBe("1,234.5");
  });
});
