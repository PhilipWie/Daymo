// How a tool is declared, and the one place that registers them. To add one,
// write it with `defineTool` in the file of its area and list it in `tools.ts`.
import type { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";

import type { ApiTokenScope } from "../../lib/api-token";
import type { McpAuthor } from "../services/actor";

import { errorResult, structuredResult } from "./results";

export type Tool = {
  name: string;
  /** The scope that a token needs. `read_write` for every tool that changes something. */
  scope: ApiTokenScope;
  register(server: McpServer, author: McpAuthor): void;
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
  run(author: McpAuthor, input: z.output<Input>): Promise<z.input<Output>>;
};

export function defineTool<Input extends z.ZodObject, Output extends z.ZodObject>(
  definition: Definition<Input, Output>,
): Tool {
  const { name, scope, title, description, input, output, run } = definition;
  const readOnly = scope === "read";
  return {
    name,
    scope,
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
        async (args) => {
          // The SDK would hand the message of every error to the client, so
          // nothing may get past this.
          try {
            const found = await run(author, args as z.output<Input>);
            // Also drops what the schema does not name.
            return structuredResult(output.parse(found) as Record<string, unknown>);
          } catch (error) {
            return errorResult(name, error);
          }
        },
      );
    },
  };
}

/** A token that may only read does not get the other tools: not listed, not callable. */
export function registerTools(
  server: McpServer,
  tools: readonly Tool[],
  author: McpAuthor,
  scope: ApiTokenScope,
) {
  for (const tool of tools) {
    if (scope === "read_write" || tool.scope === "read") tool.register(server, author);
  }
}
