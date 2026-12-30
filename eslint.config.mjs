import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

// UI text belongs in `src/messages/`. `react/jsx-no-literals` misses attributes
// and conditional expressions, so this uses the core rule with own selectors.
// Text that only contains digits, punctuation or symbols is allowed.
//
// Known limits, also listed in `src/lib/lint-rule.test.ts`: text nested more than
// two expressions deep and text held in a variable are not reported.

// A string with a letter. The `s` of `%s` in a title template does not count.
const textNode = String.raw`:matches(Literal[value=/(?<!%)\p{L}/u], TemplateLiteral:has(> TemplateElement[value.raw=/(?<!%)\p{L}/u]))`;

// The places of an expression whose value can end up on screen.
const branches = [
  "ConditionalExpression > .consequent",
  "ConditionalExpression > .alternate",
  "LogicalExpression > .right",
  "LogicalExpression[operator!='&&'] > .left",
  "BinaryExpression[operator='+'] > *",
  "TemplateLiteral > .expressions",
];

/**
 * Selects text that is a child of `parent` or up to two expressions below it.
 * `field` restricts which child of `parent` counts, such as `.value`.
 */
function textBelow(parent, field = "") {
  const nested = branches.flatMap((outer) => {
    const [type, place] = outer.split(" > ");
    return [
      `${parent} > ${type}${field} > ${place}${textNode}`,
      ...branches.map((inner) => {
        const [innerType, innerPlace] = inner.split(" > ");
        const combined = place === "*" ? innerType : `${innerType}${place}`;
        return `${parent} > ${type}${field} > ${combined} > ${innerPlace}${textNode}`;
      }),
    ];
  });
  return [`${parent} > ${textNode}${field}`, ...nested];
}

const attributes = String.raw`JSXAttribute[name.name=/^(alt|title|placeholder|label|description|heading|message|hint|error|legend|caption|text|aria-label|aria-description|aria-placeholder|aria-roledescription|aria-valuetext)$/]`;

/** A property with one of these names, quoted or not. */
const property = (names) =>
  `:matches(Property[key.name=/^(${names})$/], Property[key.value=/^(${names})$/])`;

// Where page metadata is defined: the exported object, or what the function returns.
const metadata = `:matches(${[
  "ExportNamedDeclaration VariableDeclarator[id.name='metadata']",
  "ExportNamedDeclaration FunctionDeclaration[id.name='generateMetadata'] ReturnStatement",
  "ExportNamedDeclaration VariableDeclarator[id.name='generateMetadata'] ReturnStatement",
  "ExportNamedDeclaration VariableDeclarator[id.name='generateMetadata'] > ArrowFunctionExpression > .body",
].join(", ")})`;

const metadataText = `${metadata} ${property("title|description")}`;

const hardcodedText = [
  String.raw`JSXText[value=/\p{L}/u]`,
  ...textBelow(":matches(JSXElement, JSXFragment) > JSXExpressionContainer"),
  `${attributes} > ${textNode}`,
  ...textBelow(`${attributes} > JSXExpressionContainer`),
  ...textBelow(metadataText, ".value"),
  // `title: { default, template, absolute }`
  ...textBelow(
    `${metadata} ${property("title")} > ObjectExpression > ${property("default|template|absolute")}`,
    ".value",
  ),
];

const formatterImports = [
  ["next-intl", ["useFormatter", "createFormatter"]],
  ["next-intl/server", ["getFormatter"]],
].map(([name, importNames]) => ({
  name,
  importNames,
  message: "Format with @/lib/format, so that there is only one way.",
}));

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  {
    files: ["src/**/*.{js,jsx,ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          // One selector list, so that each string is reported once.
          selector: hardcodedText.join(", "),
          message: "Hard-coded UI text. Add it to src/messages/ and use next-intl.",
        },
        {
          // Development allows inline styles, so this would only break in production.
          selector: "JSXAttribute[name.name='style']",
          message:
            "The content security policy blocks style attributes that the server renders. " +
            "Use Tailwind classes, or for computed values set them in an effect with " +
            "element.style.setProperty().",
        },
      ],
    },
  },
  {
    rules: {
      "no-restricted-imports": ["error", { paths: formatterImports }],
    },
  },
  {
    files: ["tests/e2e/**/*.{spec,setup}.ts"],
    // Starts a server without a browser, so there is nothing to watch.
    ignores: ["tests/e2e/startup.spec.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...formatterImports,
            {
              name: "@playwright/test",
              message: "Use ./support/test, which fails on policy violations.",
            },
          ],
        },
      ],
    },
  },
  // `.claude/` can hold worktrees with their own copy of the project.
  globalIgnores([".claude/**", "playwright-report/**", "test-results/**"]),
]);
