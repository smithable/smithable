import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { STACK_PROFILE } from "../packages/adapter-tanstack/src/stack.ts";
import {
  changeHash,
  lockedReleases,
  merged,
  newReleases,
  otherFiles,
  pinnedReleases,
  readReport,
  recordProblem,
} from "./package-reads.mjs";

const FIX = { name: "deep", version: "2.0.1", advisories: ["GHSA-88gx-fmgj-xx9h"], task: "T1" };

/**
 * A lockfile in pnpm's form, its own packages in a document of their own: the server package "api"
 * takes "deep" through "middle", Studio takes "view", and the root has the tool "lint".
 */
const lock = ({
  api = "1.0.0",
  middle = "1.0.0",
  deep = "2.0.0",
  view = "1.0.0",
  lint = "1.0.0",
  hash = {},
} = {}) => {
  const releases = { api, middle, deep, view, lint };
  const ids = Object.entries(releases).map(([name, version]) => `${name}@${version}`);
  return `---
lockfileVersion: '9.0'
importers:
  .:
    packageManagerDependencies:
      pnpm: {specifier: 12.6.0, version: 12.6.0}
packages:
  pnpm@12.6.0:
    resolution: {integrity: sha512-pnpm}
snapshots:
  pnpm@12.6.0: {}
---
lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      lint: {specifier: ${lint}, version: ${lint}}
  packages/cli:
    dependencies:
      api: {specifier: ${api}, version: ${api}(peer@1.0.0)}
      '@smithable/core': {specifier: 'workspace:*', version: link:../core}
  packages/core: {}
  apps/studio:
    dependencies:
      view: {specifier: ${view}, version: ${view}}
packages:
${ids.map((id) => `  ${id}:\n    resolution: {integrity: ${hash[id] ?? `sha512-${id}`}}`).join("\n")}
snapshots:
  api@${api}(peer@1.0.0):
    dependencies: {middle: ${middle}}
  middle@${middle}:
    optionalDependencies: {deep: ${deep}}
  deep@${deep}: {}
  view@${view}: {}
  lint@${lint}: {}
`;
};
const changed = (head, base = {}, exceptions = []) =>
  newReleases(lockedReleases(lock(base)), lockedReleases(lock(head)), exceptions);
const record = (id, from, more = { task: "T4540" }) => {
  const [name, version] = id.split("@");
  return { name, from, version, integrity: `sha512-${id}`, ...more };
};
const failures = async (releases, records = [], options = {}) =>
  (await readReport(releases, records, [], options)).lines
    .filter((line) => line.startsWith("✗"))
    .join("\n");

test("a mixed lockfile: what a server runs, however deep, needs a read; Studio's packages and tools need none", async () => {
  const releases = changed({ api: "1.0.1", deep: "2.0.2", view: "1.0.1", lint: "1.1.0" });
  assert.deepEqual(
    releases.map((r) => [r.id, r.from, r.server]),
    [
      ["api@1.0.1", "1.0.0", true],
      ["deep@2.0.2", "2.0.0", true],
      ["view@1.0.1", "1.0.0", false],
      ["lint@1.1.0", "1.0.0", false],
    ],
  );
  const { lines } = await readReport(releases, [record("api@1.0.1", "1.0.0")], []);
  assert.deepEqual(lines, [
    "- api@1.0.1 (from 1.0.0): runs in a server or is sensitive, read (T4540)",
    "✗ deep@2.0.2 (from 2.0.0): runs in a server or is sensitive, and no read of this release is recorded. File: sha512-deep@2.0.2",
    "- view@1.0.1 (from 1.0.0): needs no read",
    "- lint@1.1.0 (from 1.0.0): needs no read",
  ]);
  assert.deepEqual(changed({}), []);
});

const of = (entries) =>
  new Map(entries.map(([id, server]) => [id, { integrity: `sha512-${id}`, server }]));

