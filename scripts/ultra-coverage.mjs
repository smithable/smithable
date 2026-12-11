// What examples/ultra does not use yet (T2716): the spec keys and the listed values (kinds,
// presets, tones and the like) of the sections' schemas that no file of the example mentions.
// A report that never fails: `node scripts/ultra-coverage.mjs` prints one line (pnpm lint runs
// it), `--list` prints every gap, `--json` the same as data. A change that adds a spec key or kind
// adds its use to ultra (docs/development.md).

import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const repo = new URL("..", import.meta.url).pathname;
const { parse } = createRequire(join(repo, "packages/core/package.json"))("yaml");
const FILES = [
  "smithable",
  "smithable.auth",
  "smithable.ux",
  "smithable.content",
  "smithable.context",
];
const ultra = join(repo, "examples/ultra");
if (!existsSync(ultra)) {
  console.log("ultra coverage: examples/ultra is not on main yet");
  process.exit(0);
}

/** The object schemas a node may be, looking through oneOf, anyOf, allOf and not. */
function alternatives(node, seen = new Set()) {
  if (!node || typeof node !== "object" || seen.has(node)) return [];
  seen.add(node);
  return [
    node,
    ...["oneOf", "anyOf", "allOf"].flatMap((k) =>
      (node[k] ?? []).flatMap((n) => alternatives(n, seen)),
    ),
  ];
}

/** Everything the schema allows: "path" for a key, "path=value" for a listed value. */
function allowed(node, path, out, seen = new Set()) {
  for (const n of alternatives(node, new Set())) {
    if (seen.has(n)) continue;
    seen.add(n);
    for (const [key, child] of Object.entries(n.properties ?? {})) {
      out.add(`${path}.${key}`);
      allowed(child, `${path}.${key}`, out, new Set());
    }
    if (n.additionalProperties && typeof n.additionalProperties === "object")
      allowed(n.additionalProperties, `${path}.*`, out, new Set());
    if (n.items && typeof n.items === "object") allowed(n.items, `${path}[]`, out, new Set());
    for (const value of n.enum ?? []) if (typeof value === "string") out.add(`${path}=${value}`);
    if (typeof n.const === "string") out.add(`${path}=${n.const}`);
  }
}

/** What the data uses, walked beside the schema so a user's own name (a model, a page) is "*". */
function used(node, value, path, out) {
  const alts = alternatives(node);
  if (Array.isArray(value)) {
    for (const item of value)
      for (const n of alts) if (n.items) used(n.items, item, `${path}[]`, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      let matched = false;
      for (const n of alts) {
        if (n.properties?.[key]) {
          matched = true;
          out.add(`${path}.${key}`);
          used(n.properties[key], child, `${path}.${key}`, out);
        }
      }
      if (!matched)
        for (const n of alts)
          if (n.additionalProperties && typeof n.additionalProperties === "object") {
            out.add(`${path}.*`);
            used(n.additionalProperties, child, `${path}.*`, out);
          }
    }
    return;
  }
  if (typeof value === "string")
    for (const n of alts)
      if (n.enum?.includes(value) || n.const === value) out.add(`${path}=${value}`);
}

const report = {};
for (const name of FILES) {
  try {
    const schema = JSON.parse(
      readFileSync(join(repo, "packages/core/schema", `${name}.schema.json`), "utf8"),
    );
    const all = new Set();
    const seen = new Set();
    allowed(schema, "", all, seen);
    const mine = new Set();
    let text;
    try {
      text = readFileSync(join(ultra, `${name}.yml`), "utf8");
    } catch {
      text = "";
    }
    used(schema, parse(text) ?? {}, "", mine);
    report[name] = { total: all.size, unused: [...all].filter((k) => !mine.has(k)).sort() };
  } catch (error) {
    // A report that never fails: a file or schema that cannot be read is said so and counted as nothing.
    console.log(`ultra coverage: ${name} unavailable (${error.message.split("\n")[0]})`);
    report[name] = { total: 0, unused: [] };
  }
}

const total = Object.values(report).reduce((n, r) => n + r.total, 0);
const unused = Object.values(report).reduce((n, r) => n + r.unused.length, 0);
if (process.argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
else if (process.argv.includes("--list"))
  for (const [name, r] of Object.entries(report)) {
    console.log(
      `\n${name}: ${r.total - r.unused.length} of ${r.total} used, ${r.unused.length} not`,
    );
    for (const key of r.unused) console.log(`  ${key}`);
  }
else
  console.log(
    `ultra coverage: ${total - unused} of ${total} spec keys and listed values used (${unused} not; --list shows them).`,
  );
