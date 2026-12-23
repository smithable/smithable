// Proof that splitting a source file into a folder of parts only moved code (the data.ts split
// plan, step 0b). It compares two built checkouts, the one before the split and the one after:
//
//   git worktree add ../before <commit> && git worktree add ../after <commit>
//   (in each: pnpm install --frozen-lockfile && pnpm build)
//   node scripts/split-compare.mjs ../before ../after packages/adapter-tanstack/src/data.ts
//
// The parts are the folder named after the file (src/data.ts, src/data/). Three comparisons:
//   lines       every line of the file and its parts before is there after, as many times. Imports,
//               re-exports, a declaration's own `export` and blank lines outside templates aside.
//               A new line fails, unless it is a comment (those are listed). Order is not compared.
//   exports     every module of the package, imported: the same names, values and function texts.
//               A part may gain names.
//   load order  every module of the package before, as the entry point: the modules in the
//               checkout are evaluated in the same order, the new parts aside.
// Exit 0 no difference, 1 a difference, 2 it could not compare (usage, or a checkout not built).
import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { availableParallelism } from "node:os";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { parse } from "@babel/parser";

const self = fileURLToPath(import.meta.url);

/** The files with this ending under a folder, tests and declarations aside, sorted. */
function files(root, folder, ending) {
  if (!existsSync(join(root, folder))) return [];
  return readdirSync(join(root, folder), { recursive: true })
    .map((name) => `${folder}/${name}`)
    .filter((name) => name.endsWith(ending) && !/\.(test\.\w+|d\.ts)$/.test(name))
    .sort();
}

/** The compared lines of one source file: each line's text, and whether it is only a comment. */
function lines(path) {
  const source = readFileSync(path, "utf8");
  const ast = parse(source, { sourceType: "module", plugins: ["typescript"] });
  const cut = [];
  for (const node of ast.program.body) {
    if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration")
      cut.push([node.start, node.end]);
    else if (node.type === "ExportNamedDeclaration") {
      cut.push([node.start, node.declaration ? node.declaration.start : node.end]);
    }
  }
  const templates = [];
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node?.type !== "string") return;
    if (node.type === "TemplateLiteral") templates.push([node.start, node.end]);
    Object.values(node).forEach(visit);
  };
  visit(ast.program);
  const within = (ranges, at) => ranges.some(([start, end]) => at >= start && at < end);

  const found = [];
  let start = 0;
  for (const whole of source.split("\n")) {
    let text = "";
    let comment = true;
    for (let at = start; at < start + whole.length; at++) {
      if (within(cut, at)) continue;
      text += source[at];
      if (/\S/.test(source[at]) && !ast.comments.some((c) => at >= c.start && at < c.end))
        comment = false;
    }
    // A blank line is layout, but inside a template it is part of what is written.
    if (/\S/.test(text) || within(templates, start)) {
      found.push({ text, comment: comment && /\S/.test(text) });
    }
    start += whole.length + 1;
  }
  return found;
}

function compareLines(before, after, file) {
  const count = new Map();
  const all = (root) => [file, ...files(root, file.slice(0, -3), ".ts")];
  for (const [root, step] of [
    [before, -1],
    [after, 1],
  ]) {
    for (const name of all(root)) {
      for (const { text, comment } of lines(join(root, name))) {
        const entry = count.get(text) ?? { n: 0, comment: true, where: name };
        entry.n += step;
        if (step > 0) {
          entry.comment &&= comment;
          entry.where = name;
        }
        count.set(text, entry);
      }
    }
  }
  const differences = [];
  const notes = [];
  for (const [text, { n, comment, where }] of count) {
    if (n < 0) differences.push(`lost ${-n}x: ${text}`);
    if (n > 0) (comment ? notes : differences).push(`new ${n}x in ${where}: ${text}`);
  }
  return { differences, notes };
}

/** A value as comparable text: functions by their source, objects by their entries. */
function describe(value, seen = []) {
  if (typeof value === "function") return `function ${String(value)}`;
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value !== "object" || value === null) return `${typeof value} ${String(value)}`;
  if (seen.includes(value)) return `cycle ${seen.indexOf(value)}`;
  const inner = [...seen, value];
  const name = Object.getPrototypeOf(value)?.constructor?.name ?? "null";
  if (value instanceof RegExp || value instanceof Date) return `${name} ${String(value)}`;
  const entries =
    value instanceof Map || value instanceof Set
      ? [...value].map((item) => describe(item, inner))
      : Reflect.ownKeys(value).map((key) => {
          const { get, set, value: held } = Object.getOwnPropertyDescriptor(value, key);
          const text = get || set ? `${String(get)} ${String(set)}` : describe(held, inner);
          return `${String(key)}: ${text}`;
        });
  return `${name} {${entries.join(", ")}}`;
}

