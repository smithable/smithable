import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";
import { expect, it } from "vitest";

// Every child the command line starts takes childOptions() (secrets.ts) in the call itself: its
// environment without the secrets and, where children may run under a configured uid, that uid.
// A new spawn site without it fails here, and so does any way of reaching node:child_process
// that this check cannot follow (another import form, the function passed on rather than called).
// The exception below applies only to the trailing shell spread in io.ts's execQuiet.
// What it does not see: .tsx and .js files, other packages the
// command line calls into, a spawn inside a template literal's ${}, and child processes started
// by other means than node:child_process (execa, cross-spawn, node-pty and the like).
const exceptionFile = "io.ts";
const exceptionScope = "execQuiet";
// spawned() types shell as { shell?: boolean }. Match its binding and the complete call so
// the exception cannot cover a different spread, option, argument, or child.
const allowedPrefix = `
  const [run, given, shell] = spawned(command, args);
  const result = spawnSync(run, given, { ...childOptions(), cwd, encoding: "utf8", ...shell });
`;

function tokenSignature(text: string): string {
  const { tokens } = parse(text, {
    sourceType: "module",
    plugins: ["typescript"],
    tokens: true,
  });
  const code = (tokens ?? []).filter(
    ({ type }) => typeof type !== "string" && ![";", "eof"].includes(type.label),
  );
  return JSON.stringify(
    code
      .filter(
        ({ type }, i) => type.label !== "," || ![")", "]", "}"].includes(code[i + 1]?.type.label),
      )
      .map(({ type, value }) => [type.label, value]),
  );
}

const allowedSignature = tokenSignature(allowedPrefix);

function inspectException(file: string, text: string) {
  if (file !== exceptionFile) return;
  const { program } = parse(text, { sourceType: "module", plugins: ["typescript"] });
  for (const statement of program.body) {
    const fn = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (fn?.type !== "FunctionDeclaration" || fn.id?.name !== exceptionScope) continue;
    const [binding, statementWithCall] = fn.body.body;
    const call =
      statementWithCall?.type === "VariableDeclaration"
        ? statementWithCall.declarations[0]?.init
        : undefined;
    const matches =
      call?.type === "CallExpression" &&
      tokenSignature(text.slice(binding?.start ?? 0, statementWithCall?.end ?? 0)) ===
        allowedSignature;
    return {
      start: fn.body.start ?? 0,
      end: fn.body.end ?? 0,
      call: matches ? call.start : undefined,
    };
  }
}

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

/**
 * The code alone: comments, and the inside of strings, templates and regular expressions, become
 * spaces (each line kept in place, so line numbers hold), so that a "(" or a "/*" in a string
 * misleads nothing. A string that names the module, or is the key env, uid or gid, is kept.
 */
/** Whether the "/" at i follows a keyword after which a value starts ("return /x/"). */
const afterKeyword = (source: string, i: number) =>
  /(?<![\w$.])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await)\s*$/.test(
    source.slice(Math.max(0, i - 20), i),
  );

export function codeOf(source: string): string {
  const out = source.split("");
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  let last = "";
  let postfix = false;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? source.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== c) j += source[j] === "\\" ? 2 : 1;
      const inside = source.slice(i + 1, j);
      if (/^(?:env|uid|gid|(?:node:)?child_process)$/.test(inside)) {
        // kept: a quoted key the override check must see, or the module's name alone
      } else {
        // Blanked, all but the module's name, so a "(" in the string misleads nothing.
        blank(i + 1, j);
        for (const m of inside.matchAll(/child_process/g))
          for (let k = 0; k < m[0].length; k++) out[i + 1 + (m.index ?? 0) + k] = m[0][k] ?? " ";
      }
      i = j + 1;
      last = c;
    } else if (
      c === "/" &&
      (((last === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(last)) && !postfix) ||
        afterKeyword(source, i))
    ) {
      // A regular expression's literal: up to its closing "/", past escapes and character classes.
      let j = i + 1;
      let inClass = false;
      while (j < source.length && source[j] !== "\n") {
        if (source[j] === "\\") j++;
        else if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
        else if (source[j] === "/" && !inClass) break;
        j++;
      }
      blank(i + 1, j);
      i = j + 1;
      last = "/";
    } else {
      if (!/\s/.test(c ?? "")) {
        // "n++ /" and "n-- /" divide: after a postfix step a "/" is not a regular expression.
        postfix =
          (c === "+" || c === "-") && source[i - 1] === c && /[\w$)\]]/.test(source[i - 2] ?? "");
        last = /[\w$]/.test(c ?? "") ? "a" : (c ?? "");
      }
      i++;
    }
  }
  return out.join("");
}