test("what a server runs only now is read whole, and an upgrade from what a server ran, not from Studio's or a tool's", () => {
  const [moved] = newReleases(of([["zod@4.0.0", false]]), of([["zod@4.0.0", true]]), []);
  assert.deepEqual([moved.id, moved.from, moved.replaced], ["zod@4.0.0", null, false]);
  const base = of([
    ["foo@1.0.0", true],
    ["foo@1.9.0", false],
  ]);
  assert.equal(newReleases(base, of([["foo@2.0.0", true]]), [])[0].from, "1.0.0");
  assert.equal(newReleases(base, of([["foo@2.0.0", false]]), [])[0].from, "1.9.0");
  // The other way round, a server no longer running it, is nothing to read.
  assert.deepEqual(newReleases(of([["zod@4.0.0", true]]), of([["zod@4.0.0", false]]), []), []);
});

test("a browser package that a server's package links to, however far, counts as run by a server", () => {
  const linked = (group) =>
    lock()
      .replace("version: link:../core}", "version: link:../look-editor}")
      .replace(
        "  apps/studio:\n",
        `  packages/look-editor:\n    ${group}:\n      s: {specifier: 'workspace:*', version: link:../../apps/studio}\n  apps/studio:\n`,
      );
  const view = (text) => lockedReleases(text).get("view@1.0.0").server;
  assert.equal(view(linked("dependencies")), true);
  assert.equal(view(linked("devDependencies")), false);
  assert.equal(view(lock()), false);
  // One that cannot be followed is refused, from a package of ours or from the registry's.
  assert.throws(() => view(lock().replace("link:../core", "link:../../vendor")), /links to vendor/);
  const peer = (path) => lock().replace("{middle: 1.0.0}", `{middle: 1.0.0, ours: 'link:${path}'}`);
  assert.throws(() => view(peer("vendor")), /links to vendor/);
  assert.equal(view(peer("packages/core")), false);
  const without = lock().replace(
    /^importers:/gm,
    "settings: {excludeLinksFromLockfile: true}\nimporters:",
  );
  assert.throws(() => view(without), /excludeLinksFromLockfile/);
  const injected = "  packages/cli:\n    dependenciesMeta: {'@smithable/core': {injected: true}}\n";
  assert.equal(view(lock().replace("  packages/cli:\n", injected)), false);
});

test("a lockfile's other forms: an alias by its own name, a release in two documents, and one that cannot be read", () => {
  const alias = lock()
    .replace(
      "      lint: {specifier: 1.0.0, version: 1.0.0}",
      "      lint: {specifier: 'npm:drizzle-kit@0.31.1', version: drizzle-kit@0.31.1}",
    )
    .replaceAll("  lint@1.0.0:", "  drizzle-kit@0.31.1:");
  assert.equal(lockedReleases(alias).get("drizzle-kit@0.31.1").server, true);
  const pulledIn = lock()
    .replace(
      "  lint@1.0.0: {}",
      "  lint@1.0.0:\n    dependencies: {drizzle-kit: 0.31.1}\n  drizzle-kit@0.31.1: {}",
    )
    .replace(
      "packages:\n  api",
      "packages:\n  drizzle-kit@0.31.1:\n    resolution: {integrity: sha512-d}\n  api",
    );
  assert.equal(lockedReleases(pulledIn).get("drizzle-kit@0.31.1").server, true);
  assert.equal(lockedReleases(pulledIn).get("lint@1.0.0").server, false);
  const tool = lock()
    .split("\n---\n")[1]
    .replace("  packages/cli:\n    dependencies:", "  packages/cli:\n    devDependencies:");
  assert.equal(lockedReleases(tool).get("api@1.0.0").server, false);
  assert.equal(lockedReleases(`${lock()}---\n${tool}`).get("api@1.0.0").server, true);
  assert.throws(
    () =>
      lockedReleases(
        lock().replace("  middle@1.0.0:\n    optional", "  other@1.0.0:\n    optional"),
      ),
    /it has no 1\.0\.0/,
  );
});

