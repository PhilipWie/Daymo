// Which changes leave out the check of the Compose stack in CI. Runs the script
// in a small repository of its own.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const script = resolve("scripts/stack-affected.sh");
let repository: string;
let before: string;

// Without the settings of the user, and never in another repository.
const env = {
  PATH: process.env.PATH,
  NODE_ENV: process.env.NODE_ENV,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "test",
  GIT_AUTHOR_EMAIL: "test@example.invalid",
  GIT_COMMITTER_NAME: "test",
  GIT_COMMITTER_EMAIL: "test@example.invalid",
};
const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { cwd: repository, env, encoding: "utf8", stdio: "pipe" }).trim();

function write(path: string) {
  mkdirSync(dirname(join(repository, path)), { recursive: true });
  writeFileSync(join(repository, path), `${Math.random()}`);
}
function commit() {
  run("git", "add", "--all");
  run("git", "commit", "--quiet", "--message", "change");
}
const answer = (target = "develop", from = before) => run("bash", script, target, from);

beforeAll(() => {
  repository = mkdtempSync(join(tmpdir(), "daymo-stack-"));
  run("git", "init", "--quiet", "--initial-branch=develop");
  ["compose.yaml", "docker/Dockerfile", "docs/spec.md"].forEach(write);
  commit();
  before = run("git", "rev-parse", "HEAD");
});
beforeEach(() => void run("git", "reset", "--quiet", "--hard", before));
afterAll(() => rmSync(repository, { recursive: true, force: true }));

describe("the check of the Compose stack", () => {
  const harmless = [
    "src/features/today/view.tsx",
    "src/components/ui/button.tsx",
    "src/messages/de.json",
    "src/app/(app)/page.tsx",
    "src/app/globals.css",
    "tests/e2e/a.spec.ts",
    "docs/spec.md",
    "design/README.md",
    "CLAUDE.md",
    "eslint.config.mjs",
  ];

  it("is left out for the user interface, translations, tests and documentation", () => {
    harmless.forEach(write);
    commit();
    expect(answer()).toBe("affected=false");
  });

  it("is never left out for main", () => {
    write("docs/spec.md");
    commit();
    expect(answer("main")).toBe("affected=true");
    expect(answer("other")).toBe("affected=true");
  });

  it.each([
    "compose.yaml",
    "docker/docs/a.md",
    "scripts/backup.sh",
    "drizzle/0001.sql",
    "pnpm-lock.yaml",
    "next.config.ts",
    "src/app/api/health/route.ts",
    "src/server/db/client.ts",
    "src/lib/env.ts",
    "src/features/tasks/snapshot.ts",
    "src/app/login/actions.ts",
    "src/app/api/x/route.tsx",
    "src/featuresX/a.ts",
    "docs.sh",
    "README.md.sh",
    ".github/workflows/ci.yml",
    "docs/ä.md",
  ])("runs for %s", (path) => {
    write("docs/spec.md");
    write(path);
    commit();
    expect(answer()).toBe("affected=true");
  });

  it("runs for a file that was deleted or moved away", () => {
    rmSync(join(repository, "compose.yaml"));
    commit();
    expect(answer()).toBe("affected=true");

    run("git", "reset", "--quiet", "--hard", before);
    renameSync(join(repository, "docker/Dockerfile"), join(repository, "docs/Dockerfile"));
    commit();
    expect(answer()).toBe("affected=true");
  });

  it("looks at every commit of a push", () => {
    write("compose.yaml");
    commit();
    write("docs/spec.md");
    commit();
    expect(answer()).toBe("affected=true");
  });

  it("runs if the change cannot be found out", () => {
    expect(answer()).toBe("affected=true");
    write("docs/spec.md");
    commit();
    expect(answer("develop", "")).toBe("affected=true");
    expect(answer("develop", "0".repeat(40))).toBe("affected=true");
    expect(answer("")).toBe("affected=true");
  });
});
