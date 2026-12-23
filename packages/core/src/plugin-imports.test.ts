// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the cases are code, as text.
import { expect, test } from "vitest";
import { pluginImports } from "./plugin-imports.js";

test("an import statement, require( and a dynamic import are seen", () => {
  for (const code of [
    'import { readFileSync } from "node:fs";',
    'import fs from "node:fs";',
    'import * as fs from "node:fs";',
    'import "./other.mjs";',
    'export * from "./other.mjs";',
    'export { a, b as c } from "./other.mjs";',
    'const fs = require("node:fs");',
    'const fs = require?.("node:fs");',
    'const fs = await import("node:fs");',
    'const x = { ...require("./x.json") };',
    'const x = `a ${require("node:os").EOL} b`;',
    'const x = `${ { a: `${1}` }.a } ${await import("node:fs")}`;',
    '#!/usr/bin/env node\nimport "node:fs";',
    'const quote = /"/g; require("node:fs"); const end = "x";',
    'const half = a++ / 2; require("node:fs"); const other = 1 / 2;',
    'const u = "http://x";\u00a0import("node:fs");',
    "/* a */ import /* b */ ('node:fs')",
  ])
    expect(pluginImports(code), code).toBe(true);
});

test("the words in a string, a template, a comment or a name do not count", () => {
  for (const code of [
    'const a = "import x from y; require(z)";',
    "const a = 'an import';",
    'const a = `import type { Hook } from "#/generated/hooks";\nawait import("x"); ${1 + 1} require(y)`;',
    '// import fs from "node:fs"\n/* require("x") */\nexport default {};',
    "const a = /import|require\\(/.test(b) ? 1 : 2;",
    "const a = { import: 1, require: true }; a.import(); api.require(x); this.#require(x);",
    "const imported = 1; const required = (x) => x; required(imported); import.meta.url;",
    "export { a, b }; export default { key: 'from' };",
  ])
    expect(pluginImports(code), code).toBe(false);
});

test("a long hostile text is read in one pass", () => {
  const texts = ["/*a", "a*/", "/\\/", "/[", "export{", '"\\', "'", "`${", "//", " /**/"];
  const start = Date.now();
  for (const piece of texts) {
    pluginImports(piece.repeat(100_000));
    pluginImports(`/${piece.repeat(100_000)}`);
  }
  expect(Date.now() - start).toBeLessThan(3000);
});

test("a slash that closes no regular expression hides nothing after it", () => {
  expect(pluginImports('const half = {} / 2; require("node:fs");')).toBe(true);
  expect(pluginImports('a = {} / 2;\nconst quote = /"/; require("node:fs");')).toBe(true);
});