/** The text of the call's arguments, from its "(" to the ")" that closes it. */
function argumentsAt(source: string, open: number): string {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "(") depth++;
    else if (source[i] === ")" && --depth === 0) return source.slice(open, i + 1);
  }
  return source.slice(open);
}

/** Whether the place in the call's arguments sits directly in an object that is an argument. */
function inOptions(call: string, at: number): boolean {
  const open: string[] = [];
  for (const c of call.slice(0, at))
    if ("({[".includes(c)) open.push(c);
    else if (")}]".includes(c)) open.pop();
  return open.join("") === "({";
}

export function spawnsWithout(file: string, text: string): string[] {
  const source = codeOf(text);
  const lineOf = (at: number) => source.slice(0, at).split("\n").length;
  const found: string[] = [];
  const exception = inspectException(file, text);
  let exceptionCalls = 0;
  let exceptionUsed = false;
  const imports = [...source.matchAll(NAMED)];
  // Any other mention of the module (namespace, default, require, a dynamic import, the bare name).
  const rest = imports.reduce((s, m) => s.replace(m[0], " ".repeat(m[0].length)), source);
  for (const m of rest.matchAll(/child_process/g))
    found.push(`${file}:${lineOf(m.index ?? 0)} child_process reached another way`);
  const names = imports.flatMap((m) =>
    (m[1] ?? "")
      .split(",")
      .map((part) => part.trim().split(/\s+as\s+/))
      .filter(([name]) => name && (CALLS.has(name) || !/^[\w$]+$/.test(name) || name === "default"))
      .map(([name, local]) => local ?? name),
  );
  for (const m of imports)
    if (/\bdefault\b|["']/.test(m[1] ?? ""))
      found.push(`${file}:${lineOf(m.index ?? 0)} child_process reached another way`);
  for (const name of new Set(names)) {
    if (!name) continue;
    const plain = name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    for (const m of rest.matchAll(
      new RegExp(`(?<![\\w.$])${plain}(?![\\w$])(\\s*(?:\\?\\.)?\\s*\\()?`, "g"),
    )) {
      const at = m.index ?? 0;
      const where = `${file}:${lineOf(at)}`;
      if (!m[1]) {
        found.push(`${where} ${name} used without a call`);
        continue;
      }
      if (exception && at > exception.start && at < exception.end) exceptionCalls++;
      const call = argumentsAt(rest, at + m[0].length - 1);
      // Spread into the options themselves, not one of its values or another function's.
      const own = /\.\.\.\s*childOptions\(/.exec(call);
      if (!own || !inOptions(call, own.index)) {
        found.push(`${where} ${name} without childOptions()`);
        continue;
      }
      // Anything after the spread that could undo it: an env, uid or gid key (shorthand or quoted)
      // or another spread. childOptions strips what it is given.
      const start = own.index + own[0].length - 1;
      const after = call.slice(start + argumentsAt(call, start).length);
      if (/\b(?:env|uid|gid)\b|\.\.\./.test(after)) {
        if (at === exception?.call) exceptionUsed = true;
        else found.push(`${where} ${name} overrides childOptions()`);
      }
    }
  }
  if (file === exceptionFile) {
    const where = `${file}:${lineOf(exception?.start ?? 0)} ${exceptionScope}`;
    if (!exceptionUsed) found.push(`${where} unused childOptions() exception`);
    if (exceptionCalls > 1)
      found.push(`${where} has ${exceptionCalls} child process calls; expected only one`);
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
  const files = sources(here);
  expect(files.map((path) => relative(here, path))).toContain(exceptionFile);
  const missing = files.flatMap((path) =>
    spawnsWithout(relative(here, path), readFileSync(path, "utf8")),
  );
  expect(missing).toEqual([]);
});

it("keeps the approved shell spread across comment and formatting shifts", () => {
  const source = `
    import { spawnSync } from "node:child_process";
    // Comment added above the approved call.
    export function execQuiet(command: string, args: string[], cwd: string) {
      const [run, given, shell] = spawned(command, args)
      const result = spawnSync(
        run, given,
        { ...childOptions(), cwd, encoding: 'utf8', ...shell, },
      );
      return result.status;
    }
  `;
  expect(spawnsWithout("io.ts", source)).toEqual([]);
});

it("rejects changed options, extra and duplicate calls, and unused exceptions", () => {
  const source = `import { spawnSync } from "node:child_process";
    function execQuiet(command, args, cwd) { ${allowedPrefix} }`;
  for (const key of ["env", "uid", "gid"]) {
    const changed = source.replace("...shell", `...shell, ${key}: override`);
    expect(spawnsWithout("io.ts", changed)).toContain("io.ts:4 spawnSync overrides childOptions()");
  }
  expect(spawnsWithout("io.ts", source.replace('"utf8"', '"buffer"'))).toContain(
    "io.ts:4 spawnSync overrides childOptions()",
  );
  for (const extra of [
    "spawnSync(run, given, { ...childOptions() });",
    'spawnSync(run, given, { ...childOptions(), cwd, encoding: "utf8", ...shell });',
  ]) {
    const duplicate = source.replace(`${allowedPrefix} }`, `${allowedPrefix} ${extra} }`);
    expect(spawnsWithout("io.ts", duplicate)).toContain(
      "io.ts:2 execQuiet has 2 child process calls; expected only one",
    );
  }
  expect(spawnsWithout("io.ts", source.replace(allowedPrefix, ""))).toContain(
    "io.ts:2 execQuiet unused childOptions() exception",
  );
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
    'run("git", [], { ...childOptions(), env });',
    'run("git", [], { ...childOptions(), ...more });',
    'run("git", [], { ...childOptions(), "uid": 0 });',
    'import { default as cp2 } from "node:child_process";',
    'const glob = "src/**/*.ts";',
    'run("git", ["(", "src/**/"], { cwd });',
    'run("git", [], { env: childOptions().env });',
    'import { spawn as $go } from "node:child_process";',
    '$go("ls", { cwd });',
    'let n = 0; n++ / 2; run("ls", { cwd });',
    'run("ls", { cwd, nested: { ...childOptions() } });',
    'run("git", ["child_process (", "x"], { cwd });',
    'const f = (s) => { return /"/.test(s); }; run("ls", { cwd }); const q = "x";',
  ].join("\n");
  expect(spawnsWithout("x.ts", source)).toEqual([
    "x.ts:9 child_process reached another way",
    "x.ts:21 child_process reached another way",
    "x.ts:13 child_process reached another way",
    "x.ts:3 run without childOptions()",
    "x.ts:5 run overrides childOptions()",
    "x.ts:6 run used without a call",
    "x.ts:10 run overrides childOptions()",
    "x.ts:11 run overrides childOptions()",
    "x.ts:12 run overrides childOptions()",
    "x.ts:15 run without childOptions()",
    "x.ts:16 run without childOptions()",
    "x.ts:19 run without childOptions()",
    "x.ts:20 run without childOptions()",
    "x.ts:21 run without childOptions()",
    "x.ts:22 run without childOptions()",
    "x.ts:18 $go without childOptions()",
  ]);
});
