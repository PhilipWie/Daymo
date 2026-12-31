import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { readChange } from "./change-route";

const schema = z.strictObject({ text: z.string() });
const own = { origin: "http://daymo.test", host: "daymo.test" };
const json = { ...own, "content-type": "application/json" };

const post = (body: BodyInit, headers: Record<string, string> = json) =>
  new Request("http://daymo.test/api", {
    method: "POST",
    headers,
    body,
    duplex: "half",
  } as RequestInit);

/** A body that arrives in parts and never ends by itself. */
function endless(part = new Uint8Array(10)) {
  const cancel = vi.fn();
  const pull = vi.fn((controller: ReadableStreamDefaultController) => controller.enqueue(part));
  return { stream: new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), pull, cancel };
}

const status = async (request: Request, max?: number) =>
  (await readChange(request, schema, max)).refused?.status;

/** `{"text":"…"}` with `length` characters inside. */
const body = (length: number, character = "a") =>
  JSON.stringify({ text: character.repeat(length) });
const overhead = body(0).length;

describe("readChange", () => {
  it.each(["application/json", "application/json; charset=utf-8", "Application/JSON ;x=y"])(
    "reads a body sent as %s",
    async (type) => {
      const read = await readChange(post(body(1), { ...own, "content-type": type }), schema);
      expect(read).toEqual({ body: { text: "a" } });
    },
  );

  it.each(["text/plain", "application/x-www-form-urlencoded", "application/jsonp", ""])(
    "refuses the content type %j",
    async (type) => {
      expect(await status(post(body(1), { ...own, "content-type": type }))).toBe(415);
    },
  );

  it("refuses a body without a content type", async () => {
    expect(await status(post(new TextEncoder().encode(body(1)), own))).toBe(415);
  });

  it("checks the origin first", async () => {
    const headers = { ...own, origin: "http://other.test", "content-type": "text/plain" };
    expect(await status(post(body(100), headers), 10)).toBe(403);
  });

  it("takes a body of exactly the limit and refuses one byte more", async () => {
    expect(await status(post(body(5)), overhead + 5)).toBeUndefined();
    expect(await status(post(body(6)), overhead + 5)).toBe(413);
  });

  it("counts bytes, not characters", async () => {
    expect(await status(post(body(5, "€")), overhead + 15)).toBeUndefined();
    expect(await status(post(body(5, "€")), overhead + 14)).toBe(413);
  });

  it("puts together a character that arrives in two parts", async () => {
    const bytes = new TextEncoder().encode(body(1, "€"));
    const parts = Array.from(bytes, (byte) => Uint8Array.of(byte));
    const stream = new ReadableStream({
      start(controller) {
        parts.forEach((part) => controller.enqueue(part));
        controller.close();
      },
    });
    expect(await readChange(post(stream), schema)).toEqual({ body: { text: "€" } });
  });

  it("stops reading as soon as the limit is passed, without a Content-Length", async () => {
    const { stream, pull, cancel } = endless();
    expect(await status(post(stream), 25)).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
    expect(pull).toHaveBeenCalledTimes(3);
  });

  it("refuses a too large Content-Length without reading", async () => {
    const { stream, pull } = endless();
    expect(await status(post(stream, { ...json, "content-length": "26" }), 25)).toBe(413);
    expect(pull).not.toHaveBeenCalled();
  });

  it("does not trust a Content-Length that is too small", async () => {
    const { stream, cancel } = endless();
    expect(await status(post(stream, { ...json, "content-length": "1" }), 25)).toBe(413);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("refuses what is not the expected JSON", async () => {
    expect(await status(post("{"))).toBe(400);
    expect(await status(post(""))).toBe(400);
    expect(await status(post("{}"))).toBe(400);
  });
});