test("an override in the lockfile and a pin in two groups need a read; two files for one release stop the check", () => {
  for (const [key, value] of [
    ["lint", "1.0.0"],
    ["view>lint", "1.0.0"],
    ["lint@1", "1.0.0"],
    ["'@s/view@1>lint@^1.0.0'", "1.0.0"],
    ["'lint@>=1.0.0'", "1.0.0"],
    ["'view@1 || >=2>lint@<1 || >1'", "1.0.0"],
    ["other", "npm:lint@1.0.0"],
  ]) {
    const overridden = `${lock()}overrides:\n  ${key}: ${value}\n`;
    const releases = lockedReleases(overridden);
    assert.equal(releases.get("lint@1.0.0").server, true, key);
    assert.equal(releases.get("view@1.0.0").server, false, key);
  }
  const both = pinnedReleases({
    dependencies: { zod: "4.0.0" },
    devDependencies: { zod: "4.0.0" },
  });
  assert.equal(both.get("zod@4.0.0").server, true);
  const [, second] = lock({ hash: { "api@1.0.0": "sha512-other" } }).split("\n---\n");
  assert.throws(() => lockedReleases(`${lock()}---\n${second}`), /two files for api@1\.0\.0/);
});

test("a read counts for exactly one release, from the release this change leaves, and for its very file", async () => {
  const releases = changed({ api: "1.0.2" });
  assert.equal(await failures(releases, [record("api@1.0.2", "1.0.0")]), "");
  for (const [records, why] of [
    [[record("api@1.0.1", "1.0.0")], /no read of this release/],
    [[record("api@1.0.2", "1.0.1")], /diff from 1\.0\.1, and this change comes from 1\.0\.0/],
    [[{ ...record("api@1.0.2", "1.0.0"), integrity: "sha512-other" }], /another hash/],
    [[record("api@1.0.2", "1.0.0", {})], /names no task/],
    [[record("api@1.0.2", "1.0.0"), record("api@1.0.2", "1.0.0")], /more than once/],
  ])
    assert.match(await failures(releases, records), why);
  const swapped = changed({ hash: { "lint@1.0.0": "sha512-swapped" } });
  assert.match(
    await failures(swapped),
    /^✗ lint@1\.0\.0 .*: the same release now has a file with another hash$/,
  );
  // A file from elsewhere has no hash, so nothing can be recorded for it.
  const [elsewhere] = newReleases(
    new Map(),
    lockedReleases(
      lock().replace("{integrity: sha512-api@1.0.0}", "{tarball: 'https://example.com/a.tgz'}"),
    ),
    [],
  ).filter((r) => r.name === "api");
  assert.match(
    await recordProblem(elsewhere, {
      ...record("api@1.0.0", null),
      integrity: elsewhere.integrity,
    }),
    /hash of its file could not be read/,
  );
});

test("a scan stands for the read only when an accepted scanner itself clears that very release", async () => {
  const [release] = changed({ api: "1.0.1" });
  const asked = [];
  const scanners = {
    example: async (r) => {
      asked.push(r);
      return r.version === "1.0.1" ? undefined : "it has no result for this release";
    },
    down: async () => {
      throw new Error("503");
    },
  };
  const scan = (name, more) => record("api@1.0.1", "1.0.0", { scan: name, ...more });
  assert.equal(await recordProblem(release, scan("example"), { scanners }), undefined);
  assert.deepEqual(asked, [{ name: "api", version: "1.0.1", integrity: "sha512-api@1.0.1" }]);
  const [next] = changed({ api: "1.0.2" });
  assert.match(
    await recordProblem(next, record("api@1.0.2", "1.0.0", { scan: "example" }), { scanners }),
    /no result for this release/,
  );
  assert.match(
    await recordProblem(release, scan("down"), { scanners }),
    /down's result for it could not be read/,
  );
  assert.match(
    await recordProblem(release, scan("example", { integrity: "sha512-other" }), { scanners }),
    /another hash/,
  );
  for (const name of ["ci", "toString", "", null])
    assert.match(
      await recordProblem(release, scan(name), { scanners }),
      /is no scanner whose result can be looked up/,
    );
  // None is accepted as the check runs today.
  assert.match(await recordProblem(release, scan("npm")), /is no scanner/);
});

