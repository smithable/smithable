import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// Every child the command line starts takes childOptions() (secrets.ts): its environment without
// the secrets and, where children may run under a configured uid, that uid. A new spawn site
// without it fails here. A site that must not take it is named below with its reason.
const ALLOWED: Record<string, string> = {};

const here = dirname(fileURLToPath(import.meta.url));
const CHILD = /import\s*\{([^}]*)\}\s*from\s*"node:child_process"/g;
const CALLS = new Set([
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "fork",
]);

/** The text of the call's arguments, from its "(" to the ")" that closes it. */
function argumentsAt(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
}

export function spawnsWithout(file: string, source: string): string[] {
  const names = [...source.matchAll(CHILD)].flatMap((m) =>
    (m[1] ?? "")
      .split(",")
      .map((part) => part.trim().split(/\s+as\s+/))
      .filter(([name]) => name && CALLS.has(name))
      .map(([name, local]) => local ?? name),
  );
  const found: string[] = [];
  for (const name of new Set(names))
    for (const m of source.matchAll(new RegExp(`(?<![\\w.])${name}\\(`, "g"))) {
      const line = source.slice(0, m.index).split("\n").length;
      const call = argumentsAt(source, (m.index ?? 0) + name.length);
      if (!call.includes("childOptions(") && !ALLOWED[`${file}:${name}:${line}`])
        found.push(`${file}:${line} ${name}`);
    }
  return found;
}

it("every child the command line starts takes childOptions()", () => {
  const files = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const missing = files.flatMap((f) => spawnsWithout(f, readFileSync(join(here, f), "utf8")));
  expect(missing).toEqual([]);
});

it("finds a spawn without childOptions, and not a RegExp's exec", () => {
  const source = `import { spawnSync as run } from "node:child_process";\n/x/.exec(s);\nrun("git", ["log"], { cwd });\nrun("git", [], { ...childOptions(), cwd });\n`;
  expect(spawnsWithout("x.ts", source)).toEqual(["x.ts:3 run"]);
});
