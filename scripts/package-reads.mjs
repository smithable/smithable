#!/usr/bin/env node
// Which package updates in a change need a read before it merges, and whether each read is recorded
// (docs/development.md, "Updating packages"). It compares the stack profile's pins and the engine's
// pnpm-lock.yaml with a base commit. Every release that is new in the change must be a day old, but
// for stack.ts's RELEASE_AGE_EXCEPTIONS. Of those releases, a package that runs in a server or is
// sensitive needs a read of its diff, recorded in scripts/package-reads.json for exactly that release;
// an exception needs the change's other releases and lockfile read too. The others need none.
// What a pin pulls into a generated app is in no lockfile here: scripts/typecheck-app.sh reads its age.
//   node scripts/package-reads.mjs [--base <commit>]   the base is where the branch left origin/main
// NPM_REGISTRY names another registry (the test's). The clock is always Date.now().
// Exit 1 names each release that is too young, unread or wrongly recorded (fail closed); 2 is usage.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RELEASE_AGE_EXCEPTIONS, STACK_PROFILE } from "../packages/adapter-tanstack/src/stack.ts";
import { compareVersions, exceptionProblems } from "../packages/cli/src/advisories.ts";
import { ageFailures } from "./release-age-registry.mjs";

const { parseAllDocuments } = createRequire(
  new URL("../packages/core/package.json", import.meta.url),
)("yaml");

/** A lockfile's groups of dependencies that no server runs: tools, and pnpm itself. */
const TOOLS = ["devDependencies", "packageManagerDependencies"];
/** Workspace packages whose dependencies are bundled for a browser. Any other one runs in Node, with what it links to. */
const BROWSER = ["apps/studio", "apps/theme-lab", "packages/look-editor"];
/**
 * Pins of a generated app that no server runs: its fonts, types and test tools. Every other one does,
 * its development dependencies too: Studio's preview serves the app with vite's dev server, after the
 * router's tool and tsx, and the hosted service runs that for every project.
 */
const APP_TOOLS = /^(@fontsource(-variable)?\/.+|@types\/.+|@playwright\/test|typescript|vitest)$/;
/** Development dependencies that are sensitive: drizzle-kit makes the migrations and is in the image. */
const SENSITIVE = ["drizzle-kit"];
/**
 * Scanners whose result for one exact release can be looked up, by name: each is asked for the release
 * ({ name, version, integrity }) and answers why it does not clear it, or nothing when it does. None
 * yet: npm scans what is published and shows nothing for a single release (2026-12-22). A green check
 * of ours, a signature or a build's provenance is no scan.
 */
const SCANNERS = {};

/** Whether a server runs a dependency of a workspace package, which is `bundled` when a browser runs it. */
const runsInServer = (bundled, group, name) =>
  SENSITIVE.includes(name) || (!TOOLS.includes(group) && !bundled);

