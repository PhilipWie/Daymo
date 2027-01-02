// The client against a server of its own, never against OpenRouter.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createOpenRouter } from "./openrouter";

let reply: (request: IncomingMessage, response: ServerResponse) => void;
let requests: IncomingMessage[] = [];
let origin: string;
const server = createServer((request, response) => {
  requests.push(request);
  request.resume();
  reply(request, response);
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  requests = [];
});

const answer =
  (status: number, body: unknown, headers: Record<string, string> = {}) =>
  (_: IncomingMessage, response: ServerResponse) => {
    response.writeHead(status, headers);
    response.end(typeof body === "string" ? body : JSON.stringify(body));
  };

const chat = (client = createOpenRouter({ origin }), signal = new AbortController().signal) =>
  client.chat(
    { key: "k", model: "a/b", messages: [], tools: [], toolChoice: "auto" },
    { signal, onText: () => {} },
  );

describe("the client of OpenRouter", () => {
  it.each([
    [400, {}, "unavailable"],
    [400, { metadata: { error_type: "context_length_exceeded" } }, "too_long"],
    [401, {}, "bad_key"],
    [402, {}, "no_credit"],
    [403, {}, "refused"],
    [404, {}, "no_provider"],
    [408, {}, "timeout"],
    [413, {}, "too_long"],
    [429, {}, "rate_limited"],
    [500, {}, "unavailable"],
    [502, {}, "unavailable"],
    [503, {}, "no_provider"],
  ])("names status %i %j as %s", async (status, extra, kind) => {
    reply = answer(status, { error: { code: status, message: "secret", ...extra } });
    await expect(chat()).rejects.toMatchObject({ kind, status });
  });

  it("knows a slow answer, no connection and a redirect", async () => {
    reply = () => {};
    const quick = createOpenRouter({ origin, idleMs: 100, requestMs: 100 });
    await expect(chat(quick)).rejects.toMatchObject({ kind: "timeout" });
    await expect(quick.checkKey("k")).rejects.toMatchObject({ kind: "timeout" });

    reply = answer(302, "", { Location: `${origin}/elsewhere` });
    await expect(chat()).rejects.toMatchObject({ kind: "offline" });
    expect(requests.map((request) => request.url)).not.toContain("/elsewhere");

    const closed = createOpenRouter({ origin: "http://127.0.0.1:1" });
    await expect(closed.checkKey("k")).rejects.toMatchObject({ kind: "offline" });
  });

  it("ends when the caller gives up", async () => {
    const gone = new AbortController();
    reply = () => gone.abort();
    await expect(chat(undefined, gone.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("checks a key, and does not take any page for an answer", async () => {
    reply = answer(200, { data: { limit_remaining: 1 } });
    await createOpenRouter({ origin }).checkKey("key-1");
    expect(requests[0]!.url).toBe("/api/v1/key");
    expect(requests[0]!.headers.authorization).toBe("Bearer key-1");
    expect(requests[0]!.headers).not.toHaveProperty("http-referer");
    expect(requests[0]!.headers).not.toHaveProperty("x-title");

    reply = answer(200, "<html>");
    await expect(createOpenRouter({ origin }).checkKey("k")).rejects.toMatchObject({
      kind: "unavailable",
    });
  });

  it("sends exactly these headers with each request", async () => {
    const client = createOpenRouter({ origin });
    reply = answer(200, { data: [] });
    await client.checkKey("key-1");
    await client.listModels();
    reply = answer(200, 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
    await chat(client);

    const always = {
      host: new URL(origin).host,
      connection: "keep-alive",
      accept: "*/*",
      "accept-language": "*",
      "sec-fetch-mode": "cors",
      "user-agent": "node",
      "accept-encoding": "gzip, deflate",
    };
    const [check, models, completion] = requests.map((request) => request.headers);
    expect(check).toEqual({ ...always, authorization: "Bearer key-1" });
    expect(models).toEqual(always);
    expect(completion).toEqual({
      ...always,
      authorization: "Bearer k",
      "content-type": "application/json",
      "content-length": expect.stringMatching(/^\d+$/),
    });
  });

  it("does not ask for a failed list again at once", async () => {
    reply = answer(503, {});
    const client = createOpenRouter({ origin });
    await expect(client.listModels()).rejects.toMatchObject({ kind: "no_provider" });
    await expect(client.listModels()).rejects.toMatchObject({ kind: "no_provider" });
    expect(requests).toHaveLength(1);

    const short = createOpenRouter({ origin, failureCacheMs: 0 });
    await expect(short.listModels()).rejects.toThrow();
    await expect(short.listModels()).rejects.toThrow();
    expect(requests).toHaveLength(3);
  });

  it("trims the models, keeps them for a while and limits their size", async () => {
    reply = answer(200, {
      data: [
        { id: "a/b", name: "B", pricing: { prompt: "0.000001", completion: "-1" }, other: 1 },
        { name: "no ID" },
      ],
    });
    const client = createOpenRouter({ origin });
    const expected = [{ id: "a/b", name: "B", promptPrice: 0.000001, completionPrice: null }];
    expect(await client.listModels()).toEqual(expected);
    expect(await client.listModels()).toEqual(expected);
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe("/api/v1/models?supported_parameters=tools");
    expect(requests[0]!.headers).not.toHaveProperty("authorization");

    await expect(createOpenRouter({ origin, modelsBytes: 10 }).listModels()).rejects.toMatchObject(
      { kind: "unavailable" },
    );
  });
});
