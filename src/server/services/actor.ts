export const actors = ["ui", "mcp", "system"] as const;

/** Who makes a change. The audit log records it. */
export type Actor = (typeof actors)[number];
