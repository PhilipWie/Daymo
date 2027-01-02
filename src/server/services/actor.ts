export const actors = ["ui", "mcp", "system", "assistant"] as const;

/** Who makes a change. The audit log records it. */
export type Actor = (typeof actors)[number];

/**
 * For whom a service acts, its first argument: who makes the change, for which
 * user, and for MCP with which token. No input can name the user.
 */
export type Author = {
  userId: string;
  /** Told about each change that is written for this author. */
  onChange?: (changeId: string) => void;
} & (
  | { actor: Exclude<Actor, "mcp">; tokenId?: never }
  | { actor: "mcp"; tokenId: string }
);

export type McpAuthor = Extract<Author, { actor: "mcp" }>;

/** The built-in chat, which acts for the user of the session. */
export type AssistantAuthor = Author & {
  actor: "assistant";
  /** One message of the chat, by which its idempotency keys are told apart. */
  runId: string;
};

/** Who calls the tools: an agent over MCP or the assistant. */
export type ToolAuthor = McpAuthor | AssistantAuthor;

/** The author of what the user does in the browser. */
export const authorOf = ({ userId }: { userId: string }): Author => ({ actor: "ui", userId });
