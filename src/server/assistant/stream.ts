// The answer of a chat completion as a stream of server-sent events. Everything
// that arrives is from outside, so every field is checked and every size limited.
import { AssistantError, kindOfError } from "./errors";

export const streamLimits = {
  /** Of one answer, in bytes. */
  bytes: 4_000_000,
  /** Characters of one line or one event. */
  event: 1_000_000,
  toolCalls: 32,
  argumentsLength: 100_000,
  reasoningLength: 400_000,
};

export type ToolCall = { id: string; name: string; arguments: string };

export type StepResult = {
  finishReason: "stop" | "tool_calls" | "length";
  toolCalls: ToolCall[];
  /** Some models need them back with their tool calls. */
  reasoningDetails: unknown[];
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const unreadable = () => new AssistantError("unavailable");
const tooLong = () => new AssistantError("too_long");

/** Takes the text of a stream in pieces that may be cut anywhere. */
export function createStreamParser(onText: (text: string) => void) {
  let line = "";
  let data: string[] = [];
  let dataLength = 0;
  let done = false;
  let finished: string | undefined;
  let reasoningLength = 0;
  const reasoning: unknown[] = [];
  const calls = new Map<number, ToolCall>();

  function addCall(delta: unknown) {
    if (!isObject(delta)) return;
    let { index } = delta;
    const id = typeof delta.id === "string" ? delta.id.slice(0, 200) : "";
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
      // Without one: the last call, unless another ID starts a new one.
      const last = Math.max(-1, ...calls.keys());
      index = last < 0 || (id && id !== calls.get(last)!.id) ? last + 1 : last;
    }
    const at = index as number;
    let call = calls.get(at);
    if (!call) {
      if (calls.size >= streamLimits.toolCalls) throw tooLong();
      call = { id: "", name: "", arguments: "" };
      calls.set(at, call);
    }
    call.id ||= id;
    const fn = isObject(delta.function) ? delta.function : {};
    if (typeof fn.name === "string") call.name ||= fn.name.slice(0, 200);
    if (typeof fn.arguments === "string") call.arguments += fn.arguments;
    else if (isObject(fn.arguments)) call.arguments += JSON.stringify(fn.arguments);
    if (call.arguments.length > streamLimits.argumentsLength) throw tooLong();
  }

  function chunk(payload: string) {
    if (payload.trim() === "[DONE]") {
      done = true;
      return;
    }
    let found: unknown;
    try {
      found = JSON.parse(payload);
    } catch {
      throw unreadable();
    }
    if (!isObject(found)) throw unreadable();
    if (found.error) throw new AssistantError(kindOfError(undefined, found.error));
    const choice = Array.isArray(found.choices) ? found.choices[0] : undefined;
    // A chunk with only the usage, for example.
    if (!isObject(choice)) return;
    const delta = isObject(choice.delta) ? choice.delta : {};
    // The last chunk repeats the reason without content.
    if (typeof delta.content === "string" && delta.content) onText(delta.content);
    if (Array.isArray(delta.tool_calls)) delta.tool_calls.forEach(addCall);
    if (Array.isArray(delta.reasoning_details)) {
      reasoningLength += JSON.stringify(delta.reasoning_details).length;
      if (reasoningLength > streamLimits.reasoningLength) throw tooLong();
      reasoning.push(...delta.reasoning_details);
    }
    if (typeof choice.finish_reason === "string") finished = choice.finish_reason;
  }

  function dispatch() {
    if (!data.length) return;
    const payload = data.join("\n");
    data = [];
    dataLength = 0;
    chunk(payload);
  }

  function take(found: string) {
    const text = found.endsWith("\r") ? found.slice(0, -1) : found;
    // An empty line ends an event.
    if (!text) return dispatch();
    // Comments, such as the keep-alives, and other fields.
    if (!text.startsWith("data:")) return;
    const value = text.slice(text.startsWith("data: ") ? 6 : 5);
    dataLength += value.length;
    if (dataLength > streamLimits.event) throw tooLong();
    data.push(value);
  }

  return {
    /** True once `[DONE]` has come, after which nothing counts. */
    get done() {
      return done;
    },

    push(text: string) {
      const lines = (line + text).split("\n");
      line = lines.pop()!;
      if (line.length > streamLimits.event) throw tooLong();
      for (const each of lines) {
        if (done) return;
        take(each);
      }
    },

    /** At the end of the stream. Throws if the answer is not complete. */
    end(): StepResult {
      if (!done) {
        if (line) take(line);
        dispatch();
      }
      // Without `[DONE]` an answer counts only if it named why it ended.
      if (!done && !finished) throw unreadable();
      if (finished === "error") throw unreadable();
      if (finished === "content_filter") throw new AssistantError("refused");

      const ids = new Set<string>();
      const toolCalls = [...calls.entries()]
        .sort(([a], [b]) => a - b)
        .map(([index, call]) => {
          let id = call.id || `call_${index}`;
          while (ids.has(id)) id = `${id}_${index}`;
          ids.add(id);
          return { ...call, id };
        });
      // Arguments of a cut answer may be cut too, so they are not run.
      const finishReason =
        finished === "length" ? "length" : toolCalls.length ? "tool_calls" : "stop";
      return { finishReason, toolCalls, reasoningDetails: reasoning };
    },
  };
}
