import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  // `.claude/` can hold worktrees with their own copy of the project.
  globalIgnores([".claude/**", "playwright-report/**", "test-results/**"]),
]);
