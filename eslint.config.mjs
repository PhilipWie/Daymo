import { readdirSync } from "node:fs";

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

const textRule = {
  // One selector list, so that each string is reported once.
  selector: hardcodedText.join(", "),
  message: "Hard-coded UI text. Add it to src/messages/ and use next-intl.",
};

const styleRule = {
  // Development allows inline styles, so this would only break in production.
  selector: "JSXAttribute[name.name='style']",
  message:
    "The content security policy blocks style attributes that the server renders. " +
    "Use Tailwind classes, or for computed values set them in an effect with " +
    "element.style.setProperty().",
};

// A native list is drawn by the system and does not fit the design.
const selectRule = {
  selector: "JSXOpeningElement[name.name='select']",
  message: "Use Select of @/components/ui/select instead of a native list.",
};

// Writes to these tables must be recorded in the audit log, so only
// `services/change.ts` may make them. An integration test checks the result.
// What this does not see: a table that is kept in another variable first
// (`const t = tasks`, `const { tasks: t } = schema`), a call like
// `db["update"](tasks)`, and SQL that is put together from parts. An integration
// test checks the services, see `tests/integration/audit.test.ts`.
const auditedNames = ["projects", "tasks", "tags", "taskTags", "events", "eventExceptions", "eventCompletions", "timeBlocks", "focusSessions", "auditLog"];
const audited = `/^(${auditedNames.join("|")})$/`;
const writeCall = "CallExpression[callee.property.name=/^(insert|update|delete)$/]";
// With or without a schema, such as `public.tasks` or `"public"."tasks"`.
const writeSql = String.raw`/\b(insert\s+into|update|delete\s+from|truncate(\s+table)?)\s+(only\s+)?("?\w+"?\.)?"?(projects|tasks|tags|task_tags|events|event_exceptions|event_completions|time_blocks|focus_sessions|audit_log)\b/i`;
// Renamed, the selectors above would not know the table.
const renamedImports = auditedNames.map(
  (name) =>
    `ImportDeclaration[source.value=/db.schema/] > ImportSpecifier[imported.name='${name}']:not([local.name='${name}'])`,
);
const unauditedWrite = {
  selector: [
    `${writeCall} > Identifier.arguments[name=${audited}]`,
    `${writeCall} > MemberExpression.arguments[property.name=${audited}]`,
    // A table that a description of a kind hands out.
    `${writeCall} > MemberExpression.arguments[property.name='table']`,
    `Literal[value=${writeSql}]`,
    `TemplateElement[value.raw=${writeSql}]`,
    // sql`update ${table}`
    String.raw`TaggedTemplateExpression[tag.name='sql'] TemplateElement[value.raw=/\b(insert\s+into|(?<!for )update|delete\s+from|truncate(\s+table)?)\s+(only\s+)?("?\w+"?\.)?\s*$/i]`,
    ...renamedImports,
  ].join(", "),
  message: "Write through services/change.ts, so that the change is in the audit log.",
};

const formatterImports = [
  ["next-intl", ["useFormatter", "createFormatter"]],
  ["next-intl/server", ["getFormatter"]],
].map(([name, importNames]) => ({
  name,
  importNames,
  message: "Format with @/lib/format, so that there is only one way.",
}));

// The direction of imports: components, lib and server know no feature, and a
// feature uses of another one only what that one offers. `src/app` may import
// everything. Only `import` and `export ... from` are seen, with types, but
// dynamic `import()`, also in a type, and `vi.mock` are not.

const featureNames = readdirSync(new URL("./src/features", import.meta.url), {
  withFileTypes: true,
})
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

/** Features of one area import each other freely. */
const featureAreas = [["tasks", "quick-add", "search"]];

/** The files that a feature offers to other areas. The others offer none. */
const offered = {
  calendar: ["types"],
  focus: ["task-focus"],
  tasks: ["tasks-provider", "types", "paths", "draft", "tag-field", "new-subtasks", "more-summary"],
  "quick-add": ["shortcut", "header-quick-add"],
  search: ["api"],
};

/**
 * Today shows the other areas in one place, and only it may also use these, so
 * that their rows, positions and state are not written a second time.
 */
const composed = {
  assistant: [
    "calendar/calendar-provider",
    "focus/focus-provider",
    "tasks/(check-button|state)",
  ],
  today: [
    "assistant/(assistant-provider|chat)",
    "quick-add/header-quick-add",
    "calendar/(agenda|calendar-provider|entry-actions|entry-check|opening|time-grid|use-calendar|use-drag|use-follow-today|zoom-controls)",
    "focus/(focus-provider|state|use-remaining)",
    "quick-add/inline-quick-add",
    "search/types",
    "tasks/(compact-row|dates|state|use-task-rows)",
  ],
};

const restrictImports = (patterns = []) => ({
  "no-restricted-imports": ["error", { paths: formatterImports, patterns }],
});

const sharedImports = {
  files: ["src/{components,lib,server}/**/*.{js,jsx,ts,tsx}"],
  ignores: ["src/**/*.test.{ts,tsx}"],
  rules: restrictImports([
    {
      regex: String.raw`^(@/|(\.\./)+)features(/|$)`,
      message:
        "Shared code knows no feature, so move what it needs to src/components or " +
        "src/lib, or let the feature hand it in.",
    },
  ]),
};

const featureImports = featureNames.map((feature) => {
  const area = featureAreas.find((names) => names.includes(feature)) ?? [feature];
  const others = featureNames.filter((name) => !area.includes(name));
  const open = [
    ...others.flatMap((name) => (offered[name] ?? []).map((file) => `${name}/${file}`)),
    ...(composed[feature] ?? []),
  ];
  const allowed = open.length ? String.raw`(?!(${open.join("|")})(\.tsx?)?$)` : "";
  return {
    files: [`src/features/${feature}/**/*.{js,jsx,ts,tsx}`],
    rules: restrictImports(
      others.length
        ? [
            {
              regex: String.raw`^(@/features/|(\.\./)+(features/)?)${allowed}(${others.join("|")})(/|$)`,
              message:
                "Import only what another feature offers (see `offered` in eslint.config.mjs), " +
                "or move the shared part to src/components or src/lib.",
            },
          ]
        : [],
    ),
  };
});

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  {
    files: ["src/**/*.{js,jsx,ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", textRule, styleRule, selectRule, unauditedWrite],
    },
  },
  {
    // Tests can hold such writes as examples.
    // The conversion of old data runs once, in the migration program, and writes
    // no history.
    files: [
      "src/server/services/change.ts",
      "src/server/db/convert.ts",
      "src/**/*.test.{ts,tsx}",
    ],
    rules: { "no-restricted-syntax": ["error", textRule, styleRule, selectRule] },
  },
  {
    // Pages and features also run on the server, whose log must not hold what
    // tasks and events say. CI relies on this, see `scripts/stack-affected.sh`.
    files: ["src/{features,components}/**/*.{ts,tsx}", "src/app/**/*.tsx"],
    rules: { "no-console": "error" },
  },
  // A later `no-restricted-imports` replaces an earlier one, so each repeats the
  // formatter paths.
  { rules: restrictImports() },
  sharedImports,
  ...featureImports,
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
  // `.claude/` can hold worktrees with their own copy of the project, and `design/`
  // is a reference.
  globalIgnores([".claude/**", "design/**", "playwright-report/**", "test-results/**"]),
]);
