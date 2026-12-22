#!/usr/bin/env node
// Which package updates in a change need a read before it merges, and whether each read is recorded
// (docs/development.md, "Updating packages"). It compares the stack profile's pins and the engine's
// pnpm-lock.yaml with a base commit. Every release that is new in the change must be a day old, but
// for stack.ts's RELEASE_AGE_EXCEPTIONS. Of those releases, a package that runs in a server or is
// sensitive needs a read of its diff, recorded in scripts/package-reads.json for exactly that release;
// an exception needs the lockfile's diff read too. The others need none.
// What a pin pulls into a generated app is in no lockfile here: scripts/typecheck-app.sh reads its age.
//   node scripts/package-reads.mjs [--base <commit>]   the base is where the branch left origin/main
// NPM_REGISTRY names another registry (the test's). The clock is always Date.now().
// Exit 1 names each release that is too young, unread or wrongly recorded (fail closed); 2 is usage.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RELEASE_AGE_EXCEPTIONS, STACK_PROFILE } from "../packages/adapter-tanstack/src/stack.ts";
import { compareVersions, exceptionProblems } from "../packages/cli/src/advisories.ts";
import { ageFailures } from "./release-age-registry.mjs";

const { parseAllDocuments } = createRequire(
  new URL("../packages/core/package.json", import.meta.url),
)("yaml");

/** Groups of a lockfile's or the profile's dependencies that no server runs: tools, and pnpm itself. */
const TOOLS = ["devDependencies", "packageManagerDependencies"];
/** Workspace packages whose dependencies are bundled for a browser. Any other one runs in Node. */
const BROWSER = ["apps/studio", "apps/theme-lab", "packages/look-editor"];
/** Dependencies of a generated app that only its build runs, or that hold no code. */
const BUILD_ONLY = /^(@tailwindcss\/vite|tailwindcss|@fontsource(-variable)?\/.+)$/;
/** Development dependencies that are sensitive: drizzle-kit makes the migrations and is in the image. */
const SENSITIVE = ["drizzle-kit"];
/**
 * Scanners whose result for one exact release anyone can confirm, by name, each with the address of
 * that result. None yet: npm scans packages when they are published and says nothing of a single
 * release (2026-12-22), and a green check of ours, a signature or a build's provenance is no scan.
 */
const SCANNERS = {};

const runsInServer = (importer, group, name) =>
  SENSITIVE.includes(name) ||
  (!TOOLS.includes(group) && !BROWSER.includes(importer) && !BUILD_ONLY.test(name));

