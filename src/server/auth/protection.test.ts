// Everything is protected by default. This fails when a page, layout, metadata
// function, route handler or server action neither checks the session nor is on a
// public list.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

import { publicPaths } from "./public-paths";

/** Server actions that work without a session. */
const publicActions = ["app/login/actions.ts#login"];

/**
 * Layouts and metadata functions that may do more than read translations without
 * a session. The root layout only reads the language and theme of the request,
 * which the login and error pages need too.
 */
const publicRenderers = ["app/layout.tsx#default", "app/layout.tsx#generateViewport"];

const source = join(process.cwd(), "src");
// `.fixture.tsx` pages are only part of the browser test build.
const files = readdirSync(source, { recursive: true, withFileTypes: true })
  // A folder can have the extension too, such as `app/sw.js`.
  .filter((entry) => entry.isFile())
  .map((entry) => relative(source, join(entry.parentPath, entry.name)))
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

const defaultFunction = (file: ts.SourceFile) =>
  file.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && has(statement, ts.SyntaxKind.DefaultKeyword),
  );

/** Whether the function awaits `requireSession()` before anything else. */
function checksSessionFirst(file: ts.SourceFile, fn: ts.FunctionDeclaration): boolean {
  if (!imports(file, "requireSession", "@/server/auth/session")) return false;
  const first = fn.body?.statements[0];
  if (!first) return false;
  const expression = ts.isExpressionStatement(first)
    ? first.expression
    : ts.isVariableStatement(first)
      ? first.declarationList.declarations[0]?.initializer
      : undefined;
  return expression?.getText() === "await requireSession()";
}

/** Whether the function calls nothing but `getTranslations` and what it returns. */
function onlyTranslates(file: ts.SourceFile, fn: ts.FunctionDeclaration): boolean {
  if (!imports(file, "getTranslations", "next-intl/server")) return false;
  const translators = new Set<string>();
  const visit = (node: ts.Node): boolean => {
    if (ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node)) return true;
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText();
      if (callee !== "getTranslations" && !translators.has(callee)) return true;
      const { parent } = node;
      if (callee === "getTranslations" && ts.isAwaitExpression(parent)) {
        if (ts.isVariableDeclaration(parent.parent)) translators.add(parent.parent.name.getText());
      }
    }
    return !!ts.forEachChild(node, visit);
  };
  return !!fn.body && !visit(fn.body);
}

/**
 * Next.js can run these without the page: a layout on its own, and the metadata
 * before it. So each checks the session itself, or only reads translations.
 */
