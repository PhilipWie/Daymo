// Tags, projects and priorities.

import { maxLength } from "../task-input";
import type { TaskPriority } from "../task-values";
import { match, type Found, type Match } from "./matches";
import type { Token } from "./tokens";
import { table } from "./words";

const priorities = table<TaskPriority>({
  "!hoch": "high", "!high": "high", "!1": "high",
  "!mittel": "medium", "!medium": "medium", "!2": "medium",
  "!niedrig": "low", "!low": "low", "!3": "low",
});

/** Letters, digits, "_", "-" and "/", with at least one letter. */
function nameOf(token: Token, max: number): string | null {
  const name = token.word.slice(1);
  if (!/^[\p{L}\p{M}\p{N}_/-]+$/u.test(name) || !/\p{L}/u.test(name)) return null;
  // With the capitals as written.
  const written = token.original.slice(1);
  return written.length <= max ? written : null;
}

export function marked(tokens: Token[], index: number): Match | null {
  const token = tokens[index]!;
  const one = (found: Found) => match(found, tokens, index, index + 1);
  if (token.quotedProject !== null) {
    const name = token.quotedProject.normalize("NFC").replace(/\s+/g, " ").trim();
    return name && !name.includes("\0") && name.length <= maxLength.projectName
      ? one({ kind: "project", value: name })
      : null;
  }
  const priority = priorities.get(token.word);
  if (priority) return one({ kind: "priority", value: priority });
  if (token.word.startsWith("#")) {
    const name = nameOf(token, maxLength.tagName);
    return name === null ? null : one({ kind: "tag", value: name });
  }
  if (token.word.startsWith("@")) {
    const name = nameOf(token, maxLength.projectName);
    return name === null ? null : one({ kind: "project", value: name });
  }
  return null;
}

