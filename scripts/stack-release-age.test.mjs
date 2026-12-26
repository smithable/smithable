import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RELEASE_AGE_EXCEPTIONS } from "../packages/adapter-tanstack/src/stack.ts";
import { ageFailures, READ_LIMIT_MS } from "./release-age-registry.mjs";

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
  assert.match(
    out,
    /young-pkg@2\.0\.0: released .*, eligible from .* \(in 2[12] h \d+ min\), under the 24 h/,
  );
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

// T4044: the boundary and the graphs, against a stand-in registry and a clock the test gives
// release-age-registry.mjs (the check itself always passes Date.now()). Offline, nothing installed.
async function registryAt(t, respond) {
  const server = createServer((req, res) => respond(decodeURIComponent(req.url.slice(1)), res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}
const documents = (byName) => (name, res) => {
  res.statusCode = byName[name] ? 200 : 404;
  res.end(JSON.stringify({ time: byName[name] }));
};
const eligibleAt = Date.parse("2026-12-16T15:27:45.123Z");

test("the exact eligible instant passes; a millisecond and a minute short fail, naming the instant", async (t) => {
  const registry = await registryAt(
    t,
    documents({ edge: { "1.0.0": "2026-12-15T15:27:45.123Z" } }),
  );
  const at = (asOf) => ageFailures([["edge", "1.0.0"]], { registry, asOf });
  assert.deepEqual(await at(eligibleAt), []);
  assert.deepEqual(await at(eligibleAt + 1), []);
  const [short] = await at(eligibleAt - 1);
  assert.match(
    short,
    /^edge@1\.0\.0: released 2026-12-15T15:27:45\.123Z, eligible from 2026-12-16T15:27:45\.123Z \(in 1 min\).* \(too young\)$/,
  );
  assert.match((await at(eligibleAt - 60_000))[0], /\(in 1 min\)/);
  assert.match((await at(eligibleAt - 60_001))[0], /\(in 2 min\)/);
});

test("an answer slower than the limit is unread, not too young, and the limit fits a large one", async (t) => {
  const answer = documents({ edge: { "1.0.0": "2020-01-01T00:00:00Z" } });
  const registry = await registryAt(t, (name, res) => setTimeout(answer, 200, name, res));
  const at = (limitMs) => ageFailures([["edge", "1.0.0"]], { registry, asOf: eligibleAt, limitMs });
  assert.deepEqual(await at(20), ["edge@1.0.0: its release time could not be read after 3 tries"]);
  assert.deepEqual(await at(5_000), []);
  // react's answer took 20 s on a bad line (T5784).
  assert.ok(READ_LIMIT_MS >= 60_000);
});

test("a missing, malformed, impossible or future time fails with no invented eligible time", async (t) => {
  for (const time of [
    {},
    { "1.0.0": "yesterday" },
    { "1.0.0": "2027-01-01T00:00:00Z" },
    { "1.0.0": "2026-02-30T10:00:00Z" },
    { "1.0.0": "2026-13-01T10:00:00Z" },
    { "1.0.0": "2026-12-15T25:00:00Z" },
  ]) {
    const registry = await registryAt(t, documents({ edge: time }));
    const lines = await ageFailures([["edge", "1.0.0"]], { registry, asOf: eligibleAt });
    assert.equal(lines.length, 1, JSON.stringify(time));
    assert.match(lines[0], /^edge@1\.0\.0: its release time could not be read after 3 tries$/);
  }
});

// A graph, as the lockfile of an app lists it: a parent and the child it needs.
const graph = {
  parent: { "1.0.0": "2026-11-01T00:00:00.000Z", "2.0.0": "2026-12-01T00:00:00.000Z" },
  child: { "1.0.0": "2026-11-01T00:00:00.000Z", "2.0.0": "2026-12-16T15:27:45.123Z" },
};
const asOf = Date.parse("2026-12-16T15:28:00.000Z");

test("a mature parent that needs a young child fails on the child, with when it is eligible", async (t) => {
  const registry = await registryAt(t, documents(graph));
  const lines = await ageFailures(
    [
      ["parent", "2.0.0"],
      ["child", "2.0.0"],
    ],
    { registry, asOf },
  );
  assert.equal(lines.length, 1);
  assert.match(
    lines[0],
    /^child@2\.0\.0: released 2026-12-16T15:27:45\.123Z, eligible from 2026-12-17T15:27:45\.123Z \(in 24 h 0 min\)/,
  );
  assert.doesNotMatch(lines[0], /parent/);
});

test("a viable older parent, with the older child it takes, passes", async (t) => {
  const registry = await registryAt(t, documents(graph));
  assert.deepEqual(
    await ageFailures(
      [
        ["parent", "1.0.0"],
        ["child", "1.0.0"],
      ],
      { registry, asOf },
    ),
    [],
  );
});

test("an impossible range, where every version the registry lists is young, fails on all of them", async (t) => {
  const registry = await registryAt(
    t,
    documents({
      only: { "1.0.0": "2026-12-16T10:00:00.000Z", "1.1.0": "2026-12-16T15:27:45.123Z" },
    }),
  );
  const lines = await ageFailures(
    [
      ["only", "1.0.0"],
      ["only", "1.1.0"],
    ],
    { registry, asOf },
  );
  assert.equal(lines.length, 2);
  assert.ok(lines.every((l) => /eligible from .* \(in /.test(l)));
});

test("conflicting times across retries keep each version's first readable one, young or old", async (t) => {
  const young = "2026-12-16T15:27:45.123Z";
  const old = "2020-01-01T00:00:00.000Z";
  // "3.0.0" has its time in the second response alone and "4.0.0" in the third, so each response is
  // needed; the first two versions are answered again, the other way round, each time.
  const responses = [
    { "1.0.0": young, "2.0.0": old },
    { "1.0.0": old, "2.0.0": young, "3.0.0": old },
    { "1.0.0": old, "2.0.0": young, "4.0.0": old },
  ];
  let call = 0;
  const registry = await registryAt(t, (_name, res) => {
    res.end(JSON.stringify({ time: responses[call++] }));
  });
  const pairs = ["1.0.0", "2.0.0", "3.0.0", "4.0.0"].map((version) => ["flip", version]);
  const lines = await ageFailures(pairs, { registry, asOf });
  assert.equal(call, 3, "every response was asked for");
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^flip@1\.0\.0: released 2026-12-16T15:27:45\.123Z/);
});

test("the check script always reads the clock itself: no test clock is accepted", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync("scripts/stack-release-age.mjs", "utf8");
  assert.doesNotMatch(source, /STACK_RELEASE_AGE_NOW|process\.env\.[A-Z_]*NOW/);
  assert.match(source, /const asOf = Date\.now\(\);/);
});

// F714 (T4524): the listed exception's exact release passes young, its neighbours and another young
// package do not, and an exempt release with no stated time still fails.
test("a reviewed exception passes young; a nearby version, another young package and an unread time do not", async (t) => {
  const [first] = RELEASE_AGE_EXCEPTIONS;
  if (!first) return t.skip("no release-age exception is listed");
  const [major, minor, patch] = first.version.split(".").map(Number);
  const next = `${major}.${minor}.${patch + 1}`;
  const young = new Date(Date.now() - 3_600_000).toISOString();
  const entry = (pair) =>
    `  ${pair.startsWith("@") ? `'${pair}'` : pair}:\n    resolution: {integrity: x}\n`;
  const lockOf = (...pairs) => `lockfileVersion: '9.0'\npackages:\n${pairs.map(entry).join("")}`;
  const exact = `${first.name}@${first.version}`;
  const answer = (known) => (name, _attempt, res) => {
    const time = name === first.name ? known : times[name];
    res.statusCode = time ? 200 : 404;
    res.end(JSON.stringify({ time }));
  };
  const both = { [first.version]: young, [next]: young };

  const alone = await run(t, lockOf(exact, "old-pkg@1.0.0"), answer(both));
  assert.equal(alone.status, 0, alone.out);
  assert.ok(
    alone.out.includes(`! ${exact}: under a day old, taken as the reviewed fix for GHSA-`),
    alone.out,
  );

  const near = await run(
    t,
    lockOf(exact, `${first.name}@${next}`, "young-pkg@2.0.0"),
    answer(both),
  );
  assert.equal(near.status, 1, near.out);
  assert.ok(near.out.includes(`✗ ${first.name}@${next}: released `), near.out);
  assert.match(near.out, /✗ young-pkg@2\.0\.0: released /);
  assert.ok(!near.out.includes(`✗ ${exact}`), near.out);

  const unread = await run(t, lockOf(exact), answer({ [next]: young }));
  assert.equal(unread.status, 1, unread.out);
  assert.match(unread.out, /its release time could not be read after 3 tries/);
});
