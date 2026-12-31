import { describe, expect, it } from "vitest";

import { isSameOrigin } from "./origin";

const request = (headers: Record<string, string>) =>
  new Request("http://127.0.0.1:3000/api/tasks", { method: "POST", headers });

describe("isSameOrigin", () => {
  it.each([
    { origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" },
    {
      origin: "https://daymo.example.test",
      host: "127.0.0.1:3000",
      "x-forwarded-host": "daymo.example.test",
    },
  ] as Record<string, string>[])("accepts $origin", (headers) => {
    expect(isSameOrigin(request(headers))).toBe(true);
  });

  it.each([
    { host: "daymo.example.test" },
    { origin: "https://other.example.test", host: "daymo.example.test" },
    { origin: "null", host: "daymo.example.test" },
    { origin: "https://daymo.example.test:8443", host: "daymo.example.test" },
  ] as Record<string, string>[])("rejects %j", (headers) => {
    expect(isSameOrigin(request(headers))).toBe(false);
  });
});
