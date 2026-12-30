import { describe, expect, it } from "vitest";

import { parsePort } from "@/lib/port";

describe("parsePort", () => {
  it("uses the fallback when the value is unset or empty", () => {
    expect(parsePort(undefined, 3100)).toBe(3100);
    expect(parsePort("", 3100)).toBe(3100);
  });

  it("accepts the whole port range", () => {
    expect(parsePort("1", 3100)).toBe(1);
    expect(parsePort("65535", 3100)).toBe(65535);
  });

  it.each(["0", "65536", "-1", "3.5", "1e3", " 80", "http"])("rejects %j", (value) => {
    expect(() => parsePort(value, 3100)).toThrow("Invalid port");
  });
});
