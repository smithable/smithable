import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
  "@s/scoped": { "3.1.0": "2020-01-01T00:00:00.000Z" },
};

async function run(t, lockText, respond) {
  const calls = new Map();
  const server = createServer((req, res) => {
    const name = decodeURIComponent(req.url.slice(1));
    const attempt = (calls.get(name) ?? 0) + 1;
    calls.set(name, attempt);
    if (respond) {
      respond(name, attempt, res);
      return;
    }
    res.statusCode = times[name] ? 200 : 404;
    res.end(JSON.stringify({ time: times[name] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const dir = mkdtempSync(join(tmpdir(), "lock-age-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "pnpm-lock.yaml");
  writeFileSync(file, lockText);
  const child = spawn("node", ["scripts/stack-release-age.mjs", "--lock", file], {
    env: { ...process.env, NPM_REGISTRY: `http://127.0.0.1:${server.address().port}` },
  });
  let out = "";
  child.stdout.on("data", (data) => (out += data));
  child.stderr.on("data", (data) => (out += data));
  const status = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  return { status, out, calls };
}

const oldLock = `lockfileVersion: '9.0'
packages:
  old-pkg@1.0.0:
    resolution: {integrity: x}
`;

test("a locked version under a day old, and one whose time cannot be read, fail", async (t) => {
  const { status, out, calls } = await run(t, lock);
  assert.equal(status, 1, out);
  assert.match(out, /young-pkg@2\.0\.0: released 2\.0 h ago/);
  assert.match(out, /unknown-pkg@1\.0\.0: its release time could not be read after 3 tries/);
  assert.equal(calls.get("young-pkg"), 1, "a known young release is checked once");
  assert.doesNotMatch(out, /old-pkg|scoped/);
});

test("a lockfile of old versions passes", async (t) => {
  const { status, out } = await run(
    t,
    lock
      .split("young-pkg@2.0.0")
      .join("old-pkg@1.0.0")
      .split("unknown-pkg@1.0.0")
      .join("old-pkg@1.0.0"),
  );
  assert.equal(status, 0, out);
  assert.match(out, /Every locked version is old enough/);
});

test("two failed registry requests are retried and an old third response passes", async (t) => {
  const { status, out, calls } = await run(t, oldLock, (name, attempt, res) => {
    res.statusCode = [429, 503, 200][attempt - 1];
    res.end(attempt === 3 ? JSON.stringify({ time: times[name] }) : "try again");
  });
  assert.equal(status, 0, out);
  assert.equal(calls.get("old-pkg"), 3);
});

test("persistent registry failure stops after three tries and fails the gate", async (t) => {
  const { status, out, calls } = await run(t, oldLock, (_name, _attempt, res) => {
    res.statusCode = 503;
    res.end("try again");
  });
  assert.equal(status, 1, out);
  assert.match(out, /old-pkg@1\.0\.0: its release time could not be read after 3 tries/);
  assert.equal(calls.get("old-pkg"), 3);
});

test("a retry for a missing timestamp cannot replace another version's young timestamp", async (t) => {
  const { status, out, calls } = await run(
    t,
    `${oldLock}  old-pkg@2.0.0:
    resolution: {integrity: x}
`,
    (_name, attempt, res) => {
      const time =
        attempt === 1
          ? { "2.0.0": times["young-pkg"]["2.0.0"] }
          : { "1.0.0": "2020-01-01T00:00:00Z", "2.0.0": "2020-01-01T00:00:00Z" };
      res.end(JSON.stringify({ time }));
    },
  );
  assert.equal(status, 1, out);
  assert.match(out, /old-pkg@2\.0\.0: released .*too young/);
  assert.doesNotMatch(out, /old-pkg@1\.0\.0/);
  assert.equal(calls.get("old-pkg"), 2);
});

test("the checker makes at most six registry requests at a time", async (t) => {
  const versions = Array.from({ length: 10 }, (_, n) => `  pkg-${n}@1.0.0:\n`).join("");
  let active = 0;
  let peak = 0;
  const { status, out, calls } = await run(
    t,
    `lockfileVersion: '9.0'\npackages:\n${versions}`,
    (_name, _attempt, res) => {
      active++;
      peak = Math.max(peak, active);
      setTimeout(() => {
        active--;
        res.end(JSON.stringify({ time: times["old-pkg"] }));
      }, 50);
    },
  );
  assert.equal(status, 0, out);
  assert.equal(calls.size, 10);
  assert.ok(peak <= 6, `registry received ${peak} concurrent requests`);
});
