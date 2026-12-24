// node --test scripts/split-compare.test.mjs: the split comparison, on two small checkouts.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("split-compare.mjs", import.meta.url));
const base = mkdtempSync(join(tmpdir(), "split-compare-"));
after(() => rmSync(base, { recursive: true, force: true }));

/** A checkout with one package, its "build" the same text as its source. */
function checkout(files) {
  const root = mkdtempSync(join(base, "checkout-"));
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  write("package.json", '{"type":"module"}');
  for (const [name, text] of Object.entries(files)) {
    write(`packages/p/src/${name}.ts`, text);
    write(`packages/p/dist/${name}.js`, text);
  }
  return root;
}

const first = 'export const first = "a";\n';
const second = "export const second = 2;\n";
const written = "const page = () => `one\n\ntwo`;\n";
const whole = checkout({
  first,
  second,
  whole: `import { first } from "./first.js";\nimport { second } from "./second.js";\n\n${written}export function both() {\n  return [first, second, page()];\n}\n`,
});

const part = `// The page.\nimport { first } from "./../first.js";\nexport ${written}`;
const split = `import { first } from "./first.js";\nimport { second } from "./second.js";\nimport { page } from "./whole/page.js";\n\nexport function both() {\n  return [first, second, page()];\n}\n`;

function compare(files) {
  const made = checkout({ first, second, whole: split, "whole/page": part, ...files });
  return spawnSync(process.execPath, [script, whole, made, "packages/p/src/whole.ts"], {
    encoding: "utf8",
  });
}

test("moved code is no difference, and a new comment is listed", () => {
  const { status, stdout, stderr } = compare({});
  assert.equal(status, 0, stdout + stderr);
  assert.match(stdout, /comment new 1x .*\/\/ The page\./);
  assert.match(stdout, /lines: same\nexports: same\nload order: same/);
});

test("a blank line lost inside a template is a lost line", () => {
  const { status, stdout } = compare({ "whole/page": part.replace("one\n\n", "one\n") });
  assert.equal(status, 1);
  assert.match(stdout, /lines: 1 differences\n {2}lost 1x: \n/);
});

test("a changed function is a changed export", () => {
  const { status, stdout } = compare({ whole: split.replace("second, page()", "page(), second") });
  assert.equal(status, 1);
  assert.match(stdout, /whole\.js: both differs/);
});

test("imports in another order are a changed load order", () => {
  const [one, two, ...others] = split.split("\n");
  const { status, stdout } = compare({ whole: [two, one, ...others].join("\n") });
  assert.equal(status, 1);
  assert.match(stdout, /lines: same\nexports: same\nload order: 1 differences/);
});

test("a checkout that is not built cannot be compared", () => {
  const { status, stderr } = spawnSync(
    process.execPath,
    [script, whole, base, "packages/p/src/whole.ts"],
    { encoding: "utf8" },
  );
  assert.equal(status, 2);
  assert.match(stderr, /has no packages\/p\/src\/whole\.ts/);
});
