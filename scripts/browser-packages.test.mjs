// The browser's system packages in CI (.github/actions/setup/browser-packages.sh, T6947), with stand-ins for
// sudo, apt-get, dpkg and pnpm: a slow mirror is left for another, and a whole cache needs none.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../.github/actions/setup/browser-packages.sh", import.meta.url),
);
const AZURE = "http://azure.archive.ubuntu.com/ubuntu";
const MAIN = "http://archive.ubuntu.com/ubuntu";
const MISSING = "Missing system dependencies (2):\n  fonts-one\n  libtwo-1.0-0";
const sum = (text) => createHash("sha256").update(text).digest("hex");
/** A whole cache: both packages, as the stand-in for apt-get writes them, and their list. */
const CACHED = {
  "one.deb": "one",
  "two.deb": "two",
  "packages.sha256": `${sum("one")}  one.deb\n${sum("two")}  two.deb\n`,
};

function runner(check, { cached = {}, says = MISSING, source = "apt-mirrors.txt" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "browser-packages-"));
  const [bin, debs, apt, did] = ["bin", "debs", "apt", "did"].map((n) => join(root, n));
  for (const d of [bin, debs, join(apt, "sources.list.d")]) mkdirSync(d, { recursive: true });
  for (const [f, text] of Object.entries(cached)) writeFileSync(join(debs, f), text);
  writeFileSync(join(apt, source), `${AZURE}/\n`);
  writeFileSync(did, "");
  const fake = (name, body) =>
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  fake("sudo", 'exec "$@"');
  fake("pnpm", `echo "${says}"; exit 1`);
  // SLOW names the command that never ends while SLOW_AT is among the sources.
  fake(
    "apt-get",
    `echo "apt-get $1" >> ${did}
if [ "$1" = "$SLOW" ] && grep -rq "$SLOW_AT" ${apt}; then exec sleep 60; fi
if [ "$1" = install ]; then
  [[ "$*" == *" -o Dir::Cache::archives=${debs} fonts-one libtwo-1.0-0" ]] || exit 1
  printf one > ${debs}/one.deb; printf two > ${debs}/two.deb; touch ${debs}/lock
fi`,
  );
  fake("dpkg", `shift; echo "dpkg \${*##*/}" >> ${did}`);
  const run = (env = {}) =>
    spawnSync("bash", [script, debs], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        APT_DIR: apt,
        SLOW_AT: "//azure",
        LIMITS: "2 2 2 2",
        ...env,
      },
    });
  try {
    check({
      run,
      files: () =>
        Object.fromEntries(
          readdirSync(debs)
            .filter((f) => f !== "partial")
            .map((f) => [f, readFileSync(join(debs, f), "utf8")]),
        ),
      source: () => readFileSync(join(apt, source), "utf8"),
      did: () => readFileSync(did, "utf8").trim().split("\n"),
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const FETCHED = ["apt-get update", "apt-get install", "dpkg one.deb two.deb"];

test("a whole cache is installed without a mirror", () =>
  runner(
    ({ run, did }) => {
      assert.equal(run().status, 0);
      assert.deepEqual(did(), ["dpkg one.deb two.deb"]);
    },
    { cached: CACHED },
  ));

const { "two.deb": _, ...lacking } = CACHED;
const { "packages.sha256": __, ...unlisted } = CACHED;
for (const [what, cached] of Object.entries({
  "an empty cache": {},
  "a cache that lacks a package": lacking,
  "a cache with a broken package": { ...CACHED, "two.deb": "tw" },
  "a cache without its list": unlisted,
}))
  test(`${what} is fetched, installed and left whole`, () =>
    runner(
      ({ run, files, did, source }) => {
        const { status, stderr } = run();
        assert.equal(status, 0, stderr);
        assert.deepEqual(did(), FETCHED);
        assert.deepEqual(files(), CACHED);
        assert.equal(source(), `${AZURE}/\n`);
      },
      { cached },
    ));

for (const SLOW of ["update", "install"])
  for (const source of ["apt-mirrors.txt", "sources.list.d/smithable-ubuntu-archive.sources"])
    test(`a mirror slow at ${SLOW} is left for the main archive, named in ${source}`, () =>
      runner(
        (r) => {
          const { status, stdout } = r.run({ SLOW });
          assert.equal(status, 0);
          assert.match(stdout, /::warning::/);
          assert.equal(r.source(), `${MAIN}/\n`);
          assert.deepEqual(r.files(), CACHED);
        },
        { source },
      ));

test("a second archive that is slow too ends in time, with nothing installed or kept as whole", () =>
  runner(({ run, did, files }) => {
    const { status, stdout } = run({ SLOW: "install", SLOW_AT: "archive.ubuntu.com" });
    assert.equal(status, 1);
    assert.match(stdout, /::error::/);
    assert.ok(!did().some((l) => l.startsWith("dpkg")));
    assert.ok(!("packages.sha256" in files()));
  }));

test("the four limits leave the step's ten minutes room to install", () => {
  const limits = /LIMITS:-([\d ]+)\}/.exec(readFileSync(script, "utf8"))[1].split(" ").map(Number);
  assert.equal(limits.length, 4);
  assert.ok(limits.reduce((a, b) => a + b) <= 420);
});

test("nothing missing is no fault, and no names at all is one", () => {
  runner(({ run }) => assert.equal(run().status, 0), {
    says: "All system dependencies are installed.",
  });
  runner(({ run }) => assert.equal(run().status, 1), { says: "Something else" });
});
