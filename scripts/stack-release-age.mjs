#!/usr/bin/env node
import { STACK_PROFILE } from "../packages/adapter-tanstack/src/stack.ts";
// The stack profile's exact pins against their release times on the npm registry (T2110): an app's
// install refuses a version released less than a day ago (pnpm 12's minimumReleaseAge default), so
// such a pin would stop every workspace. Run by CI when stack.ts changes, and by hand before a bump.
// Exit 1 names each pin that is too young or whose time could not be read (fail closed).
import { RELEASE_AGE_MS, youngPins } from "../packages/cli/src/advisories.ts";

const pins = {
  ...STACK_PROFILE.dependencies,
  ...STACK_PROFILE.markdown,
  ...STACK_PROFILE.fonts,
  ...STACK_PROFILE.devDependencies,
  ...STACK_PROFILE.overrides,
};
const released = Object.fromEntries(
  await Promise.all(
    Object.entries(pins).map(async ([name, version]) => {
      try {
        const res = await fetch(`https://registry.npmjs.org/${name}`, {
          signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) return [`${name}@${version}`, undefined];
        const doc = await res.json();
        return [`${name}@${version}`, doc?.time?.[version]];
      } catch {
        return [`${name}@${version}`, undefined];
      }
    }),
  ),
);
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
