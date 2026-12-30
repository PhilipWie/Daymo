// Fails if the last build contains pages that only exist for the browser tests.
import { readFileSync } from "node:fs";

const manifest = readFileSync(".next/app-path-routes-manifest.json", "utf8");
const routes = Object.values(JSON.parse(manifest) as Record<string, string>);
const fixtures = routes.filter((route) => route.startsWith("/fixtures"));

if (!routes.includes("/")) throw new Error("The build has no routes. Run `pnpm build` first.");
if (fixtures.length > 0) {
  console.error(`The build contains test pages: ${fixtures.join(", ")}`);
  process.exit(1);
}
console.log(`No test pages among ${routes.length} routes.`);