test("a security fix taken early, deep in the tree: bound to its lockfile change, never waived, and only that release", async () => {
  const releases = changed({ deep: "2.0.1", middle: "1.0.1" }, {}, [FIX]);
  const [middle, deep] = releases;
  assert.deepEqual([middle.id, middle.early], ["middle@1.0.1", false]);
  assert.deepEqual([deep.id, deep.early], ["deep@2.0.1", true]);
  const locks = [lock(), lock({ deep: "2.0.1", middle: "1.0.1" })];
  const change = changeHash(releases, ...locks);
  const fix = record("deep@2.0.1", "2.0.0", { task: "T1", change });
  assert.equal(await recordProblem(deep, fix, { change }), undefined);
  assert.match(
    await recordProblem(deep, record("deep@2.0.1", "2.0.0"), { change }),
    /not of this change's lockfile/,
  );
  // Another lockfile before or after, or another release beside it, and the read is due again.
  assert.equal(changeHash([deep, middle], ...locks), change);
  assert.notEqual(changeHash(releases, locks[0], `${locks[1]}\n`), change);
  assert.notEqual(changeHash(releases, locks[1], locks[1]), change);
  assert.notEqual(changeHash([deep], ...locks), change);
  const scanners = { example: async () => undefined };
  assert.match(
    await recordProblem(deep, { ...fix, scan: "example" }, { scanners, change }),
    /is read, whatever scanned it/,
  );
  assert.match(await failures(releases, [fix], { change }), /^✗ middle@1\.0\.1 [^\n]*$/);
  // The next release of the same package is no exception, and a tool's early fix is read too.
  assert.equal(changed({ deep: "2.0.2" }, {}, [FIX])[0].early, false);
  const [tool] = changed({ lint: "1.0.1" }, {}, [{ ...FIX, name: "lint", version: "1.0.1" }]);
  assert.match(
    await failures([tool], [], { change: "sha256-x" }),
    /security fix taken early, and no read[^\n]* Change: sha256-x$/,
  );
});

