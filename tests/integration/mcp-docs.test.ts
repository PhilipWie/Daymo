// The lists of tools in the documentation match the server (M-MCP-01).
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { tools } from "@/server/mcp/tools";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

/** The names and scopes of a table `| Tool | Purpose | Scope |`, one entry per name. */
function documented(path: string) {
  const lines = read(path).split("\n");
  const head = lines.indexOf("| Tool | Purpose | Scope |");
  expect(head, path).toBeGreaterThan(-1);
  const end = lines.findIndex((line, at) => at > head && !line.startsWith("|"));
  return lines.slice(head + 2, end).flatMap((line) => {
    const [, names, , scope] = line.split("|").map((cell) => cell.trim());
    return names!.split(",").map((name) => `${name.trim()} ${scope}`.replaceAll("`", ""));
  });
}

const served = tools.map(({ name, scope }) => `${name} ${scope}`).sort();

describe("the documentation of the tools", () => {
  it.each(["docs/mcp.md", "docs/spec.md"])("%s names every tool with its scope", (path) => {
    expect(documented(path).sort()).toEqual(served);
  });

  it("lets Hermes ask before every tool that changes something", () => {
    const asked = [...read("docs/mcp.md").matchAll(/^ {4}mcp__daymo__(\w+): ask$/gm)];
    const changing = tools.filter(({ scope }) => scope === "read_write").map(({ name }) => name);
    expect(asked.map((match) => match[1]).sort()).toEqual(changing.sort());
  });
});
