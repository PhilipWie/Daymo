// Checks the project's own rules in `eslint.config.mjs`.
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const eslint = new ESLint();

/** How many strings the rule reports in this module. */
async function reportedInModule(code: string): Promise<number> {
  const [result] = await eslint.lintText(`${code}\n`, { filePath: "src/components/sample.tsx" });
  return result!.messages.filter((message) => message.ruleId === "no-restricted-syntax").length;
}

/** How many strings the rule reports in this JSX. */
const reported = (jsx: string) =>
  reportedInModule(`export const Sample = ({ ok, t, name }: any) => ${jsx};`);

// Loading the configuration takes a while the first time.
beforeAll(async () => {
  await reported("<p />");
}, 60_000);

describe("rule against hard-coded UI text", () => {
  it.each([
    "<p>Hallo</p>",
    "<>Hallo</>",
    '<p>{"Hallo"}</p>',
    "<p>{`Hallo ${name}`}</p>",
    '<p>{ok ? "Ja" : null}</p>',
    '<p>{ok ? null : "Nein"}</p>',
    '<p>{ok && "Ja"}</p>',
    '<p>{name ?? "Unbekannt"}</p>',
    '<p>{"Hallo " + name}</p>',
    '<p>{ok ? "a" + name : null}</p>',
    '<p>{ok ? null : ok && "Ja"}</p>',
    '<button aria-label="Schließen" />',
    '<input placeholder={"Suchen"} />',
    "<div title={`Seite ${name}`} />",
    '<img alt={ok ? "Foto" : ""} src="/a.png" />',
    '<p>{`${ok ? "Ja" : null}`}</p>',
    "<div title={`${ok && `Seite`}`} />",
    '<Card description="Text" />',
    '<Card heading="Text" />',
    '<Card message="Text" />',
    '<Card hint="Text" />',
    '<Card error="Text" />',
    '<Card legend="Text" />',
    '<Card caption="Text" />',
    '<Card text="Text" />',
  ])("reports %s", async (jsx) => {
    expect(await reported(jsx)).toBe(1);
  });

  it.each([
    '<p className="p-4">{t("title")}</p>',
    '<p>{ok === "yes" ? t("yes") : null}</p>',
    '<p>{ok === "yes" && name}</p>',
    "<p> · 12 % </p>",
    '<p>{`${ok ? t("yes") : t("no")} · ${name}`}</p>',
    '<button type="button" aria-label={t("close")} />',
    '<img alt="" src="/a.png" />',
  ])("accepts %s", async (jsx) => {
    expect(await reported(jsx)).toBe(0);
  });
});

describe("rule against hard-coded metadata", () => {
  it.each([
    'export const metadata = { title: "Seite" };',
    'export const metadata: Metadata = { description: "Text" };',
    'export const metadata = { "title": "Seite" } satisfies Metadata;',
    'export const metadata = { openGraph: { title: "Seite" } };',
    'export const metadata = { title: { default: "Seite" } };',
    'export const metadata = { title: { template: "%s · Daymo" } };',
    'export async function generateMetadata() { return { title: "Seite" }; }',
    'export function generateMetadata() { return { description: ok ? "Text" : t("x") }; }',
    'export const generateMetadata = () => ({ title: `Seite ${id}` });',
    'export const generateMetadata = async () => { return { title: "Seite" }; };',
  ])("reports %s", async (code) => {
    expect(await reportedInModule(code)).toBe(1);
  });

  it.each([
    'export const metadata = { title: appName, description: t("description") };',
    "export const metadata = { title: { template: `%s · ${appName}` } };",
    'export const metadata = { robots: "noindex", openGraph: { type: "website" } };',
    'export async function generateMetadata() { const t = await getTranslations("NotFound"); return { title: t("title") }; }',
    'export const settings = { title: "not metadata" };',
  ])("accepts %s", async (code) => {
    expect(await reportedInModule(code)).toBe(0);
  });
});

// Not reported although it is UI text. Review has to catch these.
describe("known limits of the rule", () => {
  it.each([
    // More than two expressions deep.
    '<p>{ok ? (name ? (t ? "Ja" : null) : null) : null}</p>',
    '<p>{`${ok ? (name ?? "Ja") : null}${ok && (name ? (t || "Ja") : null)}`}</p>',
  ])("does not see deeply nested text in %s", async (jsx) => {
    expect(await reported(jsx)).toBe(0);
  });

  it.each([
    'const label = "Ja"; export const Sample = () => <p title={label}>{label}</p>;',
    'const title = "Seite"; export const metadata = { title };',
  ])("does not follow variables in %s", async (code) => {
    expect(await reportedInModule(code)).toBe(0);
  });
});

describe("rule against style attributes", () => {
  it.each([
    "<div style={{ top: 1 }} />",
    '<div style="top: 1px" />',
    "<Block style={t} />",
  ])("reports %s", async (jsx) => {
    expect(await reported(jsx)).toBe(1);
  });

  it.each(['<div className="top-1" />', "<ThemeStyle styles={t} />"])("accepts %s", async (jsx) => {
    expect(await reported(jsx)).toBe(0);
  });
});

describe("rule against native lists", () => {
  it("reports a select", async () => {
    expect(await reported("<select />")).toBe(1);
  });

  it("accepts the list of the app", async () => {
    expect(await reported("<Select />")).toBe(0);
  });
});

