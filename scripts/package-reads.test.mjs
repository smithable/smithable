import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  lockedReleases,
  newReleases,
  pinnedReleases,
  readReport,
  recordProblem,
} from "./package-reads.mjs";

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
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
  newReleases([lockedReleases(lock(base))], [lockedReleases(lock(head))], exceptions);
const record = (id, from, more = { read: ["package"], task: "T4540" }) => {
  const [name, version] = id.split("@");
  return { name, from, version, integrity: `sha512-${id}`, ...more };
};
const failures = (releases, records = [], ages = [], options = {}) =>
  readReport(releases, records, ages, { now: NOW, ...options }).lines.filter((l) =>
    l.startsWith("✗"),
  );

test("a mixed lockfile: what a server runs, however deep, needs a read; Studio's packages and tools need none", () => {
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
  const { lines } = readReport(releases, [record("api@1.0.1", "1.0.0")], [], { now: NOW });
  assert.match(
    lines[0],
    /^- api@1\.0\.1 \(from 1\.0\.0\): runs in a server or is sensitive, read \(T4540\)$/,
  );
  assert.match(
    lines[1],
    /^✗ deep@2\.0\.2 .* no read of this release is recorded\. File: sha512-deep@2\.0\.2$/,
  );
  assert.deepEqual(lines.slice(2), [
    "- view@1.0.1 (from 1.0.0): needs no read",
    "- lint@1.1.0 (from 1.0.0): needs no read",
  ]);
  assert.deepEqual(changed({}), []);
});

test("a read counts for exactly one release, from the release this change leaves, and for its very file", () => {
  const releases = changed({ api: "1.0.2" });
  assert.deepEqual(failures(releases, [record("api@1.0.2", "1.0.0")]), []);
  for (const [records, why] of [
    [[record("api@1.0.1", "1.0.0")], /no read of this release/],
    [[record("api@1.0.2", "1.0.1")], /diff from 1\.0\.1, and this change comes from 1\.0\.0/],
    [[{ ...record("api@1.0.2", "1.0.0"), integrity: "sha512-other" }], /another hash/],
    [[record("api@1.0.2", "1.0.0", { read: ["package"] })], /names no task/],
    [
      [record("api@1.0.2", "1.0.0", { read: [], task: "T1" })],
      /does not say the package diff was read/,
    ],
    [[record("api@1.0.2", "1.0.0"), record("api@1.0.2", "1.0.0")], /more than once/],
  ])
    assert.match(failures(releases, records).join("\n"), why);
  const same = changed({ hash: { "lint@1.0.0": "sha512-swapped" } });
  assert.match(
    failures(same).join("\n"),
    /lint@1\.0\.0 .*: the same release now has a file with another hash/,
  );
});

test("a scan stands for the read only as an accepted scanner's finished result for that release", () => {
  const [release] = changed({ api: "1.0.1" });
  const scanners = { example: (name, version) => `https://scans.example/${name}/${version}` };
  const scan = (more) =>
    record("api@1.0.1", "1.0.0", {
      scan: {
        scanner: "example",
        url: "https://scans.example/api/1.0.1",
        finished: "2026-12-22T08:00:00.000Z",
        ...more,
      },
    });
  const problem = (made, options = { scanners, now: NOW }) => recordProblem(release, made, options);
  assert.equal(problem(scan()), undefined);
  assert.match(
    problem(scan({ url: "https://scans.example/api/1.0.0" })),
    /not example's result for this release/,
  );
  assert.match(
    problem(scan({ url: "https://github.com/smithable/smithable/actions/runs/1" })),
    /not example's result/,
  );
  assert.match(problem(scan({ finished: undefined })), /no time at which it finished/);
  assert.match(
    problem(scan({ finished: "2026-12-23T08:00:00.000Z" })),
    /no time at which it finished/,
  );
  assert.match(problem({ ...scan(), integrity: "sha512-other" }), /another hash/);
  for (const scanner of ["ci", "npm", "toString"])
    assert.match(problem(scan({ scanner })), /no scanner whose result can be confirmed/);
  // None is accepted as the check runs today.
  assert.match(problem(scan(), { now: NOW }), /no scanner whose result can be confirmed/);
});

