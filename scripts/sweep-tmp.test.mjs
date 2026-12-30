import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sweepKeptApps } from "./test-apps-sweep.mjs";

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

test("the app walk's sweep clears old apps and pictures, and keeps an old app in use by its folder or by an open file", async () => {
  const { root, make } = setup();
  const gone = make("smithable-app-hhhhhh", true);
  const entered = make("smithable-app-iiiiii", true);
  const opened = make("smithable-app-jjjjjj", true);
  const database = openSync(join(opened, "app", "app.db"), "w");
  const holder = spawn("sleep", ["300"], { cwd: join(entered, "app") });
  const picture = (name, aged) => {
    const path = join(root, name);
    writeFileSync(path, "");
    if (aged) utimesSync(path, old, old);
    return path;
  };
  const oldPicture = picture("smithable-failure-1.png", true);
  const newPicture = picture("smithable-failure-2.png", false);
  const otherFile = picture("smithable-notes.txt", true);
  try {
    await once(holder, "spawn");
    sweepKeptApps(root);
    assert.ok(!existsSync(gone), "one nobody uses goes");
    assert.ok(existsSync(entered), "one a process has as its folder stays");
    assert.ok(existsSync(opened), "one a process has a file open in stays");
    assert.ok(!existsSync(oldPicture), "a failed walk's old picture goes");
    assert.ok(existsSync(newPicture) && existsSync(otherFile), "a new one and other files stay");
  } finally {
    holder.kill();
    closeSync(database);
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

test("sweep-tmp keeps a folder that was made new again while the processes were looked at (the last -mmin check)", () => {
  const { root, make } = setup();
  const renewed = make("smithable-renewed-ffffff", true);
  const gone = make("smithable-stale-gggggg", true);
  const bin = join(root, "bin");
  mkdirSync(bin);
  // The look at the processes is slow; here the first thing it does is touch one folder, as a new run at the same path would.
  writeFileSync(join(bin, "readlink"), `#!/bin/sh\ntouch "${renewed}"\n`, { mode: 0o755 });
  try {
    const r = sweep(root, { PATH: `${bin}:${process.env.PATH}` });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /1 folder\(s\) removed/);
    assert.ok(existsSync(renewed), "a folder that is new after the look is kept");
    assert.ok(!existsSync(gone), "an old one still goes");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
