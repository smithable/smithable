import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const script = new URL("./sweep-tmp.sh", import.meta.url).pathname;
const old = new Date(Date.now() - 3 * 86400_000);

function setup() {
  const root = mkdtempSync(join(tmpdir(), "sweep-root-"));
  const make = (name, aged) => {
    const dir = join(root, name);
    mkdirSync(join(dir, "app"), { recursive: true });
    if (aged) utimesSync(dir, old, old);
    return dir;
  };
  return { root, make };
}
const sweep = (root, env = {}) =>
  spawnSync("bash", [script], { env: { ...process.env, TMPDIR: root, ...env }, encoding: "utf8" });

test("sweep-tmp removes old smithable-* folders, keeps new, other and in-use ones", async () => {
  const { root, make } = setup();
  const gone = make("smithable-service-aaaaaa", true);
  const fresh = make("smithable-db-bbbbbb", false);
  const other = make("unrelated-cccccc", true);
  const busy = make("smithable-busy-dddddd", true);
  const holder = spawn("sleep", ["300"], { cwd: join(busy, "app") });
  try {
    await new Promise((r) => setTimeout(r, 200));
    const dry = sweep(root, { SWEEP_DRY: "1" });
    assert.match(dry.stdout, /would remove .*smithable-service-aaaaaa/);
    assert.ok(existsSync(gone), "a dry run removes nothing");
    const run = sweep(root);
    assert.equal(run.status, 0);
    assert.match(run.stdout, /1 folder\(s\) removed/);
    assert.ok(!existsSync(gone));
    assert.ok(existsSync(fresh) && existsSync(other) && existsSync(busy));
  } finally {
    holder.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

test("sweep-tmp with nothing old removes nothing and says so (it does not look at the processes first)", () => {
  const { root, make } = setup();
  const fresh = make("smithable-db-eeeeee", false);
  const bin = join(root, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "readlink"), `#!/bin/sh\necho x >> "${root}/looked"\n`, { mode: 0o755 });
  const r = sweep(root, { PATH: `${bin}:${process.env.PATH}` });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /0 folder\(s\) removed/);
  assert.ok(!existsSync(join(root, "looked")), "no look at the processes");
  assert.ok(existsSync(fresh));
  rmSync(root, { recursive: true, force: true });
});
