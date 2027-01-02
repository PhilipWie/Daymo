// The tools of the assistant are those of an MCP client that may read and write:
// the same definitions, schemas and handlers, called without a server.
import { z } from "zod";

import { allowedTools, type Tool } from "../mcp/tool";
import { tools as allTools } from "../mcp/tools";

import type { ToolDefinition } from "./openrouter";

export function assistantTools(tools: readonly Tool[] = allTools) {
  const allowed = allowedTools(tools, "read_write");
  return {
    byName: new Map(allowed.map((tool) => [tool.name, tool])),
    definitions: allowed.map((tool): ToolDefinition => {
      // As a client of MCP reads it: what may be sent, not what it becomes.
      const parameters = z.toJSONSchema(tool.input, { io: "input" });
      delete parameters.$schema;
      return {
        type: "function",
        function: { name: tool.name, description: tool.description, parameters },
      };
    }),
  };
}