test("the app's pins: all that a process runs, its tools too, and every override need a read; fonts and types do not", async () => {
  const base = {
    dependencies: { zod: "4.0.0", tailwindcss: "4.0.0" },
    markdown: { "react-markdown": "10.0.0" },
    fonts: { "@fontsource/bungee": "5.0.0" },
    devDependencies: {
      "drizzle-kit": "0.31.0",
      vite: "8.0.0",
      vitest: "5.0.0",
      "@types/node": "26.0.0",
    },
    overrides: { esbuild: "0.28.0", "@tailwindcss/vite": "4.0.0" },
  };
  const head = JSON.parse(JSON.stringify(base).replaceAll(/\.0"/g, '.1"'));
  // A group the script has not heard of counts too; what is no group of packages does not.
  const more = pinnedReleases({
    id: "x",
    optionalDependencies: { sharp: "0.34.5" },
    retiredOverrides: ["a>b"],
    advisories: { "GHSA-1": "a reason" },
  });
  assert.deepEqual([...more], [["sharp@0.34.5", { integrity: undefined, server: true }]]);
  const releases = newReleases(pinnedReleases(base), pinnedReleases(head), []);
  assert.deepEqual(
    releases.filter((r) => r.server).map((r) => r.name),
    [
      "zod",
      "tailwindcss",
      "react-markdown",
      "drizzle-kit",
      "vite",
      "vitest",
      "esbuild",
      "@tailwindcss/vite",
    ],
  );
  assert.equal(releases.length, 10);
  // Of the real profile, what the host runs: vite with its configuration's plugins for the preview, before
  // it the router's tool and tsx, and the type check and the tests of a publish.
  const pins = [...pinnedReleases(STACK_PROFILE)];
  const read = pins.filter(([, r]) => r.server).map(([id]) => id.replace(/@[^@]*$/, ""));
  for (const name of [
    "vite",
    "@vitejs/plugin-react",
    "@tailwindcss/vite",
    "tailwindcss",
    "@tanstack/react-start",
    "@tanstack/router-cli",
    "tsx",
    "typescript",
    "vitest",
    "@playwright/test",
  ])
    assert.ok(read.includes(name), name);
  assert.match(
    await failures([releases[0]], [record("zod@4.0.1", "4.0.0")]),
    /hash of its file could not be read/,
  );
});

test("a release in both the pins and the lockfile is one release, with the lockfile's hash", () => {
  const pins = (zod) => pinnedReleases({ dependencies: { zod } });
  const base = merged(pins("4.6.7"), of([["zod@4.6.5", false]]));
  const [zod, ...more] = newReleases(base, merged(pins("4.6.8"), of([["zod@4.6.8", false]])), []);
  assert.deepEqual([zod.from, zod.integrity, zod.server], ["4.6.7", "sha512-zod@4.6.8", true]);
  assert.equal(more.length, 0);
  // The pinned release from another address is not the one the apps' servers run.
  const mirror = `{integrity: sha512-m, tarball: 'https://mirror.example/api.tgz'}`;
  const api = newReleases(
    pinnedReleases({ dependencies: { api: "1.0.0" } }),
    lockedReleases(lock().replace("{integrity: sha512-api@1.0.0}", mirror)),
    [],
  ).find((r) => r.name === "api");
  assert.deepEqual([api.id, api.replaced], ["api@1.0.0", true]);
  // Nor is the pin's file the one the engine took from another address.
  const [back] = newReleases(
    lockedReleases(lock().replace("{integrity: sha512-api@1.0.0}", mirror)),
    pinnedReleases({ dependencies: { api: "1.0.0" } }),
    [],
  );
  assert.deepEqual([back.id, back.replaced], ["api@1.0.0", true]);
  // Taking into the engine what the apps' servers already run brings nothing new.
  assert.deepEqual(newReleases(base, merged(pins("4.6.7"), of([["zod@4.6.7", true]])), []), []);
});

test("a hash new in the lockfile is the registry's, also where the base had only the pin", async () => {
  const base = merged(
    pinnedReleases({ dependencies: { zod: "4.0.0" } }),
    of([["old@1.0.0", true]]),
  );
  const head = merged(
    base,
    of([
      ["zod@4.0.0", true],
      ["new@1.0.0", false],
    ]),
  );
  const asked = [];
  const published = (answer) => async (r) => {
    asked.push(`${r.name}@${r.version}`);
    return answer(r);
  };
  assert.deepEqual(
    await otherFiles(
      base,
      head,
      published((r) => `sha512-${r.name}@${r.version}`),
    ),
    [],
  );
  assert.deepEqual(asked, ["zod@4.0.0", "new@1.0.0"]);
  assert.deepEqual(
    await otherFiles(
      base,
      head,
      published((r) => (r.name === "zod" ? "sha512-x" : undefined)),
    ),
    [
      "zod@4.0.0: the lockfile has another file than the registry",
      "new@1.0.0: the registry's hash of its file could not be read",
    ],
  );
  // From another address it is named although the base had it, beside a new pin of the same release too.
  const mirror = `{integrity: sha512-m, tarball: 'https://mirror.example/api.tgz'}`;
  const locked = lockedReleases(lock().replace("{integrity: sha512-api@1.0.0}", mirror));
  const pinned = merged(pinnedReleases({ dependencies: { api: "1.0.0" } }), locked);
  assert.deepEqual(
    await otherFiles(
      locked,
      pinned,
      published((r) => `sha512-${r.name}@${r.version}`),
    ),
    ["api@1.0.0: the lockfile has another file than the registry"],
  );
});

test("too young fails whatever is recorded, and a record of nothing new is named, not failed", async () => {
  const { lines, failed } = await readReport(
    changed({ api: "1.0.1" }),
    [record("api@1.0.1", "1.0.0"), record("gone@1.0.0", null)],
    ["api@1.0.1: released an hour ago (too young)"],
  );
  assert.equal(failed, 1);
  assert.equal(lines.at(-1), "- gone@1.0.0: not new in this change, so its record can go");
});

test("the script refuses wrong use and a commit it cannot read, and CI runs it", () => {
  const run = (...args) =>
    spawnSync("node", ["scripts/package-reads.mjs", ...args], { encoding: "utf8" });
  assert.equal(run("--head").status, 2);
  assert.notEqual(run("--base", "no-such-commit").status, 0);
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.ok(ci.includes("run: node scripts/package-reads.mjs --base HEAD^1\n"));
});