test("a security fix taken early, deep in the tree: read with the lockfile, never waived, and only that release", () => {
  const releases = changed({ deep: "2.0.1", middle: "1.0.1" }, {}, [FIX]);
  const [middle, deep] = releases;
  assert.deepEqual(
    [middle.id, middle.early, deep.id, deep.early],
    ["middle@1.0.1", false, "deep@2.0.1", true],
  );
  assert.match(
    recordProblem(deep, record("deep@2.0.1", "2.0.0")),
    /does not say the lockfile diff was read/,
  );
  const scanners = { example: () => "u" };
  const scanned = record("deep@2.0.1", "2.0.0", {
    scan: { scanner: "example", url: "u", finished: "2026-12-22T08:00:00Z" },
  });
  assert.match(
    recordProblem(deep, scanned, { scanners, now: NOW }),
    /is read, whatever scanned it/,
  );
  const whole = record("deep@2.0.1", "2.0.0", { read: ["package", "lockfile"], task: "T1" });
  assert.equal(recordProblem(deep, whole), undefined);
  assert.match(failures(releases, [whole]).join("\n"), /^✗ middle@1\.0\.1 [^\n]*$/);
  // The next release of the same package is no exception.
  assert.equal(changed({ deep: "2.0.2" }, {}, [FIX])[0].early, false);
  // It is read even where no server runs it.
  const [tool] = changed({ lint: "1.0.1" }, {}, [{ ...FIX, name: "lint", version: "1.0.1" }]);
  assert.match(failures([tool]).join("\n"), /security fix taken early, and no read/);
});

test("the app's pins: runtime packages, drizzle-kit and overrides need a read; fonts, types and the build do not", () => {
  const base = {
    dependencies: { zod: "4.0.0", tailwindcss: "4.0.0" },
    markdown: { "react-markdown": "10.0.0" },
    fonts: { "@fontsource/bungee": "5.0.0" },
    devDependencies: { "drizzle-kit": "0.31.0", vite: "8.0.0" },
    overrides: { esbuild: "0.28.0" },
  };
  const head = JSON.parse(JSON.stringify(base).replaceAll(/\.0"/g, '.1"'));
  const releases = newReleases([pinnedReleases(base)], [pinnedReleases(head)], []);
  assert.deepEqual(
    releases.filter((r) => r.server).map((r) => r.name),
    ["zod", "react-markdown", "drizzle-kit", "esbuild"],
  );
  assert.equal(releases.length, 7);
  // A pin has no hash of its own: one that could not be read is no match for a record.
  assert.match(
    failures([releases[0]], [record("zod@4.0.1", "4.0.0")]).join("\n"),
    /hash of its file could not be read/,
  );
});

test("a release new in both the pins and the lockfile is read once, from the older of the two", () => {
  const pins = (zod) => pinnedReleases({ dependencies: { zod } });
  const locked = (version) =>
    new Map([[`zod@${version}`, { integrity: "sha512-z", server: false }]]);
  const [zod, ...more] = newReleases(
    [pins("4.6.7"), locked("4.6.5")],
    [pins("4.6.8"), locked("4.6.8")],
    [],
  );
  assert.deepEqual(
    [zod.from, zod.integrity, zod.server, more.length],
    ["4.6.5", "sha512-z", true, 0],
  );
});

test("too young fails whatever is recorded, and a record of nothing new is named, not failed", () => {
  const releases = changed({ api: "1.0.1" });
  const { lines, failed } = readReport(
    releases,
    [record("api@1.0.1", "1.0.0"), record("gone@1.0.0", null)],
    ["api@1.0.1: released an hour ago (too young)"],
    { now: NOW },
  );
  assert.equal(failed, 1);
  assert.match(lines.at(-1), /^- gone@1\.0\.0: not new in this change, so its record can go$/);
});

test("the script refuses wrong use and a commit it cannot read, and CI runs it", () => {
  const run = (...args) =>
    spawnSync("node", ["scripts/package-reads.mjs", ...args], { encoding: "utf8" });
  assert.equal(run("--head").status, 2);
  assert.notEqual(run("--base", "no-such-commit").status, 0);
  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  assert.ok(ci.includes("run: node scripts/package-reads.mjs --base HEAD^1\n"));
});
