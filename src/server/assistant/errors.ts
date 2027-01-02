// What can go wrong between Daymo and OpenRouter, as kinds. Nothing of the key,
// the messages or the text of the provider is kept or logged.
import type { AssistantErrorKind } from "../../lib/assistant";

export class AssistantError extends Error {
  constructor(
    readonly kind: AssistantErrorKind,
    readonly status?: number,
  ) {
    super(`Assistant request failed: ${kind}`);
  }
}

const byType: Record<string, AssistantErrorKind> = {
  context_length_exceeded: "too_long",
  max_tokens_exceeded: "too_long",
  token_limit_exceeded: "too_long",
  string_too_long: "too_long",
  payload_too_large: "too_long",
  authentication: "bad_key",
  payment_required: "no_credit",
  rate_limit_exceeded: "rate_limited",
  permission_denied: "refused",
  content_policy_violation: "refused",
  refusal: "refused",
  timeout: "timeout",
};

const byStatus: Record<number, AssistantErrorKind> = {
  401: "bad_key",
  402: "no_credit",
  403: "refused",
  // No endpoint serves the model under the data policy that is asked for.
  404: "no_provider",
  408: "timeout",
  413: "too_long",
  429: "rate_limited",
  503: "no_provider",
  504: "timeout",
  524: "timeout",
};

/** Of a status and of the `error` of OpenRouter, which is not trusted to have a form. */
export function kindOfError(status: number | undefined, error?: unknown): AssistantErrorKind {
  const { code, metadata } = (error ?? {}) as {
    code?: unknown;
    metadata?: { error_type?: unknown };
  };
  const type = metadata?.error_type;
  if (typeof type === "string" && Object.hasOwn(byType, type)) return byType[type]!;
  const number = typeof code === "number" ? code : status;
  return (number !== undefined && byStatus[number]) || "unavailable";
}

/** One line with the kind and the status, nothing else. */
export function logAssistantFailure({ kind, status }: { kind: string; status?: number }) {
  const number = status === undefined ? "" : ` (status ${status})`;
  console.error(`${new Date().toISOString()} Assistant request failed: ${kind}${number}`);
}
