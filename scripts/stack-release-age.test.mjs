import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// stack-release-age.mjs --lock against a registry stand-in: one package released two hours ago,
// one long ago, one the registry does not know.
const lock = `lockfileVersion: '9.0'
packages:
  old-pkg@1.0.0:
    resolution: {integrity: x}
  young-pkg@2.0.0:
    resolution: {integrity: x}
  '@s/scoped@3.1.0':
    resolution: {integrity: x}
  unknown-pkg@1.0.0:
    resolution: {integrity: x}
`;
const times = {
  "old-pkg": { "1.0.0": "2020-01-01T00:00:00.000Z" },
  "young-pkg": { "2.0.0": new Date(Date.now() - 2 * 3_600_000).toISOString() },
  "@s%2Fscoped": { "3.1.0": "2020-01-01T00:00:00.000Z" },
};

async function run(lockText) {
  const server = createServer((req, res) => {
    const doc =
      times[
        decodeURIComponent(req.url.slice(1)) === "@s/scoped" ? "@s%2Fscoped" : req.url.slice(1)
      ];
    res.statusCode = doc ? 200 : 404;
    res.end(JSON.stringify({ time: doc }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const file = join(mkdtempSync(join(tmpdir(), "lock-age-")), "pnpm-lock.yaml");
  writeFileSync(file, lockText);
  const child = spawn("node", ["scripts/stack-release-age.mjs", "--lock", file], {
    env: { ...process.env, NPM_REGISTRY: `http://127.0.0.1:${server.address().port}` },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  const status = await new Promise((r) => child.on("close", r));
  server.close();
  return { status, out };
}

test("a locked version under a day old, and one whose time cannot be read, fail", async () => {
  const { status, out } = await run(lock);
  assert.equal(status, 1, out);
  assert.match(out, /young-pkg@2\.0\.0: released 2\.0 h ago/);
  assert.match(out, /unknown-pkg@1\.0\.0: its release time could not be read/);
  assert.doesNotMatch(out, /old-pkg|scoped/);
});

test("a lockfile of old versions passes", async () => {
  const { status, out } = await run(
    lock
      .split("young-pkg@2.0.0")
      .join("old-pkg@1.0.0")
      .split("unknown-pkg@1.0.0")
      .join("old-pkg@1.0.0"),
  );
  assert.equal(status, 0, out);
  assert.match(out, /Every locked version is old enough/);
});
