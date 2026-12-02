#!/usr/bin/env node
// The stack profile's exact pins against their release times on the npm registry (T2110): an app's
// install refuses a version released less than a day ago (pnpm 12's minimumReleaseAge default), so
// such a pin would stop every workspace. Run by CI when stack.ts changes, and by hand before a bump.
// Exit 1 names each pin that is too young or whose time could not be read (fail closed).
// With --lock <pnpm-lock.yaml> it reads every version in that lockfile instead (T2118): what the pins
// pull in is installed too, and scripts/typecheck-app.sh passes it a generated app's lockfile.
// NPM_REGISTRY names another registry (the test's).
import { readFileSync } from "node:fs";
import { STACK_PROFILE } from "../packages/adapter-tanstack/src/stack.ts";
import { lockedVersions, RELEASE_AGE_MS, youngPins } from "../packages/cli/src/advisories.ts";

const registry = process.env.NPM_REGISTRY ?? "https://registry.npmjs.org";
const lockAt = process.argv.indexOf("--lock");
const lockFile = lockAt > 0 ? process.argv[lockAt + 1] : undefined;
if (lockAt > 0 && !lockFile) {
  console.error("stack-release-age: --lock needs a pnpm-lock.yaml");
  process.exit(2);
}

/** Release times by "name@version": each package's document is read once, a dozen at a time. */
async function releaseTimes(pairs) {
  const names = [...new Set(pairs.map(([name]) => name))];
  const times = new Map();
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const name = names[next++];
      try {
        const res = await fetch(`${registry}/${name.replaceAll("/", "%2F")}`, {
          signal: AbortSignal.timeout(30_000),
        });
        times.set(name, res.ok ? ((await res.json())?.time ?? {}) : undefined);
      } catch {
        times.set(name, undefined);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(12, names.length) }, worker));
  return Object.fromEntries(
    pairs.map(([name, version]) => [`${name}@${version}`, times.get(name)?.[version]]),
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
  const released = await releaseTimes(pairs);
  const young = pairs.flatMap(([name, version]) =>
    youngPins({ [name]: version }, released, Date.now()),
  );
  console.log(
    [
      `Lockfile: ${pairs.length} package versions, each at least ${RELEASE_AGE_MS / 3_600_000} h old?`,
      ...young.map((y) => `✗ ${y}`),
      young.length
        ? `\n${young.length} to deal with.`
        : "Every locked version is old enough for an install.",
    ].join("\n"),
  );
  process.exit(young.length ? 1 : 0);
}

const pins = {
  ...STACK_PROFILE.dependencies,
  ...STACK_PROFILE.markdown,
  ...STACK_PROFILE.fonts,
  ...STACK_PROFILE.devDependencies,
  ...STACK_PROFILE.overrides,
};
const released = await releaseTimes(Object.entries(pins));
const young = youngPins(pins, released, Date.now());
console.log(
  [
    `Stack profile ${STACK_PROFILE.id}: ${Object.keys(pins).length} pins, each at least ${RELEASE_AGE_MS / 3_600_000} h old?`,
    ...young.map((y) => `✗ ${y}`),
    young.length
      ? `\n${young.length} to deal with: keep the earlier version until the release is a day old.`
      : "Every exact pin is old enough for an app's install.",
  ].join("\n"),
);
process.exit(young.length ? 1 : 0);
