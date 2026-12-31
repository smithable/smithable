import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";

function runTypecheck(t, args) {
  const root = mkdtempSync(join(tmpdir(), "typecheck-app-test-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const scripts = join(root, "scripts");
  const fixtures = [
    "custom-action-inputs",
    "action-names",
    "custom-code",
    "recipes",
    "access-rules",
    "plugin-hooks",
    "parts-beside",
    "page-links",
    "rings",
  ].map((f) => join(scripts, "fixtures", f));
  const cli = join(root, "packages", "cli", "dist");
  const bin = join(root, "bin");
  const calls = join(root, "calls");
  for (const dir of [...fixtures, cli, bin]) mkdirSync(dir, { recursive: true });
  for (const fixture of fixtures) writeFileSync(join(fixture, "smithable.yml"), "fixture");
  copyFileSync(new URL("./typecheck-app.sh", import.meta.url), join(scripts, "typecheck-app.sh"));
  writeFileSync(
    join(cli, "bin.js"),
    `const fs = require("node:fs");
const [command, target, flag, starter] = process.argv.slice(2);
const dir = command === "new" ? target : process.cwd();
if (command === "new" && flag === "--starter") {
  fs.mkdirSync(dir);
  fs.appendFileSync(process.env.TYPECHECK_CALLS, "new " + starter + "\\n");
} else if (command === "generate" && fs.existsSync("smithable.yml")) {
  fs.appendFileSync(process.env.TYPECHECK_CALLS, "generate " + require("node:path").basename(dir) + "\\n");
} else {
  process.exit(1);
}
fs.writeFileSync(require("node:path").join(dir, "pnpm-lock.yaml"), "fixture");`,
  );
  writeFileSync(
    join(scripts, "stack-release-age.mjs"),
    `import { appendFileSync, existsSync } from "node:fs";
import { basename, dirname } from "node:path";
const [flag, file] = process.argv.slice(2);
if (flag !== "--lock" || !existsSync(file)) process.exit(1);
appendFileSync(process.env.TYPECHECK_CALLS, "lock " + basename(dirname(file)) + "\\n");`,
  );
  writeFileSync(
    join(bin, "pnpm"),
    '#!/usr/bin/env bash\nset -eu\n[ "$#" = 1 ] && { [ "$1" = typecheck ] || [ "$1" = test ]; } || exit 1\nprintf "$1 %s\\n" "$(basename "$PWD")" >> "$TYPECHECK_CALLS"\n',
    { mode: 0o755 },
  );
  const result = spawnSync("bash", [join(scripts, "typecheck-app.sh"), ...args], {
    env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, TYPECHECK_CALLS: calls },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return readFileSync(calls, "utf8").trim().split("\n");
}

test("the default app checks cover product and keep booking as the lockfile sample", (t) => {
  assert.deepEqual(runTypecheck(t, []), [
    "new booking",
    "typecheck booking",
    "new kiosk",
    "typecheck kiosk",
    "new invoicing",
    "typecheck invoicing",
    "generate custom-action-inputs",
    "typecheck custom-action-inputs",
    "generate action-names",
    "typecheck action-names",
    "generate custom-code",
    "typecheck custom-code",
    "test custom-code",
    "generate recipes",
    "typecheck recipes",
    "test recipes",
    "generate access-rules",
    "typecheck access-rules",
    "test access-rules",
    "generate plugin-hooks",
    "typecheck plugin-hooks",
    "generate parts-beside",
    "typecheck parts-beside",
    "test parts-beside",
    "generate page-links",
    "typecheck page-links",
    "test page-links",
    "generate rings",
    "typecheck rings",
    "test rings",
    "new product",
    "typecheck product",
    "lock booking",
  ]);
});

test("explicit app arguments run only those apps in order", (t) => {
  assert.deepEqual(runTypecheck(t, ["painter", "kiosk"]), [
    "new painter",
    "typecheck painter",
    "new kiosk",
    "typecheck kiosk",
    "lock painter",
  ]);
});

test("lock-only skips type checks and uses booking only when no app is named", (t) => {
  assert.deepEqual(runTypecheck(t, ["--lock-only"]), ["new booking", "lock booking"]);
  assert.deepEqual(runTypecheck(t, ["--lock-only", "painter"]), ["new painter", "lock painter"]);
});
