// Everything is protected by default. This fails when a page, a route handler or
// a server action neither checks the session nor is on the public list.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { publicPaths } from "./public-paths";

/** Server actions that work without a session. */
const publicActions = ["app/login/actions.ts#login"];

const source = join(process.cwd(), "src");
// `.fixture.tsx` pages are only part of the browser test build.
const files = readdirSync(source, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.(tsx?|jsx?|mjs|cjs)$/.test(file) && !/\.(test|fixture)\.tsx?$/.test(file))
  .map((file) => file.replaceAll("\\", "/"));

const parse = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

/** The URL of a file in `app/`, without the route groups. */
function urlPath(file: string): string {
  const parts = file.split("/").slice(1, -1);
  return `/${parts.filter((part) => !/^\(.*\)$/.test(part)).join("/")}`;
}

const has = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((modifier) => modifier.kind === kind);

/** Whether `name` is imported from `module`, so that no local look-alike counts. */
function imports(file: ts.SourceFile, name: string, module: string): boolean {
  return file.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      (statement.moduleSpecifier as ts.StringLiteral).text === module &&
      !!statement.importClause?.namedBindings &&
      ts.isNamedImports(statement.importClause.namedBindings) &&
      statement.importClause.namedBindings.elements.some(
        (element) => element.name.text === name && !element.propertyName,
      ),
  );
}

/** Whether the default export awaits `requireSession()` before anything else. */
function pageIsProtected(file: ts.SourceFile): boolean {
  if (!imports(file, "requireSession", "@/server/auth/session")) return false;
  const page = file.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && has(statement, ts.SyntaxKind.DefaultKeyword),
  );
  const first = page?.body?.statements[0];
  if (!first) return false;
  const expression = ts.isExpressionStatement(first)
    ? first.expression
    : ts.isVariableStatement(first)
      ? first.declarationList.declarations[0]?.initializer
      : undefined;
  return expression?.getText() === "await requireSession()";
}

/**
 * The names of the exports that are not `export const x = wrapper(…)`. Types and,
 * for route handlers, settings such as `dynamic` do not count.
 */
function unwrappedExports(file: ts.SourceFile, wrapper: string, only?: RegExp): string[] {
  const wrapped = imports(file, wrapper, "@/server/auth/protected");
  return file.statements.flatMap((statement) => {
    if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) return [];
    if (ts.isExportDeclaration(statement)) return statement.isTypeOnly ? [] : ["export {…}"];
    if (ts.isExportAssignment(statement)) return ["default"];
    if (!has(statement, ts.SyntaxKind.ExportKeyword)) return [];
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations
        .filter(({ name }) => !only || only.test(name.getText()))
        .filter(({ initializer }) => {
          const isCall = !!initializer && ts.isCallExpression(initializer);
          return !(wrapped && isCall && initializer.expression.getText() === wrapper);
        })
        .map(({ name }) => name.getText());
    }
    const name = (statement as ts.FunctionDeclaration).name?.text ?? "default";
    return !only || only.test(name) ? [name] : [];
  });
}

const isDirective = (statement: ts.Statement | undefined) =>
  !!statement &&
  ts.isExpressionStatement(statement) &&
  ts.isStringLiteral(statement.expression) &&
  statement.expression.text === "use server";

/** `"use server"` inside a function, which makes it an action of its own. */
function hasInlineAction(file: ts.SourceFile): boolean {
  const visit = (node: ts.Node): boolean =>
    (ts.isBlock(node) && isDirective(node.statements[0])) || !!ts.forEachChild(node, visit);
  return visit(file);
}

const httpMethods = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;

/** What is wrong with a file, if anything. */
function problems(path: string, text: string): string[] {
  const file = parse(path, text);
  const found: string[] = [];
  const name = path.split("/").at(-1)!.replace(/\.\w+$/, "");
  const inApp = path.startsWith("app/");

  if (inApp && (name === "page" || name === "default")) {
    if (!publicPaths.includes(urlPath(path)) && !pageIsProtected(file)) {
      found.push(`${path}: the page must start with "await requireSession()"`);
    }
  }
  if (inApp && name === "route" && !publicPaths.includes(urlPath(path))) {
    for (const method of unwrappedExports(file, "protectedRoute", httpMethods)) {
      found.push(`${path}: ${method} must be wrapped in protectedRoute()`);
    }
  }
  // Files that Next.js serves under their own address.
  if (inApp && /^(sitemap|robots|manifest|(icon|apple-icon|opengraph-image|twitter-image)\d*)$/.test(name)) {
    found.push(`${path}: a public file needs an entry in the public list`);
  }
  if (isDirective(file.statements[0])) {
    for (const action of unwrappedExports(file, "protectedAction")) {
      if (!publicActions.includes(`${path}#${action}`)) {
        found.push(`${path}: ${action} must be wrapped in protectedAction()`);
      }
    }
  }
  if (hasInlineAction(file)) found.push(`${path}: inline "use server" is not allowed`);
  return found;
}

describe("protection of pages, route handlers and server actions", () => {
  it("covers everything in src", () => {
    // The files that the rules apply to, so that an empty search cannot pass.
    expect(files).toContain("app/(app)/settings/page.tsx");
    expect(files).toContain("app/(app)/settings/actions.ts");
    expect(files).toContain("app/api/health/route.ts");

    expect(files.flatMap((file) => problems(file, readFileSync(join(source, file), "utf8")))).toEqual(
      [],
    );
  });

  const session = 'import { requireSession } from "@/server/auth/session";\n';
  const wrappers = 'import { protectedAction, protectedRoute } from "@/server/auth/protected";\n';

  it.each([
    ["a page without the check", "app/x/page.tsx", "export default function P() { return null; }"],
    [
      "a page that reads before the check",
      "app/x/page.tsx",
      `${session}export default async function P() { await load(); await requireSession(); }`,
    ],
    [
      "a page with its own look-alike",
      "app/x/page.tsx",
      "async function requireSession() {}\nexport default async function P() { await requireSession(); }",
    ],
    [
      "a page that does not wait",
      "app/x/page.tsx",
      `${session}export default async function P() { requireSession(); }`,
    ],
    ["an unwrapped route handler", "app/api/x/route.ts", "export async function GET() {}"],
    ["a re-exported route handler", "app/api/x/route.ts", 'export { GET } from "./other";'],
    ["an unwrapped action", "app/x/actions.ts", '"use server";\nexport async function save() {}'],
    ["an unwrapped action elsewhere", "lib/x.ts", '"use server";\nexport const save = async () => {};'],
    ["a default action", "lib/x.ts", '"use server";\nexport default async () => {};'],
    [
      "a second export beside the public login",
      "app/login/actions.ts",
      '"use server";\nexport async function other() {}',
    ],
    [
      "an inline action",
      "components/x.tsx",
      'export function X() { async function save() { "use server"; } }',
    ],
    ["a metadata route", "app/sitemap.ts", "export default function sitemap() {}"],
  ])("notices %s", (_, path, text) => {
    expect(problems(path, text)).not.toEqual([]);
  });

  it.each([
    [
      "app/x/page.tsx",
      `${session}export default async function P() { const s = await requireSession(); }`,
    ],
    ["app/api/x/route.ts", `${wrappers}export const GET = protectedRoute(async () => new Response());`],
    ["app/x/actions.ts", `"use server";\n${wrappers}export const save = protectedAction(async () => {});`],
  ])("accepts a protected %s", (path, text) => {
    expect(problems(path, text)).toEqual([]);
  });
});
