export const actors = ["ui", "mcp", "system"] as const;

/** Who makes a change. The audit log records it. */
export type Actor = (typeof actors)[number];

/**
 * For whom a service acts, its first argument: who makes the change, for which
 * user, and for MCP with which token. No input can name the user.
 */
export type Author = { actor: Actor; userId: string; tokenId?: string };

/** The author of what the user does in the browser. */
export const authorOf = ({ userId }: { userId: string }): Author => ({ actor: "ui", userId });
