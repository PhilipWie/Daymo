// For whom the tests call the services.
import type { Author } from "@/server/services/actor";

/** The ID of the test user. Tests that read its settings insert it with this ID. */
export const userId = "0198a000-0000-7000-8000-0000000000aa";

export const ui: Author = { actor: "ui", userId };
export const system: Author = { actor: "system", userId };
/** The audit log has no foreign key to the tokens, so any ID will do. */
export const mcp = (tokenId = "0198a000-0000-7000-8000-0000000000bb"): Author => ({
  actor: "mcp",
  userId,
  tokenId,
});
