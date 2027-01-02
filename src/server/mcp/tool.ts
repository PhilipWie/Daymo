// How a tool is declared, and the one place that registers them. To add one,
// write it with `defineTool` in the file of its area and list it in `tools.ts`.
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";

import type { ApiTokenScope } from "../../lib/api-token";
import type { ToolAuthor } from "../services/actor";

import { errorResult, structuredResult } from "./results";

export type Tool = {
  name: string;
  /** The scope that a token needs. `read_write` for every tool that changes something. */
  scope: ApiTokenScope;
  description: string;
  input: z.ZodObject;
  register(server: McpServer, author: ToolAuthor): void;
  /** A call without an MCP server, with arguments that are not checked yet. */
  call(author: ToolAuthor, args: unknown): Promise<CallToolResult>;
};

type Definition<Input extends z.ZodObject, Output extends z.ZodObject> = {
  name: string;
  scope: ApiTokenScope;
  title: string;
  /** For a model that knows nothing about the app. */
  description: string;
  /** A `z.strictObject`, so that a misspelled argument is not silently ignored. */
  input: Input;
  output: Output;
  /** Of a writing tool: it removes or overwrites something. */
  destructive?: boolean;
  /** Of a writing tool: the same call again changes nothing more. */
  idempotent?: boolean;
  /** Throws `ToolError` for what the agent should be told, see `unwrap`. */
  run(author: ToolAuthor, input: z.output<Input>): Promise<z.input<Output>>;
};

export function defineTool<Input extends z.ZodObject, Output extends z.ZodObject>(
  definition: Definition<Input, Output>,
): Tool {
  const { name, scope, title, description, input, output, run } = definition;
  const readOnly = scope === "read";
  /** The call itself, with arguments that fit the schema. */
  async function execute(author: ToolAuthor, args: z.output<Input>): Promise<CallToolResult> {
    // The SDK would hand the message of every error to the client, so
    // nothing may get past this.
    try {
      const found = await run(author, args);
      // Also drops what the schema does not name.
      return structuredResult(output.parse(found) as Record<string, unknown>);
    } catch (error) {
      return errorResult(name, error);
    }
  }
  return {
    name,
    scope,
    description,
    input,
    async call(author, args) {
      // As the SDK does before it calls a registered tool.
      const parsed = input.safeParse(args);
      if (parsed.success) return execute(author, parsed.data as z.output<Input>);
      const problems = parsed.error.issues
        .slice(0, 10)
        .map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`);
      return {
        content: [{ type: "text", text: `Invalid input. ${problems.join("; ").slice(0, 500)}` }],
        isError: true,
      };
    },
    register(server, author) {
      server.registerTool(
        name,
        {
          title,
          description,
          // Typed as any object, as the SDK cannot follow the generic ones.
          inputSchema: input as z.ZodObject,
          outputSchema: output as z.ZodObject,
          annotations: {
            readOnlyHint: readOnly,
            destructiveHint: !readOnly && !!definition.destructive,
            idempotentHint: readOnly || !!definition.idempotent,
            openWorldHint: false,
          },
        },
        async (args) => execute(author, args as z.output<Input>),
      );
    },
  };
}

/** A token that may only read does not get the other tools: not listed, not callable. */
export function registerTools(
  server: McpServer,
  tools: readonly Tool[],
  author: ToolAuthor,
  scope: ApiTokenScope,
) {
  for (const tool of allowedTools(tools, scope)) tool.register(server, author);
}

export const allowedTools = (tools: readonly Tool[], scope: ApiTokenScope) =>
  tools.filter((tool) => scope === "read_write" || tool.scope === "read");