function unprotectedRenderers(path: string, file: ts.SourceFile): string[] {
  const name = path.split("/").at(-1)!.replace(/\.\w+$/, "");
  const isLayout = name === "layout" || name === "template";
  const metadata = /^generate(Metadata|Viewport)$/;
  const safe = (fn: ts.FunctionDeclaration) =>
    checksSessionFirst(file, fn) || onlyTranslates(file, fn);

  const found = file.statements.flatMap((statement) => {
    if (ts.isFunctionDeclaration(statement) && has(statement, ts.SyntaxKind.ExportKeyword)) {
      const isDefault = has(statement, ts.SyntaxKind.DefaultKeyword);
      const exported = isDefault ? "default" : statement.name!.text;
      const applies = isDefault ? isLayout : metadata.test(exported);
      return applies && !safe(statement) ? [exported] : [];
    }
    // Other ways to export them cannot be checked, so they are not allowed.
    if (ts.isVariableStatement(statement) && has(statement, ts.SyntaxKind.ExportKeyword)) {
      return statement.declarationList.declarations
        .map((declaration) => declaration.name.getText())
        .filter((exported) => metadata.test(exported));
    }
    if (ts.isExportDeclaration(statement)) return ["export {…}"];
    return isLayout && ts.isExportAssignment(statement) ? ["default"] : [];
  });
  return found.filter((exported) => !publicRenderers.includes(`${path}#${exported}`));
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
const changeMethods = /^(POST|PUT|PATCH|DELETE)$/;

/**
 * The route handlers for changes that do not call `readChange`, which checks the
 * origin of the request.
 */
function uncheckedChanges(file: ts.SourceFile): string[] {
  const reads = imports(file, "readChange", "@/server/change-route");
  const calls = (node: ts.Node): boolean =>
    (ts.isCallExpression(node) && node.expression.getText() === "readChange") ||
    !!ts.forEachChild(node, calls);
  return file.statements.flatMap((statement) => {
    if (!has(statement, ts.SyntaxKind.ExportKeyword)) return [];
    const handlers = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.map((node) => ({ name: node.name.getText(), node }))
      : ts.isFunctionDeclaration(statement) && statement.name
        ? [{ name: statement.name.text, node: statement }]
        : [];
    return handlers
      .filter(({ name, node }) => changeMethods.test(name) && !(reads && calls(node)))
      .map(({ name }) => name);
  });
}

/** What is wrong with a file, if anything. */
function problems(path: string, text: string): string[] {
  const file = parse(path, text);
  const found: string[] = [];
  const name = path.split("/").at(-1)!.replace(/\.\w+$/, "");
  const inApp = path.startsWith("app/");

  if (inApp && (name === "page" || name === "default")) {
    const page = defaultFunction(file);
    if (!publicPaths.includes(urlPath(path)) && !(page && checksSessionFirst(file, page))) {
      found.push(`${path}: the page must start with "await requireSession()"`);
    }
  }
  if (inApp) {
    for (const exported of unprotectedRenderers(path, file)) {
      found.push(`${path}: ${exported} must start with "await requireSession()"`);
    }
  }
  if (inApp && name === "route" && !publicPaths.includes(urlPath(path))) {
    for (const method of unwrappedExports(file, "protectedRoute", httpMethods)) {
      found.push(`${path}: ${method} must be wrapped in protectedRoute()`);
    }
  }
  if (path.startsWith("app/api/") && name === "route") {
    for (const method of uncheckedChanges(file)) {
      found.push(`${path}: ${method} must read its body with readChange()`);
    }
  }
  // Files that Next.js serves under their own address.
  const listed = path === "app/manifest.ts" && publicPaths.includes("/manifest.webmanifest");
  if (inApp && !listed && /^(sitemap|robots|manifest|(icon|apple-icon|opengraph-image|twitter-image)\d*)$/.test(name)) {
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

describe("protection of pages, layouts, metadata, route handlers and actions", () => {
  it("covers everything in src", () => {
    // The files that the rules apply to, so that an empty search cannot pass.
    expect(files).toContain("app/(app)/settings/page.tsx");
    expect(files).toContain("app/(app)/settings/actions.ts");
    expect(files).toContain("app/api/health/route.ts");
    expect(files).toContain("app/sw.js/route.ts");

    expect(files.flatMap((file) => problems(file, readFileSync(join(source, file), "utf8")))).toEqual(
      [],
    );
  });

  // Public for the proxy, as agents have no session. It checks a token instead.
  it("refuses every request to /mcp without a token", async () => {
    // Never connected to: nothing is looked up without a token.
    vi.stubEnv("DATABASE_URL", "postgres://unused@127.0.0.1:1/unused");
    const route: Record<string, unknown> = await import("@/app/mcp/route");
    const methods = Object.keys(route).filter((name) => httpMethods.test(name));

    expect(methods).toContain("POST");
    for (const method of methods) {
      const handler = route[method] as (request: Request) => Promise<Response>;
      const response = await handler(new Request("http://daymo.test/mcp", { method }));
      expect([method, response.status]).toEqual([method, 401]);
    }
    vi.unstubAllEnvs();
  });

  it("has a public entry for every file in public/, and no other icon paths", () => {
    const served = readdirSync(join(process.cwd(), "public"), {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile())
      .map((entry) => `/${relative(join(process.cwd(), "public"), join(entry.parentPath, entry.name))}`)
      .sort();

    expect(publicPaths.filter((path) => path.startsWith("/icons/")).sort()).toEqual(served);
  });

  const session = 'import { requireSession } from "@/server/auth/session";\n';
  const wrappers = 'import { protectedAction, protectedRoute } from "@/server/auth/protected";\n';

  const translate = 'import { getTranslations } from "next-intl/server";\n';

  const change = 'import { readChange } from "@/server/change-route";\n';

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
    [
      "a change that does not check the origin",
      "app/api/x/route.ts",
      `${wrappers}export const POST = protectedRoute(async (_, request) => Response.json(await request.json()));`,
    ],
    [
      "a change with its own look-alike",
      "app/api/x/route.ts",
      `${wrappers}const readChange = async () => {};
      export const DELETE = protectedRoute(async () => { await readChange(); return new Response(); });`,
    ],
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
    [
      "metadata that loads data",
      "app/x/page.tsx",
      `${session}${translate}export async function generateMetadata() { return { title: await load() }; }
      export default async function P() { await requireSession(); }`,
    ],
    [
      "metadata that loads data after the translations",
      "app/x/not-found.tsx",
      `${translate}export async function generateMetadata() { const t = await getTranslations("X"); return { title: t(load()) }; }`,
    ],
    [
      "a viewport that reads data",
      "app/x/not-found.tsx",
      "export async function generateViewport() { return await load(); }",
    ],
    [
      "metadata as a variable",
      "app/x/not-found.tsx",
      "export const generateMetadata = async () => ({});",
    ],
    ["re-exported metadata", "app/x/not-found.tsx", 'export { generateMetadata } from "./other";'],
    [
      "a layout without the check",
      "app/x/layout.tsx",
      "export default async function L() { return await load(); }",
    ],
    ["a template without the check", "app/x/template.tsx", "export default function T() { load(); }"],
    ["a layout that cannot be checked", "app/x/layout.tsx", "const L = () => null;\nexport default L;"],
  ])("notices %s", (_, path, text) => {
    expect(problems(path, text)).not.toEqual([]);
  });

  it.each([
    [
      "app/x/not-found.tsx",
      `${translate}export async function generateMetadata() { const t = await getTranslations("X"); return { title: t("title") }; }`,
    ],
    [
      "app/x/layout.tsx",
      `${session}export default async function L() { await requireSession(); return await load(); }`,
    ],
    [
      "app/x/not-found.tsx",
      `${session}export async function generateMetadata() { await requireSession(); return await load(); }`,
    ],
    [
      "app/x/page.tsx",
      `${session}export default async function P() { const s = await requireSession(); }`,
    ],
    ["app/api/x/route.ts", `${wrappers}export const GET = protectedRoute(async () => new Response());`],
    [
      "app/api/x/route.ts",
      `${wrappers}${change}export const PUT = protectedRoute(async (_, request) => { await readChange(request, schema); return new Response(); });`,
    ],
    ["app/x/actions.ts", `"use server";\n${wrappers}export const save = protectedAction(async () => {});`],
  ])("accepts a safe %s", (path, text) => {
    expect(problems(path, text)).toEqual([]);
  });
});