/** A lockfile key without its peers. A patch of ours is dropped too: it is this repository's code, reviewed there. */
const bare = (key) => key.replace(/\(.*$/, "");
const idOf = (key) => {
  const at = key.lastIndexOf("@");
  return { name: key.slice(0, at), version: key.slice(at + 1) };
};

/** An importer's groups of dependencies; its other fields (dependenciesMeta) name no version. */
const groupsOf = (importer) =>
  Object.entries(importer ?? {}).filter(([group]) => /dependencies$/i.test(group));

/** The workspace packages that run in Node: all but the browser's, and each one that such a package links to. */
function nodePackages(importers) {
  const found = new Set(Object.keys(importers).filter((path) => !BROWSER.includes(path)));
  // The set grows while it is read, so links are followed to their end.
  for (const path of found)
    for (const [group, entries] of groupsOf(importers[path]))
      for (const { version } of TOOLS.includes(group) ? [] : Object.values(entries))
        if (version.startsWith("link:")) {
          const target = posix.join(path, version.slice(5));
          if (!(target in importers))
            throw new Error(
              `the lockfile cannot be read: ${path} links to ${target}, no workspace package`,
            );
          found.add(target);
        }
  return found;
}

/**
 * The packages one override touches, every release of them (one read too many rather than too few):
 * "parent@1>name@>=2" names the last one, split where pnpm splits it (a ">" after a space, "|" or "@"
 * belongs to a range), and "npm:other@3" puts another in its place.
 */
function overriddenNames([selector, value]) {
  const name = (text) => text.replace(/(?<=.)@.*$/, "");
  const target = name(selector.split(/(?<=[^ |@])>/).at(-1));
  return value.startsWith("npm:") ? [target, name(value.slice(4))] : [target];
}

/** A pnpm lockfile's releases, as "name@version" with the hash of each file and whether a server runs it. */
export function lockedReleases(text) {
  const releases = new Map();
  for (const document of parseAllDocuments(text)) {
    if (document.errors.length)
      throw new Error(`the lockfile cannot be read: ${document.errors[0]}`);
    const lock = document.toJS() ?? {};
    const { importers = {}, packages = {}, snapshots = {}, overrides = {} } = lock;
    if (lock.settings?.excludeLinksFromLockfile)
      throw new Error(
        "the lockfile leaves out links between our packages (excludeLinksFromLockfile)",
      );
    const overridden = Object.entries(overrides).flatMap(overriddenNames);
    const key = (name, version) =>
      `${name}@${version}` in snapshots ? `${name}@${version}` : version;
    const inNode = nodePackages(importers);
    const queue = Object.entries(importers).flatMap(([importer, groups]) =>
      groupsOf(groups).flatMap(([group, entries]) =>
        Object.entries(entries)
          .map(([name, { version }]) => key(name, version))
          // By the package itself: an alias (npm:) carries another name.
          .filter((at) => runsInServer(!inNode.has(importer), group, idOf(bare(at)).name)),
      ),
    );
    // A sensitive package counts wherever it is, also where only a tool pulls it in.
    queue.push(...Object.keys(snapshots).filter((at) => SENSITIVE.includes(idOf(bare(at)).name)));
    const server = new Set();
    for (const at of queue) {
      if (server.has(at) || at.startsWith("link:")) continue; // link: see nodePackages
      if (!(at in snapshots)) throw new Error(`the lockfile cannot be read: it has no ${at}`);
      server.add(at);
      const { dependencies, optionalDependencies } = snapshots[at] ?? {};
      for (const [name, version] of Object.entries({ ...dependencies, ...optionalDependencies })) {
        // Here a link is from the root, and nodePackages has not seen it.
        if (version.startsWith("link:") && !inNode.has(posix.normalize(version.slice(5))))
          throw new Error(`the lockfile cannot be read: ${at} links to ${version.slice(5)}`);
        queue.push(key(name, version));
      }
    }
    const names = new Set([...server].map(bare));
    for (const [id, { resolution }] of Object.entries(packages)) {
      // A file from elsewhere than the registry: its source stands in for the hash, and no record matches it.
      const elsewhere = !resolution?.integrity || Object.keys(resolution).length > 1;
      const integrity = elsewhere ? JSON.stringify(resolution) : resolution.integrity;
      const known = releases.get(id);
      if (known && known.integrity !== integrity)
        throw new Error(`the lockfile has two files for ${id}`);
      const server = names.has(id) || overridden.includes(idOf(id).name) || known?.server === true;
      releases.set(id, { integrity, server });
    }
  }
  return releases;
}

/**
 * The release a new one follows in `releases`: the nearest older one, else the newest, else none. For
 * one a server runs, only what a server ran before counts: the rest was never read.
 */
function before(releases, { name, version }, server) {
  const known = [...releases]
    .filter(([, release]) => release.server || !server)
    .map(([id]) => idOf(id))
    .filter((r) => r.name === name && r.version !== version)
    .map((r) => r.version)
    .sort((a, b) => compareVersions(b, a) ?? 0);
  return known.find((v) => (compareVersions(v, version) ?? 0) < 0) ?? known[0] ?? null;
}

/** Several sources as one (the pins, the lockfile): a release in two of them is one release. */
export function merged(...sources) {
  const all = new Map();
  for (const [id, { integrity, server }] of sources.flatMap((source) => [...source])) {
    const known = all.get(id);
    all.set(id, { integrity: known?.integrity ?? integrity, server: known?.server || server });
  }
  return all;
}

/**
 * The profile's exact pins, each with whether a server runs it. The overrides are security fixes: always
 * read. Every group of packages in the profile counts, so that a new one is not left out.
 */
export const pinnedReleases = (profile) =>
  merged(
    ...Object.entries(profile)
      .filter(
        ([group, pins]) =>
          group !== "advisories" && typeof pins === "object" && !Array.isArray(pins),
      )
      .map(([group, pins]) =>
        Object.entries(pins).map(([name, version]) => [
          `${name}@${version}`,
          { server: group === "overrides" || !APP_TOOLS.test(name) },
        ]),
      ),
  );

/**
 * The releases that `head` has and `base` has not, that a server runs only now, or whose file changed:
 * each with the release it follows and whether it is one of the fixes taken early (`exceptions`).
 */
export function newReleases(base, head, exceptions) {
  return [...head].flatMap(([id, { integrity, server }]) => {
    const old = base.get(id);
    // A pin alone has no hash to compare, but it means the registry's file.
    const replaced =
      old?.integrity && integrity
        ? old.integrity !== integrity
        : Boolean(old && (old.integrity ?? integrity)?.startsWith("{"));
    if (old && !replaced && (old.server || !server)) return [];
    const { name, version } = idOf(id);
    const early = exceptions.some((e) => e.name === name && e.version === version);
    const from = before(base, { name, version }, server);
    return [{ id, name, version, from, integrity, server, replaced, early }];
  });
}

/**
 * The releases whose hash is new in the lockfile and not the one the registry publishes, a line each:
 * what is read is the registry's file, so it must be what is installed. `published` reads that hash.
 * A file from another address is named even when the base had it: a pin of the same release means another file.
 */
export async function otherFiles(base, head, published) {
  const lines = [];
  for (const [id, { integrity }] of head) {
    const known = base.get(id)?.integrity === integrity && !integrity?.startsWith("{");
    if (!integrity || known) continue;
    const file = await published(idOf(id));
    if (file !== integrity)
      lines.push(
        `${id}: ${file ? "the lockfile has another file than the registry" : "the registry's hash of its file could not be read"}`,
      );
  }
  return lines;
}

/**
 * What the read of a fix taken early covers besides its package: both whole lockfiles and every release
 * new in the change. When any of them changes, so does this value, and the read is due again.
 */
export const changeHash = (releases, ...lockfiles) =>
  `sha256-${createHash("sha256")
    .update(JSON.stringify([lockfiles, releases.map((r) => [r.id, r.integrity ?? null]).sort()]))
    .digest("base64")}`;

/** Why `record` does not stand for the read of `release`, or nothing when it does. */
export async function recordProblem(release, record, { scanners = SCANNERS, change } = {}) {
  if (!record) return "no read of this release is recorded";
  if (!/^sha\d+-/.test(release.integrity ?? "")) return "the hash of its file could not be read";
  if (record.integrity !== release.integrity) return "its record is of a file with another hash";
  if (record.scan !== undefined) {
    if (release.early) return "a security fix taken early is read, whatever scanned it";
    if (!Object.hasOwn(scanners, record.scan))
      return `${record.scan} is no scanner whose result can be looked up`;
    try {
      const { name, version, integrity } = release;
      return await scanners[record.scan]({ name, version, integrity });
    } catch {
      return `${record.scan}'s result for it could not be read`;
    }
  }
  if (record.from !== release.from)
    return `its record is of the diff from ${record.from ?? "nothing"}, and this change comes from ${release.from ?? "nothing"}`;
  if (!/^T\d+$/.test(record.task ?? "")) return "its record names no task";
  if (release.early && record.change !== change)
    return "its record is not of this change's lockfile and releases";
}

/** The report's lines and how many of them fail. `ages` are the lines of releases that are too young or unread. */
export async function readReport(releases, records, ages, options) {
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
      same.length > 1 ? "it is recorded more than once" : await recordProblem(r, same[0], options);
    lines.push(
      problem
        ? `✗ ${step}: ${why}, and ${problem}. File: ${r.integrity ?? "unknown"}${r.early ? ` Change: ${options?.change}` : ""}`
        : `- ${step}: ${why}, ${same[0].scan ? `scanned by ${same[0].scan}` : `read (${same[0].task})`}`,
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
  const lockfiles = [git("show", `${base}:pnpm-lock.yaml`), readFileSync("pnpm-lock.yaml", "utf8")];
  const [then, now] = lockfiles.map(lockedReleases);
  const old = merged(pinnedReleases(profile), then);
  const head = merged(pinnedReleases(STACK_PROFILE), now);
  const releases = newReleases(old, head, unsound.length ? [] : RELEASE_AGE_EXCEPTIONS);
  const registry = process.env.NPM_REGISTRY ?? "https://registry.npmjs.org";
  for (const r of releases)
    if (r.server || r.early) r.integrity ??= await registryIntegrity(r, registry);
  const other = await otherFiles(old, head, (r) => registryIntegrity(r, registry));
  const ages = await ageFailures(
    releases.map(({ name, version }) => [name, version]),
    {
      registry,
      asOf: Date.now(),
      exempt: new Set(releases.filter((r) => r.early).map((r) => r.id)),
    },
  );
  const records = JSON.parse(readFileSync(new URL("package-reads.json", import.meta.url), "utf8"));
  const change = changeHash(releases, ...lockfiles);
  const { lines, failed } = await readReport(releases, records, [...unsound, ...other, ...ages], {
    change,
  });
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
