// The browser's system packages in CI (.github/actions/setup/browser-packages.sh, T6947), with stand-ins for
// sudo, apt-get, dpkg and pnpm: a slow mirror is left for the next one, and cached packages need no mirror.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../.github/actions/setup/browser-packages.sh", import.meta.url),
);
const AZURE = "http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n";
const NEXT = "https://archive.ubuntu.com/ubuntu/\tpriority:2\n";
const MISSING = "Missing system dependencies (2):\n  fonts-one\n  libtwo-1.0-0";

function runner(check, { cached = [], says = MISSING } = {}) {
  const root = mkdtempSync(join(tmpdir(), "browser-packages-"));
  const [bin, debs, mirrors, did] = ["bin", "debs", "mirrors", "did"].map((n) => join(root, n));
  mkdirSync(bin);
  mkdirSync(debs);
  for (const f of cached) writeFileSync(join(debs, f), "");
  writeFileSync(mirrors, AZURE + NEXT);
  writeFileSync(did, "");
  const fake = (name, body) =>
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  fake("sudo", 'exec "$@"');
  fake("pnpm", `echo "${says}"; exit 1`);
  // SLOW names the command that never ends while the first mirror is in the list.
  fake(
    "apt-get",
    `echo "apt-get $*" >> ${did}
if [ "$1" = "$SLOW" ] && grep -q azure ${mirrors}; then exec sleep 60; fi
if [ "$1" = install ]; then touch ${debs}/{one,two}.deb ${debs}/lock; fi`,
  );
  fake(
    "dpkg",
    `echo "dpkg $*" >> ${did}; for f in "$@"; do case $f in *broken.deb) exit 1;; esac; done`,
  );
  const run = (env = {}) =>
    spawnSync("bash", [script, debs], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, APT_MIRRORS: mirrors, ...env },
    });
  try {
    check({
      run,
      debs,
      mirrors: () => readFileSync(mirrors, "utf8"),
      did: () => readFileSync(did, "utf8").trim().split("\n"),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("packages from the cache are installed without a mirror", () =>
  runner(
    ({ run, debs, did }) => {
      assert.equal(run().status, 0);
      assert.deepEqual(did(), [`dpkg -i ${debs}/one.deb`]);
    },
    { cached: ["one.deb"] },
  ));

test("with an empty cache they are fetched, installed and left whole for the cache", () =>
  runner(({ run, debs, did, mirrors }) => {
    const { status, stderr } = run();
    assert.equal(status, 0, stderr);
    assert.deepEqual(did(), [
      "apt-get update",
      `apt-get install -y --no-install-recommends --download-only -o Dir::Cache::archives=${debs} fonts-one libtwo-1.0-0`,
      `dpkg -i ${debs}/one.deb ${debs}/two.deb`,
    ]);
    assert.deepEqual(readdirSync(debs).sort(), ["one.deb", "two.deb"]);
    assert.equal(mirrors(), AZURE + NEXT);
  }));

for (const SLOW of ["update", "install"])
  test(`a first mirror slow at ${SLOW} is left for the next`, () =>
    runner(({ run, debs, mirrors }) => {
      const { status, stdout } = run({ SLOW, LISTS_LIMIT: "1", PACKAGES_LIMIT: "1" });
      assert.equal(status, 0);
      assert.match(stdout, /::warning::/);
      assert.equal(mirrors(), NEXT);
      assert.ok(existsSync(join(debs, "one.deb")));
    }));

test("cached packages that do not install are fetched again", () =>
  runner(
    ({ run, did }) => {
      assert.equal(run().status, 0);
      assert.ok(did().includes("apt-get update"));
    },
    { cached: ["broken.deb"] },
  ));

test("nothing missing is no fault, and no names at all is one", () => {
  runner(({ run }) => assert.equal(run().status, 0), {
    says: "All system dependencies are installed.",
  });
  runner(({ run }) => assert.notEqual(run().status, 0), { says: "Something else" });
});
