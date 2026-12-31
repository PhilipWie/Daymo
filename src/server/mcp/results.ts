// What the tools answer: a structured result, or an error that the agent can act on.
import type { CallToolResult } from "@modelcontextprotocol/server";

import type { Invalid, InvalidReason } from "../services/results";

/** Its message goes to the agent, so it must not contain anything internal. */
export class ToolError extends Error {}

export const structuredResult = (content: Record<string, unknown>): CallToolResult => ({
  structuredContent: content,
  // For clients that only read text.
  content: [{ type: "text", text: JSON.stringify(content) }],
});

// What `withoutQueryDetails` makes of an error says nothing about the data.
const withoutDetails = /^(Database query failed \([\w ]+\)|Unexpected \w+)\.$/;

/** One line, without content, token or arguments. */
export function logFailure(where: string, error?: unknown) {
  const known = error instanceof Error && withoutDetails.test(error.message);
  const what = known ? ` ${error.message}` : "";
  console.error(`${new Date().toISOString()} MCP ${where} failed.${what}`);
}

export function errorResult(tool: string, error: unknown): CallToolResult {
  const expected = error instanceof ToolError;
  if (!expected) logFailure(`tool ${tool}`, error);
  const text = expected ? error.message : "Something went wrong in Daymo. Try again later.";
  return { content: [{ type: "text", text }], isError: true };
}

/** What to do about a refusal, where naming the fields is not enough. */
const hints: Partial<Record<InvalidReason, string>> = {
  project_not_found: "Project not found. Call list_projects for valid IDs.",
  tag_not_found: "Tag not found. Call list_projects for valid tag IDs.",
  parent_not_found: "Parent task not found. Call search_tasks for valid IDs.",
  task_not_found: "Task not found. Call search_tasks for valid IDs.",
  too_many_entries: "Too many entries. Ask for fewer days.",
};

function explain({ reason, fields }: Invalid): string {
  if (hints[reason]) return hints[reason];
  const names = fields?.length ? ` Check: ${fields.join(", ")}.` : "";
  if (reason === "invalid_input") {
    // Names are the likely mistake.
    const wantsIds = fields?.some((field) => /^(projects?|tags?)(Ids?)?(\.|$)/.test(field));
    return `Invalid input.${names}${wantsIds ? " Use IDs from list_projects, not names." : ""}`;
  }
  return `Refused: ${reason.replaceAll("_", " ")}.${names}`;
}

type Refusal =
  | Invalid
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "conflict"; current: unknown };

/** The successful result of a service, or a `ToolError` that says why there is none. */
export function unwrap<Result extends { status: "ok" } | Refusal>(
  result: Result,
  { notFound = "Not found. Check the ID." } = {},
): Extract<Result, { status: "ok" }> {
  const found = result as { status: "ok" } | Refusal;
  switch (found.status) {
    case "ok":
      return result as Extract<Result, { status: "ok" }>;
    case "invalid":
      throw new ToolError(explain(found));
    case "not_found":
      throw new ToolError(notFound);
    case "forbidden":
      throw new ToolError("This is not allowed for an agent.");
    case "conflict": {
      const { version } = found.current as { version?: number };
      const now = version === undefined ? "" : ` Its version is now ${version}.`;
      throw new ToolError(`It was changed in the meantime.${now} Read it again, then retry.`);
    }
  }
}
