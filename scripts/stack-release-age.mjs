#!/usr/bin/env node
// The stack profile's exact pins against their release times on the npm registry (T2110): an app's
// install refuses a version released less than a day ago (pnpm 12's minimumReleaseAge default), so
// such a pin would stop every workspace. Run by CI when stack.ts changes, and by hand before a bump.
// Exit 1 names each pin that is too young or whose time could not be read (fail closed).
// With --lock <pnpm-lock.yaml> it reads every version in that lockfile instead (T2118): what the pins
// pull in is installed too, and scripts/typecheck-app.sh passes it a generated app's lockfile.
// NPM_REGISTRY names another registry (the test's); only with it, STACK_RELEASE_AGE_NOW (an ISO time)
// sets the clock, so that the tests can stand on the boundary: the real check always reads Date.now().
import { readFileSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { STACK_PROFILE } from "../packages/adapter-tanstack/src/stack.ts";
import { lockedVersions, RELEASE_AGE_MS, youngPins } from "../packages/cli/src/advisories.ts";

const ATTEMPTS = 3;
const WORKERS = 6;
const RETRY_DELAY_MS = 250;
const registry = process.env.NPM_REGISTRY ?? "https://registry.npmjs.org";
const clock = process.env.NPM_REGISTRY
  ? Date.parse(process.env.STACK_RELEASE_AGE_NOW ?? "")
  : Number.NaN;
const asOf = Number.isNaN(clock) ? Date.now() : clock;
const lockAt = process.argv.indexOf("--lock");
const lockFile = lockAt > 0 ? process.argv[lockAt + 1] : undefined;
if (lockAt > 0 && !lockFile) {
  console.error("stack-release-age: --lock needs a pnpm-lock.yaml");
  process.exit(2);
}

/** One attempt to read a package's release times, including the response body. */
async function registryTimes(name) {
  try {
    const res = await fetch(`${registry}/${name.replaceAll("/", "%2F")}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) return (await res.json())?.time;
    await res.body?.cancel();
  } catch {
    // A worker retries when the registry supplied no readable release time.
  }
}

/** Release times by "name@version", in a bounded pool that retries only unread times. */
async function releaseTimes(pairs) {
  const versionsByName = new Map();
  for (const [name, version] of pairs) {
    const versions = versionsByName.get(name) ?? [];
    versions.push(version);
    versionsByName.set(name, versions);
  }
  const packages = versionsByName.entries();
  const times = new Map();
  const worker = async () => {
    for (const [name, versions] of packages) {
      let missing = versions;
      for (let attempt = 1; attempt <= ATTEMPTS && missing.length; attempt++) {
        const document = await registryTimes(name);
        missing = missing.filter((version) => {
          const time = document?.[version];
          if (
            typeof time !== "string" ||
            !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(time) ||
            !(Date.parse(time) <= asOf)
          )
            return true;
          // Keep the first readable timestamp, even if a different version needs another try.
          times.set(`${name}@${version}`, time);
          return false;
        });
        if (missing.length && attempt < ATTEMPTS) await pause(attempt * RETRY_DELAY_MS);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(WORKERS, versionsByName.size) }, worker));
  return Object.fromEntries(times);
}

async function ageFailures(pairs) {
  const released = await releaseTimes(pairs);
  return pairs.flatMap(([name, version]) =>
    youngPins({ [name]: version }, released, asOf).map((line) =>
      Object.hasOwn(released, `${name}@${version}`)
        ? `${line} (too young)`
        : `${line} after ${ATTEMPTS} tries`,
    ),
  );
}

if (lockFile) {
  const pairs = [...lockedVersions(readFileSync(lockFile, "utf8"))].flatMap(([name, versions]) =>
    versions.map((version) => [name, version]),
  );
  if (pairs.length === 0) {
    console.error(`${lockFile}: no locked versions were read.`);
    process.exit(1);
  }
  const failures = await ageFailures(pairs);
  console.log(
    [
      `Lockfile: ${pairs.length} package versions, each at least ${RELEASE_AGE_MS / 3_600_000} h old?`,
      ...failures.map((y) => `✗ ${y}`),
      failures.length
        ? `\n${failures.length} to deal with.`
        : "Every locked version is old enough for an install.",
    ].join("\n"),
  );
  process.exit(failures.length ? 1 : 0);
}

const pins = {
  ...STACK_PROFILE.dependencies,
  ...STACK_PROFILE.markdown,
  ...STACK_PROFILE.fonts,
  ...STACK_PROFILE.devDependencies,
  ...STACK_PROFILE.overrides,
};
const failures = await ageFailures(Object.entries(pins));
console.log(
  [
    `Stack profile ${STACK_PROFILE.id}: ${Object.keys(pins).length} pins, each at least ${RELEASE_AGE_MS / 3_600_000} h old?`,
    ...failures.map((y) => `✗ ${y}`),
    failures.length
      ? `\n${failures.length} to deal with: keep the earlier version until the release is a day old.`
      : "Every exact pin is old enough for an app's install.",
  ].join("\n"),
);
process.exit(failures.length ? 1 : 0);
