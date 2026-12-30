import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

// UI text belongs in `src/messages/`. `react/jsx-no-literals` misses attributes
// and conditional expressions, so this uses the core rule with own selectors.
// Text that only contains digits, punctuation or symbols is allowed.
const textNode = String.raw`:matches(Literal[value=/\p{L}/u], TemplateLiteral:has(> TemplateElement[value.raw=/\p{L}/u]))`;

// The places of an expression whose value can end up on screen.
const branches = [
  "ConditionalExpression > .consequent",
  "ConditionalExpression > .alternate",
  "LogicalExpression > .right",
  "LogicalExpression[operator!='&&'] > .left",
  "BinaryExpression[operator='+'] > *",
];

/** Selects text that is `parent`'s child or up to two expressions below it. */
function textBelow(parent) {
  const nested = branches.flatMap((outer) => {
    const [type, place] = outer.split(" > ");
    return [
      `${parent} > ${outer}${textNode}`,
      ...branches.map((inner) => {
        const [innerType, innerPlace] = inner.split(" > ");
        const combined = place === "*" ? innerType : `${innerType}${place}`;
        return `${parent} > ${type} > ${combined} > ${innerPlace}${textNode}`;
      }),
    ];
  });
  return [`${parent} > ${textNode}`, ...nested];
}

const attributes = String.raw`JSXAttribute[name.name=/^(alt|title|placeholder|label|aria-label|aria-description|aria-placeholder|aria-roledescription|aria-valuetext)$/]`;

const hardcodedText = [
  String.raw`JSXText[value=/\p{L}/u]`,
  ...textBelow(":matches(JSXElement, JSXFragment) > JSXExpressionContainer"),
  `${attributes} > ${textNode}`,
  ...textBelow(`${attributes} > JSXExpressionContainer`),
];

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  {
    files: ["src/**/*.{jsx,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          // One selector list, so that each string is reported once.
          selector: hardcodedText.join(", "),
          message: "Hard-coded UI text. Add it to src/messages/ and use next-intl.",
        },
      ],
    },
  },
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ["next-intl", ["useFormatter", "createFormatter"]],
            ["next-intl/server", ["getFormatter"]],
          ].map(([name, importNames]) => ({
            name,
            importNames,
            message: "Format with @/lib/format, so that there is only one way.",
          })),
        },
      ],
    },
  },
  // `.claude/` can hold worktrees with their own copy of the project.
  globalIgnores([".claude/**", "playwright-report/**", "test-results/**"]),
]);
