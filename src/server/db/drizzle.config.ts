import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  // Relative to the project root, where `pnpm db:generate` runs.
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  casing: "snake_case",
});