const bare = (key) => key.replace(/\(.*$/, "");
const idOf = (key) => {
  const at = key.lastIndexOf("@");
  return { name: key.slice(0, at), version: key.slice(at + 1) };
};

/** A pnpm lockfile's releases, as "name@version" with the hash of each file and whether a server runs it. */
export function lockedReleases(text) {
  const releases = new Map();
  for (const document of parseAllDocuments(text)) {
    if (document.errors.length)
      throw new Error(`the lockfile cannot be read: ${document.errors[0]}`);
    const { importers = {}, packages = {}, snapshots = {} } = document.toJS() ?? {};
    const key = (name, version) =>
      `${name}@${version}` in snapshots ? `${name}@${version}` : version;
    const queue = Object.entries(importers).flatMap(([importer, groups]) =>
      Object.entries(groups).flatMap(([group, entries]) =>
        Object.entries(entries)
          .filter(([name]) => runsInServer(importer, group, name))
          .map(([name, { version }]) => key(name, version)),
      ),
    );
    const server = new Set();
    for (const at of queue) {
      if (server.has(at) || !(at in snapshots)) continue;
      server.add(at);
      const { dependencies, optionalDependencies } = snapshots[at] ?? {};
      for (const [name, version] of Object.entries({ ...dependencies, ...optionalDependencies }))
        queue.push(key(name, version));
    }
    const names = new Set([...server].map(bare));
    for (const [id, { resolution }] of Object.entries(packages))
      releases.set(id, { integrity: resolution?.integrity, server: names.has(id) });
  }
  return releases;
}

/** The profile's exact pins, each with whether a server runs it. The overrides are security fixes: always read. */
export const pinnedReleases = (profile) =>
  new Map(
    ["dependencies", "markdown", "fonts", "devDependencies", "overrides"].flatMap((group) =>
      Object.entries(profile[group] ?? {}).map(([name, version]) => [
        `${name}@${version}`,
        { server: runsInServer("a generated app", group, name) },
      ]),
    ),
  );

/** The release a new one follows in `releases`: the nearest older one, else the newest, else none. */
function before(releases, { name, version }) {
  const known = [...releases.keys()]
    .map(idOf)
    .filter((r) => r.name === name)
    .map((r) => r.version)
    .sort((a, b) => compareVersions(b, a) ?? 0);
  return known.find((v) => (compareVersions(v, version) ?? 0) < 0) ?? known[0] ?? null;
}

/**
 * The releases that `head` has and `base` has not, over the same sources (the pins, the lockfile):
 * where each comes from (the oldest, when the sources differ), and why it needs a read, if it does.
 */
export function newReleases(base, head, exceptions) {
  const found = new Map();
  head.forEach((releases, source) => {
    for (const [id, { integrity, server }] of releases) {
      const old = base[source].get(id);
      if (old && old.integrity === integrity) continue;
      const release = idOf(id);
      const known = found.get(id) ?? { id, ...release, from: null, server: false };
      const from = before(base[source], release);
      if (from && (!known.from || (compareVersions(from, known.from) ?? 0) < 0)) known.from = from;
      known.integrity ??= integrity;
      known.server ||= server;
      known.replaced ||= Boolean(old);
      known.early = exceptions.some(
        (e) => e.name === release.name && e.version === release.version,
      );
      found.set(id, known);
    }
  });
  return [...found.values()];
}

/** Why `record` does not stand for the read of `release`, or nothing when it does. */
export function recordProblem(release, record, { scanners = SCANNERS, now = Date.now() } = {}) {
  if (!record) return "no read of this release is recorded";
  if (!release.integrity) return "the hash of its file could not be read";
  if (record.integrity !== release.integrity) return "its record is of a file with another hash";
  if (record.scan) {
    const { scanner, url, finished } = record.scan;
    if (release.early) return "a security fix taken early is read, whatever scanned it";
    if (!Object.hasOwn(scanners, scanner))
      return `${scanner} is no scanner whose result can be confirmed`;
    if (url !== scanners[scanner](release.name, release.version))
      return `its scan is not ${scanner}'s result for this release`;
    if (!(Date.parse(finished) <= now)) return "its scan names no time at which it finished";
    return undefined;
  }
  if (record.from !== release.from)
    return `its record is of the diff from ${record.from ?? "nothing"}, and this change comes from ${release.from ?? "nothing"}`;
  if (!/^T\d+$/.test(record.task ?? "")) return "its record names no task";
  const wanted = release.early ? ["package", "lockfile"] : ["package"];
  const missing = wanted.filter((what) => !record.read?.includes(what));
  return missing.length
    ? `its record does not say the ${missing.join(" and the ")} diff was read`
    : undefined;
}

/** The report's lines and how many of them fail. `ages` are the lines of releases that are too young or unread. */
export function readReport(releases, records, ages, options) {
  const lines = ages.map((line) => `✗ ${line}`);
  for (const r of releases) {
    const step = `${r.id} (${r.from ? `from ${r.from}` : "new"})`;
    if (r.replaced) lines.push(`✗ ${step}: the same release now has a file with another hash`);
    if (!r.server && !r.early) {
      lines.push(`- ${step}: needs no read`);
      continue;
    }
    const why = r.early ? "a security fix taken early" : "runs in a server or is sensitive";
    const same = records.filter((record) => record.name === r.name && record.version === r.version);
    const problem =
      same.length > 1 ? "it is recorded more than once" : recordProblem(r, same[0], options);
    lines.push(
      problem
        ? `✗ ${step}: ${why}, and ${problem}. File: ${r.integrity ?? "unknown"}`
        : `- ${step}: ${why}, ${same[0].scan ? `scanned by ${same[0].scan.scanner}` : `read (${same[0].task})`}`,
    );
  }
  for (const { name, version } of records)
    if (!releases.some((r) => r.name === name && r.version === version))
      lines.push(`- ${name}@${version}: not new in this change, so its record can go`);
  return { lines, failed: lines.filter((line) => line.startsWith("✗")).length };
}

/** The hash the registry gives for one release's file: a pin is in no lockfile here. */
async function registryIntegrity({ name, version }, registry) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`${registry}/${name.replaceAll("/", "%2F")}/${version}`, {
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return (await response.json())?.dist?.integrity;
      await response.body?.cancel();
    } catch {
      // Tried again; a hash that stays unread fails the release.
    }
  }
}

async function main(args) {
  if (args.length && (args[0] !== "--base" || !args[1] || args.length > 2)) {
    console.error("usage: package-reads.mjs [--base <commit>]");
    return 2;
  }
  const git = (...rest) => execFileSync("git", rest, { encoding: "utf8", maxBuffer: 1 << 28 });
  const base = args[1] ?? git("merge-base", "origin/main", "HEAD").trim();
  const dir = mkdtempSync(join(tmpdir(), "package-reads-"));
  let profile;
  try {
    const file = join(dir, "stack.mts");
    writeFileSync(file, git("show", `${base}:packages/adapter-tanstack/src/stack.ts`));
    profile = (await import(pathToFileURL(file).href)).STACK_PROFILE;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const pins = Object.fromEntries(
    [...pinnedReleases(STACK_PROFILE).keys()].map((id) => Object.values(idOf(id))),
  );
  const unsound = exceptionProblems(RELEASE_AGE_EXCEPTIONS, pins);
  const releases = newReleases(
    [pinnedReleases(profile), lockedReleases(git("show", `${base}:pnpm-lock.yaml`))],
    [pinnedReleases(STACK_PROFILE), lockedReleases(readFileSync("pnpm-lock.yaml", "utf8"))],
    unsound.length ? [] : RELEASE_AGE_EXCEPTIONS,
  );
  const registry = process.env.NPM_REGISTRY ?? "https://registry.npmjs.org";
  for (const r of releases)
    if (r.server || r.early) r.integrity ??= await registryIntegrity(r, registry);
  const ages = await ageFailures(
    releases.map(({ name, version }) => [name, version]),
    {
      registry,
      asOf: Date.now(),
      exempt: new Set(releases.filter((r) => r.early).map((r) => r.id)),
    },
  );
  const records = JSON.parse(readFileSync(new URL("package-reads.json", import.meta.url), "utf8"));
  const { lines, failed } = readReport(releases, records, [...unsound, ...ages]);
  console.log(
    [
      `Releases new since ${base.slice(0, 12)}: ${releases.length}`,
      ...lines,
      failed
        ? `\n${failed} to deal with: docs/development.md, "Updating packages".`
        : "Every new release is old enough, and every read it needs is recorded.",
    ].join("\n"),
  );
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exit(await main(process.argv.slice(2)));
