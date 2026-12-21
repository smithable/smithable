#!/usr/bin/env node
// The stack profile's exact pins against their release times on the npm registry (T2110): an app's
// install refuses a version released less than a day ago (pnpm 12's minimumReleaseAge default), so
// such a pin would stop every workspace. Run by CI when stack.ts changes, and by hand before a bump.
// Exit 1 names each pin that is too young or whose time could not be read (fail closed).
// With --lock <pnpm-lock.yaml> it reads every version in that lockfile instead (T2118): what the pins
// pull in is installed too, and scripts/typecheck-app.sh passes it a generated app's lockfile.
// NPM_REGISTRY names another registry (the test's). The clock is always Date.now(): the reading of
// the registry and the boundary are in release-age-registry.mjs, where a test gives it a time.
// The one way past the day is stack.ts's RELEASE_AGE_EXCEPTIONS (F714): exactly those name@version
// pairs, each a pin of the profile and a published advisory's fix, are taken young and named in the
// output; a list that is not sound fails the check before anything is read.
import { readFileSync } from "node:fs";
import { RELEASE_AGE_EXCEPTIONS, STACK_PROFILE } from "../packages/adapter-tanstack/src/stack.ts";
import {
  exceptionProblems,
  lockedVersions,
  RELEASE_AGE_MS,
} from "../packages/cli/src/advisories.ts";
import { ageFailures } from "./release-age-registry.mjs";

const registry = process.env.NPM_REGISTRY ?? "https://registry.npmjs.org";
const asOf = Date.now();
const lockAt = process.argv.indexOf("--lock");
const lockFile = lockAt > 0 ? process.argv[lockAt + 1] : undefined;
if (lockAt > 0 && !lockFile) {
  console.error("stack-release-age: --lock needs a pnpm-lock.yaml");
  process.exit(2);
}

const pins = {
  ...STACK_PROFILE.dependencies,
  ...STACK_PROFILE.markdown,
  ...STACK_PROFILE.fonts,
  ...STACK_PROFILE.devDependencies,
  ...STACK_PROFILE.overrides,
};
const problems = exceptionProblems(RELEASE_AGE_EXCEPTIONS, pins);
if (problems.length) {
  console.error(
    ["stack.ts RELEASE_AGE_EXCEPTIONS cannot be used:", ...problems.map((p) => `✗ ${p}`)].join(
      "\n",
    ),
  );
  process.exit(1);
}
const exempt = new Set(RELEASE_AGE_EXCEPTIONS.map(({ name, version }) => `${name}@${version}`));

/**
 * A line for each exception among `pairs`: taken young as a reviewed fix, old enough now, or with no
 * time read (the check itself fails on that one).
 */
async function exempted(pairs) {
  const listed = pairs.filter(([name, version]) => exempt.has(`${name}@${version}`));
  const lines = await ageFailures(listed, { registry, asOf });
  const ids = (keep) => lines.filter(keep).map((line) => line.slice(0, line.indexOf(": ")));
  const young = ids((line) => line.endsWith("(too young)"));
  const unread = ids((line) => !line.endsWith("(too young)"));
  return RELEASE_AGE_EXCEPTIONS.filter(({ name, version }) =>
    listed.some(([n, v]) => n === name && v === version),
  ).map(({ name, version, advisories, task }) =>
    young.includes(`${name}@${version}`)
      ? `! ${name}@${version}: under a day old, taken as the reviewed fix for ${advisories.join(", ")} (${task})`
      : unread.includes(`${name}@${version}`)
        ? `! ${name}@${version}: listed as an exception (${task}), but its release time could not be read`
        : `- ${name}@${version}: a day old now, so its entry in RELEASE_AGE_EXCEPTIONS can go`,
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
  const failures = await ageFailures(pairs, { registry, asOf, exempt });
  console.log(
    [
      `Lockfile: ${pairs.length} package versions, each at least ${RELEASE_AGE_MS / 3_600_000} h old?`,
      ...(await exempted(pairs)),
      ...failures.map((y) => `✗ ${y}`),
      failures.length
        ? `\n${failures.length} to deal with.`
        : "Every locked version is old enough for an install.",
    ].join("\n"),
  );
  process.exit(failures.length ? 1 : 0);
}

const failures = await ageFailures(Object.entries(pins), { registry, asOf, exempt });
console.log(
  [
    `Stack profile ${STACK_PROFILE.id}: ${Object.keys(pins).length} pins, each at least ${RELEASE_AGE_MS / 3_600_000} h old?`,
    ...(await exempted(Object.entries(pins))),
    ...failures.map((y) => `✗ ${y}`),
    failures.length
      ? `\n${failures.length} to deal with: keep the earlier version until the release is a day old.`
      : "Every exact pin is old enough for an app's install.",
  ].join("\n"),
);
process.exit(failures.length ? 1 : 0);