describe("rule against a second way to format", () => {
  it.each([
    'import { useFormatter } from "next-intl";',
    'import { createFormatter } from "next-intl";',
    'import { getFormatter } from "next-intl/server";',
  ])("reports %s", async (code) => {
    const [result] = await eslint.lintText(code, { filePath: "src/lib/sample.ts" });
    const rules = result!.messages.map((message) => message.ruleId);

    expect(rules).toContain("no-restricted-imports");
  });
});

describe("rule about the direction of imports", () => {
  const reportedImports = async (code: string, filePath: string) => {
    const [result] = await eslint.lintText(`${code}\n`, { filePath });
    return result!.messages.filter((message) => message.ruleId === "no-restricted-imports").length;
  };

  it.each([
    ["src/components/sample.tsx", 'import { x } from "@/features/tasks/tasks-provider";'],
    ["src/components/ui/sample.tsx", 'import { x } from "../../features/tasks/types";'],
    ["src/lib/sample.ts", 'export { x } from "@/features/tasks/paths";'],
    ["src/server/services/sample.ts", 'import type { X } from "@/features/tasks/types";'],
    ["src/features/history/sample.ts", 'import { x } from "@/features/tasks/state";'],
    ["src/features/history/sample.ts", 'import { x } from "../tasks/state";'],
    ["src/features/history/sample.ts", 'import type { X } from "../../features/tasks/state";'],
    ["src/features/trash/sample.ts", 'import { x } from "@/features/history/types";'],
    ["src/features/tasks/sample.ts", 'import { x } from "../trash/types";'],
    ["src/features/history/sample.test.ts", 'import { x } from "@/features/tasks/state";'],
  ])("reports in %s: %s", async (file, code) => {
    expect(await reportedImports(code, file)).toBe(1);
  });

  it.each([
    ["src/features/trash/sample.ts", 'import { x } from "@/features/tasks/tasks-provider";'],
    ["src/features/history/sample.ts", 'import type { X } from "../tasks/types";'],
    ["src/features/history/sample.ts", 'import { x } from "../../lib/locale";'],
    ["src/features/search/sample.ts", 'import { x } from "@/features/tasks/state";'],
    ["src/features/tasks/sample.ts", 'import { x } from "../quick-add/preview";'],
    ["src/app/sample.tsx", 'import { x } from "@/features/tasks/state";'],
    ["src/components/sample.test.tsx", 'import { x } from "@/features/tasks/api";'],
  ])("accepts in %s: %s", async (file, code) => {
    expect(await reportedImports(code, file)).toBe(0);
  });

  it.each([
    "src/app/sample.tsx",
    "src/components/sample.tsx",
    "src/components/sample.test.tsx",
    "src/server/services/sample.ts",
    "src/features/tasks/sample.ts",
    "src/features/history/sample.ts",
  ])("keeps the rule against a second way to format in %s", async (file) => {
    expect(await reportedImports('import { useFormatter } from "next-intl";', file)).toBe(1);
  });
});

describe("rule against writes that skip the audit log", () => {
  const reportedInService = async (code: string, file = "src/server/services/sample.ts") => {
    const [result] = await eslint.lintText(`${code}\n`, { filePath: file });
    return result!.messages.filter((message) => message.ruleId === "no-restricted-syntax").length;
  };

  it.each([
    "await db.insert(tasks).values({});",
    "await tx.update(projects).set({});",
    "await db.delete(tags);",
    "await db.delete(schema.taskTags);",
    "await db.delete(description.table);",
    "await tx.update(kindOf(kind).table).set({});",
    "await db.insert(auditLog).values([]);",
    "await db.update(auditLog).set({ before: null, after: null });",
    "await db.delete(projects);",
    "await db.delete(taskTags);",
    "await db.execute(sql`delete from tasks`);",
    "await db.execute(sql`update ${tasks} set title = ''`);",
    'await client.query("insert into task_tags values ($1, $2)");',
    'await client.query("update public.tasks set title = $1");',
    "await client.query('delete from \"public\".\"tags\"');",
    "await db.execute(sql`truncate table public.audit_log`);",
    "await db.execute(sql`insert into public.${tasks} default values`);",
    'import { tasks as t } from "../db/schema";',
    'import { users, taskTags as links } from "@/server/db/schema";',
  ])("reports %s", async (code) => {
    expect(await reportedInService(code)).toBe(1);
  });

  it.each([
    "await db.select().from(tasks);",
    "await db.update(users).set({});",
    "await change.update('update', 'task', [id], {});",
    "await db.execute(sql`select * from tasks for update`);",
  ])("accepts %s", async (code) => {
    expect(await reportedInService(code)).toBe(0);
  });

  it.each([
    'import { tasks, users } from "../db/schema";',
    'import { tasks as taskService } from "./elsewhere";',
  ])("accepts the import %s", async (code) => {
    expect(await reportedInService(code)).toBe(0);
  });

  // Not reported although it writes. The audit test has to catch these.
  it.each([
    "const t = tasks; await db.delete(t);",
    "const { tasks: t } = schema; await db.delete(t);",
    'await db["delete"](tasks);',
    'await client.query("delete from " + "tasks");',
  ])("does not see %s", async (code) => {
    expect(await reportedInService(code)).toBe(0);
  });

  it("allows them in change.ts", async () => {
    const code = "await tx.insert(auditLog).values([]);";

    expect(await reportedInService(code, "src/server/services/change.ts")).toBe(0);
  });
});
