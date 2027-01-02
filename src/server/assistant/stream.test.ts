import { describe, expect, it } from "vitest";

import { createStreamParser, streamLimits } from "./stream";

const data = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const delta = (found: object, finish: string | null = null) =>
  data({ choices: [{ index: 0, delta: found, finish_reason: finish }] });
const call = (index: number, found: object) => delta({ tool_calls: [{ index, ...found }] });

function read(pieces: string[]) {
  let text = "";
  const parser = createStreamParser((part) => (text += part));
  for (const piece of pieces) parser.push(piece);
  return { ...parser.end(), text };
}

const answer = [
  ": OPENROUTER PROCESSING\n\n",
  delta({ role: "assistant", content: "Gu" }),
  ": OPENROUTER PROCESSING\n\n",
  delta({ content: "ten Tag 🌱" }),
  call(0, { id: "a", type: "function", function: { name: "get_task", arguments: "" } }),
  call(1, { id: "b", type: "function", function: { name: "search_tasks", arguments: '{"te' } }),
  call(0, { function: { arguments: '{"id":' } }),
  call(1, { function: { arguments: 'xt":"x"}' } }),
  call(0, { function: { arguments: '"1"}' } }),
  delta({}, "tool_calls"),
  data({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { cost: 1 } }),
  "data: [DONE]\n\n",
].join("");

const expected = {
  text: "Guten Tag 🌱",
  finishReason: "tool_calls",
  reasoningDetails: [],
  toolCalls: [
    { id: "a", name: "get_task", arguments: '{"id":"1"}' },
    { id: "b", name: "search_tasks", arguments: '{"text":"x"}' },
  ],
};

describe("the stream of an answer", () => {
  it("is read the same wherever it is cut", () => {
    for (const stream of [answer, answer.replaceAll("\n", "\r\n")]) {
      expect(read([stream])).toEqual(expected);
      expect(read(stream.split(""))).toEqual(expected);
      for (let at = 1; at < stream.length; at += 7) {
        expect(read([stream.slice(0, at), stream.slice(at)])).toEqual(expected);
      }
    }
  });

  it("does without [DONE] only if it said why it ended", () => {
    const text = delta({ content: "Hi" }, "stop").trimEnd();
    expect(read([text])).toMatchObject({ text: "Hi", finishReason: "stop" });
    expect(() => read([delta({ content: "Hi" })])).toThrow("unavailable");
    expect(() => read([])).toThrow("unavailable");
  });

  it("keeps reasoning and names calls that come without an ID or an index", () => {
    const found = read([
      delta({ reasoning_details: [{ type: "reasoning.text", text: "a" }] }),
      delta({ reasoning_details: [{ type: "reasoning.encrypted", data: "b" }] }),
      delta({ tool_calls: [{ function: { name: "one", arguments: "{" } }] }),
      delta({ tool_calls: [{ function: { arguments: "}" } }] }),
      delta({ tool_calls: [{ id: "z", function: { name: "two" } }] }, "tool_calls"),
    ]);
    expect(found.reasoningDetails).toHaveLength(2);
    expect(found.toolCalls).toEqual([
      { id: "call_0", name: "one", arguments: "{}" },
      { id: "z", name: "two", arguments: "" },
    ]);
  });

  it.each([
    [{ code: 429, message: "secret", metadata: { error_type: "rate_limit_exceeded" } }, "rate_limited"],
    [{ code: 402, message: "secret" }, "no_credit"],
    [{ code: 502, message: "secret" }, "unavailable"],
    ["secret", "unavailable"],
  ])("turns an error in the stream into its kind", (error, kind) => {
    const stream = [delta({ content: "a" }), data({ error, choices: [] })];
    expect(() => read(stream)).toThrow(`Assistant request failed: ${kind}`);
  });

  it("refuses what is broken or too much", () => {
    expect(() => read(["data: {broken\n\n"])).toThrow("unavailable");
    expect(() => read([delta({}, "content_filter")])).toThrow("refused");
    expect(() => read([delta({}, "error")])).toThrow("unavailable");
    expect(() => read(["x".repeat(streamLimits.event + 1)])).toThrow("too_long");
    const many = Array.from({ length: streamLimits.toolCalls + 1 }, (_, i) => call(i, {}));
    expect(() => read(many)).toThrow("too_long");
    const long = "x".repeat(streamLimits.argumentsLength + 1);
    expect(() => read([call(0, { function: { arguments: long } })])).toThrow("too_long");
  });
});
