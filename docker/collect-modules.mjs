// Copies the named packages and their dependencies from the installed
// `node_modules` into one flat directory, with the versions from the lockfile.
// Usage: node docker/collect-modules.mjs <target> <package>...
import { cpSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

const [target, ...roots] = process.argv.slice(2);
const versions = new Map();

/** The directory of `name` as Node.js would resolve it from `from`, or undefined. */
function find(name, from) {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    if (dir === dirname(dir)) return undefined;
  }
}

function collect(name, from, optional = false) {
  const dir = find(name, from);
  if (!dir) {
    if (optional) return;
    throw new Error(`${name} is not installed.`);
  }
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const seen = versions.get(name);
  if (seen === manifest.version) return;
  // A flat directory holds one version. Fail instead of picking one.
  if (seen) throw new Error(`Two versions of ${name}: ${seen} and ${manifest.version}.`);
  versions.set(name, manifest.version);

  cpSync(dir, join(target, name), {
    recursive: true,
    dereference: true,
    filter: (source) => !source.slice(dir.length).split(sep).includes("node_modules"),
  });
  for (const dependency of Object.keys(manifest.dependencies ?? {})) collect(dependency, dir);
  for (const dependency of Object.keys(manifest.optionalDependencies ?? {})) {
    collect(dependency, dir, true);
  }
}

for (const root of roots) collect(root, resolve("."));
console.log([...versions].map(([name, version]) => `${name}@${version}`).join(" "));