/** In a child process: every module's exports, as `{module: {name: text}}`. */
async function printExports(root, modules) {
  const found = {};
  for (const name of modules) {
    const module = await import(pathToFileURL(join(root, name)).href);
    found[name] = Object.fromEntries(
      Object.keys(module).map((key) => [key, describe(module[key]).replaceAll(root, "<root>")]),
    );
  }
  process.stdout.write(JSON.stringify(found));
}

/** In a child process: the checkout's modules in the order importing the entry evaluates them. */
async function printOrder(root, entry) {
  const prefix = `${pathToFileURL(root).href}/`;
  globalThis.splitCompareOrder = [];
  registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (!url.startsWith(prefix) || loaded.format !== "module") return loaded;
      const name = JSON.stringify(url.slice(prefix.length));
      const source = `${Buffer.from(loaded.source)}\n;globalThis.splitCompareOrder.push(${name});`;
      return { ...loaded, source };
    },
  });
  await import(pathToFileURL(join(root, entry)).href);
  process.stdout.write(JSON.stringify(globalThis.splitCompareOrder));
}

async function child(...args) {
  const { stdout } = await promisify(execFile)(process.execPath, [self, ...args], {
    maxBuffer: 256 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

async function compareExports(before, after, modules, added, parts) {
  const [old, now] = await Promise.all([
    child("--exports", before, ...modules),
    child("--exports", after, ...modules.filter((m) => existsSync(join(after, m))), ...added),
  ]);
  const differences = [];
  for (const name of modules) {
    if (!now[name]) {
      differences.push(`${name} is gone`);
      continue;
    }
    for (const key of new Set([...Object.keys(old[name]), ...Object.keys(now[name])])) {
      if (!(key in now[name])) differences.push(`${name} no longer exports ${key}`);
      else if (!(key in old[name])) {
        if (!name.startsWith(parts)) differences.push(`${name} now exports ${key}`);
      } else if (old[name][key] !== now[name][key]) differences.push(`${name}: ${key} differs`);
    }
  }
  for (const name of added) {
    if (!name.startsWith(parts)) differences.push(`${name} is new and not a part`);
  }
  return differences;
}

async function compareOrder(before, after, modules, parts) {
  const differences = [];
  const queue = modules.filter((name) => existsSync(join(after, name)));
  const work = async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const [old, all] = await Promise.all([
        child("--order", before, entry),
        child("--order", after, entry),
      ]);
      const now = all.filter((name) => !name.startsWith(parts) || existsSync(join(before, name)));
      const at = old.findIndex((name, i) => name !== now[i]);
      if (at === -1 && old.length === now.length) continue;
      const i = at === -1 ? old.length : at;
      differences.push(
        `importing ${entry}: module ${i + 1} was ${old[i] ?? "none"}, is ${now[i] ?? "none"}`,
      );
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, work));
  return differences.sort();
}

async function main(args) {
  const [before, after] = args.slice(0, 2).map((path) => existsSync(path) && realpathSync(path));
  const file = args[2] && relative(resolve(args[1]), resolve(args[1], args[2]));
  const [, pack, inner] = /^(packages\/[^/]+)\/src\/(.+)\.ts$/.exec(file ?? "") ?? [];
  if (args.length !== 3 || !before || !after || !pack) {
    throw new Error("usage: split-compare.mjs <before> <after> packages/<name>/src/<file>.ts");
  }
  for (const root of [before, after]) {
    for (const source of [file, ...files(root, file.slice(0, -3), ".ts")]) {
      const built = source.replace("/src/", "/dist/").replace(/ts$/, "js");
      if (!existsSync(join(root, source))) throw new Error(`${root} has no ${source}`);
      if (!existsSync(join(root, built))) throw new Error(`${root} is not built: no ${built}`);
    }
  }
  const modules = files(before, `${pack}/dist`, ".js");
  const added = files(after, `${pack}/dist`, ".js").filter((name) => !modules.includes(name));
  const parts = `${pack}/dist/${inner}/`;

  const text = compareLines(before, after, file);
  const results = [
    ["lines", text.differences],
    ["exports", await compareExports(before, after, modules, added, parts)],
    ["load order", await compareOrder(before, after, modules, parts)],
  ];
  console.log(`${file}: ${modules.length} modules before, ${added.length} new`);
  for (const note of text.notes) console.log(`  comment ${note}`);
  for (const [name, differences] of results) {
    console.log(`${name}: ${differences.length ? `${differences.length} differences` : "same"}`);
    for (const difference of differences) console.log(`  ${difference}`);
  }
  return results.some(([, differences]) => differences.length) ? 1 : 0;
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === "--exports") await printExports(rest[0], rest.slice(1));
else if (mode === "--order") await printOrder(rest[0], rest[1]);
else {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
