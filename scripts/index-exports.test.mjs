// The index of an engine package gives what something outside the package imports, and no more: a
// name nobody imports looks used to every tool that searches for unused code (T5713).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "@babel/parser";

const root = join(import.meta.dirname, "..");

const sources = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "packages", "apps", "scripts"],
  { cwd: root, encoding: "utf8" },
)
  .split("\n")
  .filter((file) => /\.[cm]?[jt]sx?$/.test(file) && existsSync(join(root, file)))
  .map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));

const tree = ({ file, text }) =>
  parse(text, {
    sourceType: "module",
    plugins: ["typescript", ...(/x$/.test(file) ? ["jsx"] : [])],
  });

function* nodes(node) {
  if (typeof node?.type === "string") yield node;
  for (const child of Object.values(node ?? {}))
    if (child && typeof child === "object") yield* nodes(child);
}

/**
 * The names a file takes from a package: by name where it imports them by name. A file that loads
 * it another way (a namespace, `import()`, the built index's path) counts with every identifier.
 */
function taken(source, names) {
  const all = [...nodes(tree(source))];
  const found = [];
  const read = new Set();
  let whole = false;
  for (const node of all) {
    const from = node.source ?? (node.type === "TSImportType" ? node.argument : undefined);
    if (!from || !names(from.value)) continue;
    if (node.type === "TSImportType") {
      let first = node.qualifier;
      while (first?.left) first = first.left;
      if (first) found.push(first.name);
      else whole = true;
    } else if (node.type === "ExportAllDeclaration") whole = true;
    else
      for (const s of node.specifiers ?? []) {
        if (s.type === "ImportSpecifier") found.push(s.imported.name);
        else if (s.type === "ExportSpecifier") found.push(s.local.name);
        else whole = true;
      }
    read.add(from);
  }
  whole ||= all.some((n) => n.type === "StringLiteral" && !read.has(n) && names(n.value));
  return whole ? [...found, ...all.flatMap((n) => (n.type === "Identifier" ? n.name : []))] : found;
}

for (const dir of ["core", "adapter-tanstack", "index"]) {
  test(`@smithable/${dir} gives what something outside it imports`, () => {
    const index = `packages/${dir}/src/index.ts`;
    const given = tree(sources.find((s) => s.file === index)).program.body.flatMap((node) => {
      assert.notEqual(node.type, "ExportAllDeclaration", `${index} names what it gives`);
      if (node.type !== "ExportNamedDeclaration") return [];
      assert.equal(node.declaration, null, `${index} declares nothing itself`);
      return node.specifiers.map((s) => s.exported.name);
    });
    const names = (from) =>
      from === `@smithable/${dir}` || Boolean(from?.endsWith?.(`packages/${dir}/dist/index.js`));
    const imported = new Set(
      sources
        .filter((s) => !s.file.startsWith(`packages/${dir}/`))
        .filter((s) => s.text.includes(`@smithable/${dir}`) || s.text.includes(`${dir}/dist/`))
        .flatMap((s) => taken(s, names)),
    );
    assert.deepEqual(
      given.filter((name) => !imported.has(name)),
      [],
      `given by ${index} and imported by nothing outside the package: take it out of the index`,
    );
  });
}
