// The only code that talks to OpenRouter. The address is fixed here, redirects
// are refused, and nothing names the app, the user or the tailnet.
import type { AssistantModel } from "../../lib/assistant";
import { assistantLimits } from "../../lib/assistant";

import { AssistantError, kindOfError } from "./errors";
import { createStreamParser, streamLimits, type StepResult } from "./stream";

const ORIGIN = "https://openrouter.ai";

export const openRouterLimits = {
  /** For a request with a short answer. */
  requestMs: 15_000,
  /** For a stream without anything, not even a keep-alive. */
  idleMs: 60_000,
  modelsBytes: 5_000_000,
  models: 2_000,
  errorBytes: 20_000,
  keyBytes: 20_000,
  modelCacheMs: 5 * 60_000,
  /** A failed list is not asked for again at once. */
  failureCacheMs: 5_000,
  maxTokens: 8_000,
};

export type Message =
  | { role: "system" | "user"; content: string }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: {
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }[];
      reasoning_details?: unknown[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolDefinition = {
  type: "function";
  function: { name: string; description: string; parameters: unknown };
};

export type ChatInput = {
  key: string;
  model: string;
  messages: Message[];
  tools: ToolDefinition[];
  /** `none` asks for an answer without further calls. */
  toolChoice: "auto" | "none";
};

/** Tests pass the address of their own server and shorter times. */
export type OpenRouterOptions = Partial<typeof openRouterLimits> & { origin?: string };

export type OpenRouter = ReturnType<typeof createOpenRouter>;

/** At most `max` bytes of a body, as text. */
async function readLimited(response: Response, max: number): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for await (const bytes of response.body ?? []) {
    size += bytes.byteLength;
    // Leaving the loop cancels the body.
    if (size > max) throw new AssistantError("unavailable", response.status);
    text += decoder.decode(bytes, { stream: true });
  }
  return text + decoder.decode();
}

async function refusalOf(response: Response) {
  let error: unknown;
  try {
    error = JSON.parse(await readLimited(response, openRouterLimits.errorBytes))?.error;
  } catch {
    // The status says enough.
  }
  return new AssistantError(kindOfError(response.status, error), response.status);
}

export function createOpenRouter(options: OpenRouterOptions = {}) {
  const { origin = ORIGIN, ...numbers } = options;
  const limits = { ...openRouterLimits, ...numbers };
  let cache:
    | { until: number; models: AssistantModel[]; failure?: never }
    | { until: number; failure: AssistantError; models?: never }
    | undefined;

  /**
   * Runs one request. `alive` starts the time anew. A failure becomes an
   * `AssistantError`, except when `signal` was aborted by the caller.
   */
  async function run<T>(
    path: string,
    init: RequestInit,
    { signal, ms }: { signal?: AbortSignal; ms: number },
    read: (response: Response, alive: () => void) => Promise<T>,
  ): Promise<T> {
    const timer = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const alive = () => {
      clearTimeout(timeout);
      timeout = setTimeout(() => timer.abort(), ms);
    };
    alive();
    try {
      const response = await fetch(new URL(path, origin), {
        ...init,
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timer.signal]) : timer.signal,
      });
      if (!response.ok) throw await refusalOf(response);
      return await read(response, alive);
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (timer.signal.aborted) throw new AssistantError("timeout");
      if (error instanceof AssistantError) throw error;
      // What `fetch` throws for no connection, a redirect or a broken one.
      if (error instanceof TypeError) throw new AssistantError("offline");
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  const authorization = (key: string) => ({ Authorization: `Bearer ${key}` });

  return {
    /** Resolves if OpenRouter knows the key. */
    checkKey(key: string, signal?: AbortSignal): Promise<void> {
      return run(
        "/api/v1/key",
        { headers: authorization(key) },
        { signal, ms: limits.requestMs },
        async (response) => {
          let found: unknown;
          try {
            found = JSON.parse(await readLimited(response, limits.keyBytes));
          } catch (error) {
            if (error instanceof SyntaxError) throw new AssistantError("unavailable");
            throw error;
          }
          // Something else answers, such as the page of a captive portal.
          if (!(found as { data?: unknown } | null)?.data) {
            throw new AssistantError("unavailable", response.status);
          }
        },
      );
    },

    /** The models that can use tools. The list is public, so no key is sent. */
    async listModels(signal?: AbortSignal): Promise<AssistantModel[]> {
      if (cache && cache.until > Date.now()) {
        if (cache.failure) throw cache.failure;
        return cache.models;
      }
      const request = run(
        "/api/v1/models?supported_parameters=tools",
        {},
        { signal, ms: limits.requestMs },
        async (response) => {
          let data: unknown;
          try {
            data = JSON.parse(await readLimited(response, limits.modelsBytes))?.data;
          } catch (error) {
            if (error instanceof SyntaxError) throw new AssistantError("unavailable");
            throw error;
          }
          if (!Array.isArray(data)) throw new AssistantError("unavailable", response.status);
          return data.slice(0, limits.models).flatMap(toModel);
        },
      );
      const models = await request.catch((error: unknown) => {
        if (error instanceof AssistantError) {
          cache = { until: Date.now() + limits.failureCacheMs, failure: error };
        }
        throw error;
      });
      cache = { until: Date.now() + limits.modelCacheMs, models };
      return models;
    },

    /** One answer of the model. Its text comes piece by piece through `onText`. */
    chat(
      input: ChatInput,
      { signal, onText }: { signal: AbortSignal; onText: (text: string) => void },
    ): Promise<StepResult> {
      const { key, model, messages, tools, toolChoice } = input;
      return run(
        "/api/v1/chat/completions",
        {
          method: "POST",
          headers: { ...authorization(key), "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            messages,
            tools,
            tool_choice: toolChoice,
            stream: true,
            // The successor of `max_tokens`.
            max_completion_tokens: limits.maxTokens,
            // Only providers that do not collect what is sent.
            provider: { data_collection: "deny" },
          }),
        },
        { signal, ms: limits.idleMs },
        async (response, alive) => {
          const parser = createStreamParser(onText);
          const decoder = new TextDecoder();
          let size = 0;
          for await (const bytes of response.body ?? []) {
            alive();
            size += bytes.byteLength;
            if (size > streamLimits.bytes) throw new AssistantError("too_long");
            parser.push(decoder.decode(bytes, { stream: true }));
            if (parser.done) break;
          }
          return parser.end();
        },
      );
    },
  };
}

function toModel(entry: unknown): AssistantModel[] {
  const { id, name, pricing } = (entry ?? {}) as {
    id?: unknown;
    name?: unknown;
    pricing?: { prompt?: unknown; completion?: unknown };
  };
  if (typeof id !== "string" || !id || id.length > assistantLimits.modelLength) return [];
  // A negative price means that it varies.
  const price = (value: unknown) => {
    const number = typeof value === "string" && value ? Number(value) : NaN;
    return Number.isFinite(number) && number >= 0 ? number : null;
  };
  return [
    {
      id,
      name: typeof name === "string" && name ? name.slice(0, 200) : id,
      promptPrice: price(pricing?.prompt),
      completionPrice: price(pricing?.completion),
    },
  ];
}
