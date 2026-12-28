import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const packagePath = "packages/look-editor";
const modulesPath = `${packagePath}/node_modules`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "prepare-worktree-deps-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const source = join(root, "source");
  const target = join(root, "target");
  const manifest = {
    name: "@smithable/look-editor",
    dependencies: { "@example/ui": "workspace:*" },
  };
  const uiManifest = { name: "@example/ui", exports: "./dist/index.js" };
  for (const checkout of [source, target]) {
    mkdirSync(join(checkout, packagePath), { recursive: true });
    mkdirSync(join(checkout, "packages/ui"), { recursive: true });
    writeFileSync(join(checkout, "pnpm-lock.yaml"), "matching lockfile\n");
    writeFileSync(join(checkout, "package.json"), "{}");
    writeFileSync(join(checkout, packagePath, "package.json"), JSON.stringify(manifest));
    writeFileSync(join(checkout, "packages/ui/package.json"), JSON.stringify(uiManifest));
  }
  mkdirSync(join(source, "node_modules/.pnpm"), { recursive: true });
  const scriptDir = join(target, "scripts");
  mkdirSync(scriptDir);
  const script = join(scriptDir, "prepare-worktree-deps.sh");
  copyFileSync(new URL("./prepare-worktree-deps.sh", import.meta.url), script);
  return {
    source,
    target,
    prepare: () => spawnSync("bash", [script, source], { encoding: "utf8" }),
  };
}

test("names the workspace package with missing node_modules and allows retry", (t) => {
  const { source, target, prepare } = fixture(t);
  const result = prepare();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /@smithable\/look-editor .* missing node_modules/);
  assert.doesNotMatch(result.stdout, /dependencies are ready/);
  assert.equal(existsSync(join(target, "node_modules")), false);

  const scope = join(source, modulesPath, "@example");
  mkdirSync(scope, { recursive: true });
  symlinkSync("../../../ui", join(scope, "ui"));
  const retry = prepare();
  assert.equal(retry.status, 0, retry.stderr);
  assert.match(retry.stdout, /dependencies are ready/);
  assert.ok(existsSync(join(target, modulesPath, "@example/ui/package.json")));
});

test("names a dependency with a dangling pnpm link and removes the failed copy", (t) => {
  const { source, target, prepare } = fixture(t);
  const scope = join(source, modulesPath, "@example");
  mkdirSync(scope, { recursive: true });
  symlinkSync("../../../missing", join(scope, "ui"));
  const result = prepare();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /@smithable\/look-editor .* cannot resolve @example\/ui/);
  assert.equal(existsSync(join(target, modulesPath)), false);
  assert.equal(existsSync(join(target, "node_modules")), false);
});

test("points to current main when the source lacks the workspace package", (t) => {
  const { source, prepare } = fixture(t);
  rmSync(join(source, packagePath), { recursive: true });
  const result = prepare();
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /@smithable\/look-editor .* missing from the source checkout/);
  assert.match(result.stderr, /Prepare from a checkout at current main/);
});
