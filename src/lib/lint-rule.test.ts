// Checks the rule against hard-coded UI text in `eslint.config.mjs`.
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const eslint = new ESLint();

/** How many strings the rule reports in this JSX. */
async function reported(jsx: string): Promise<number> {
  const code = `export const Sample = ({ ok, t, name }: any) => ${jsx};\n`;
  const [result] = await eslint.lintText(code, { filePath: "src/components/sample.tsx" });
  return result!.messages.filter((message) => message.ruleId === "no-restricted-syntax").length;
}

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
  ])("reports %s", async (jsx) => {
    expect(await reported(jsx)).toBe(1);
  });

  it.each([
    '<p className="p-4">{t("title")}</p>',
    '<p>{ok === "yes" ? t("yes") : null}</p>',
    '<p>{ok === "yes" && name}</p>',
    "<p> · 12 % </p>",
    '<button type="button" aria-label={t("close")} />',
    '<img alt="" src="/a.png" />',
  ])("accepts %s", async (jsx) => {
    expect(await reported(jsx)).toBe(0);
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
