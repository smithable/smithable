import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { byHand, imported, named, testedFixtures, unrun } from "./unrun-tests.mjs";

const by = {
  lists: new Set(["scripts/listed.test.mjs"]),
  vitest: { include: ["packages/*/src/**/*.test.ts"], exclude: ["packages/a/src/left.test.ts"] },
  fixtures: ["own"],
};
const left = (files) => unrun(Object.keys(files), (f) => files[f], by);

test("a test file that no list, Vitest or walk takes is named; the others are not", () => {
  assert.deepEqual(
    left({
      "scripts/listed.test.mjs": "",
      "scripts/new.test.mjs": "",
      "scripts/new.mjs": "",
      "packages/a/src/deep/a.test.ts": "",
      "packages/a/src/a.test.tsx": "",
      "packages/a/src/__snapshots__/a.test.ts.snap": "",
      "packages/a/src/left.test.ts": "",
      "packages/a/templates/kit.test.ts": "",
      "examples/crm/src/custom/actions/a.test.ts": "",
      "examples/crm/src/a.test.ts": "",
      "scripts/fixtures/own/src/custom/a.test.ts": "",
      "scripts/fixtures/other/src/custom/a.test.ts": "",
    }),
    [
      "scripts/new.test.mjs",
      "packages/a/src/a.test.tsx",
      "packages/a/src/left.test.ts",
      "packages/a/templates/kit.test.ts",
      "examples/crm/src/a.test.ts",
      "scripts/fixtures/other/src/custom/a.test.ts",
    ],
  );
});

test("a test that another one imports is run by it, and one it only names is not", () => {
  const kit = "packages/a/templates/kit.test.ts";
  const importing = 'const path: string = "../templates/kit.test.ts";\nawait import(path);\n';
  assert.deepEqual(imported("packages/a/src/a.test.ts", importing), [kit]);
  assert.deepEqual(left({ "packages/a/src/a.test.ts": importing, [kit]: "" }), []);
  assert.deepEqual(
    left({ "packages/a/src/a.test.ts": 'read("../templates/kit.test.ts");', [kit]: "" }),
    [kit],
  );
  // One that nothing runs runs no other.
  assert.deepEqual(
    left({ "scripts/new.test.mjs": 'import("./b.test.mjs")', "scripts/b.test.mjs": "" }),
    ["scripts/new.test.mjs", "scripts/b.test.mjs"],
  );
});

test("run by hand counts only with its reason, in the comment at the top", () => {
  assert.ok(byHand("// What it is.\n// Run by hand: it only measures.\nimport a;\n"));
  assert.ok(!byHand("// Run by hand:\nimport a;\n"));
  assert.ok(!byHand("import a;\n// Run by hand: it only measures.\n"));
});

test("the lists are followed through package.json's scripts", () => {
  const scripts = {
    check: "pnpm lint && pnpm test",
    lint: "node --test scripts/a.test.mjs scripts/b.test.mjs",
    test: "node scripts/test.mjs",
    "test:hand": "node --test scripts/c.test.mjs",
  };
  assert.deepEqual(
    [...named(["pnpm check", "node --test scripts/d.test.mjs"], scripts)],
    ["scripts/a.test.mjs", "scripts/b.test.mjs", "scripts/d.test.mjs"],
  );
});

test("the fixtures whose tests run are read from typecheck-app.sh", () => {
  const script = readFileSync(new URL("typecheck-app.sh", import.meta.url), "utf8");
  assert.deepEqual(testedFixtures(script), [
    "custom-code",
    "recipes",
    "access-rules",
    "parts-beside",
    "page-links",
    "rings",
  ]);
  assert.throws(() => testedFixtures("pnpm typecheck"), /no longer says/);
});
