import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

// Every child the command line starts takes childOptions() (secrets.ts) in the call itself: its
// environment without the secrets and, where children may run under a configured uid, that uid.
// A new spawn site without it fails here, and so does any way of reaching node:child_process
// that this check cannot follow (another import form, the function passed on rather than called).
// A site that must not take it is named below, "<file>:<line>", with its reason.
const ALLOWED: Record<string, string> = {};

const here = dirname(fileURLToPath(import.meta.url));
const NAMED = /import\s*\{([^}]*)\}\s*from\s*"node:child_process";?/g;
const CALLS = new Set([
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "fork",
]);

/** The source without its comments, each line kept in place so line numbers hold. */
const withoutComments = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "))
    .replace(/^(\s*)\/\/.*$/gm, "$1");

/** The text of the call's arguments, from its "(" to the ")" that closes it. */
function argumentsAt(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
}

export function spawnsWithout(file: string, text: string): string[] {
  const source = withoutComments(text);
  const lineOf = (at: number) => source.slice(0, at).split("\n").length;
  const found: string[] = [];
  const imports = [...source.matchAll(NAMED)];
  // Any other mention of the module (namespace, default, require, a dynamic import, the bare name).
  const rest = imports.reduce((s, m) => s.replace(m[0], " ".repeat(m[0].length)), source);
  for (const m of rest.matchAll(/child_process/g))
    found.push(`${file}:${lineOf(m.index ?? 0)} child_process reached another way`);
  const names = imports.flatMap((m) =>
    (m[1] ?? "")
      .split(",")
      .map((part) => part.trim().split(/\s+as\s+/))
      .filter(([name]) => name && CALLS.has(name))
      .map(([name, local]) => local ?? name),
  );
  for (const name of new Set(names))
    for (const m of rest.matchAll(
      new RegExp(`(?<![\\w.$])${name}\\b(\\s*(?:\\?\\.)?\\s*\\()?`, "g"),
    )) {
      const at = m.index ?? 0;
      const where = `${file}:${lineOf(at)}`;
      if (ALLOWED[where]) continue;
      if (!m[1]) {
        found.push(`${where} ${name} used without a call`);
        continue;
      }
      const call = argumentsAt(rest, at + m[0].length - 1);
      const own = call.indexOf("childOptions(");
      if (own < 0) {
        found.push(`${where} ${name} without childOptions()`);
        continue;
      }
      // An env, uid or gid after the spread would undo it (childOptions strips what it is given).
      const after = call.slice(own + argumentsAt(call, own + "childOptions".length).length);
      if (/\b(?:env|uid|gid)\s*:/.test(after))
        found.push(`${where} ${name} overrides childOptions()`);
    }
  return found;
}

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.[cm]?ts$/.test(e.name) && !/\.test\.[cm]?ts$/.test(e.name) ? [path] : [];
  });

it("every child the command line starts takes childOptions()", () => {
  const missing = sources(here).flatMap((path) =>
    spawnsWithout(relative(here, path), readFileSync(path, "utf8")),
  );
  expect(missing).toEqual([]);
});

it("finds what slips past: no childOptions, an override after it, an alias, another import form", () => {
  const source = [
    'import { exec, spawnSync as run } from "node:child_process";',
    "/x/.exec(s);",
    'run("git", ["log"], { cwd });',
    'run("git", [], { ...childOptions(), cwd });',
    'run("git", [], { ...childOptions(), env: process.env });',
    "const later = run;",
    '// run("git") in a comment',
    'exec?.("ls", { ...childOptions() });',
    'const cp = require("node:child_process");',
  ].join("\n");
  expect(spawnsWithout("x.ts", source)).toEqual([
    "x.ts:9 child_process reached another way",
    "x.ts:3 run without childOptions()",
    "x.ts:5 run overrides childOptions()",
    "x.ts:6 run used without a call",
  ]);
});
