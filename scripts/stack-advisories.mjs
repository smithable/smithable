#!/usr/bin/env node
// The stack profile's pins against their packages' own advisory lists on GitHub
// (packages/cli/src/advisories.ts): the databases the scanners read list a new hole days later.
// Run every day by .github/workflows/stack-advisories.yml, and by hand before a release.
// Exit 1 when a pinned version has a published hole or a list could not be read. It also names
// the pins with a newer patch release, for the weekly bump (exit 0 for those).
// The versions smithable android writes are held against their sources too (android-versions.mjs):
// exit 1 when Google Play asks for a higher target SDK, or what it asks could not be read.
// GITHUB_TOKEN (any token) lifts GitHub's sixty calls an hour. Node runs the .ts files as they are.
import { fileURLToPath } from "node:url";
import { STACK_PROFILE } from "../packages/adapter-tanstack/src/stack.ts";
import {
  affected,
  newerPatch,
  RELEASE_AGE_MS,
  readAdvisories,
  youngPins,
} from "../packages/cli/src/advisories.ts";
import { androidReport } from "./android-versions.mjs";

export async function stackReport(
  pins,
  accepted,
  read,
  { fetch: lookup = fetch, now = Date.now() } = {},
) {
  const versions = new Map(Object.entries(pins).map(([name, version]) => [name, [version]]));
  const findings = affected(
    versions,
    read.advisories.filter((a) => !(a.id in accepted)),
  );
  const lines = [
    ...findings.map((f) => `✗ ${f}`),
    ...(findings.length
      ? [`A fixed pin can be taken once the release is ${RELEASE_AGE_MS / 3_600_000} h old.`]
      : []),
    ...read.unread.map((u) => `✗ ${u}: its list could not be read, so it was not checked`),
    ...read.advisories
      .filter((a) => a.id in accepted)
      .flatMap((a) =>
        affected(versions, [a]).map((f) => `accepted, since ${accepted[a.id]}: ${f.split(";")[0]}`),
      ),
  ];

  // The full npm document includes release times, which the install-only document omits.
  const behind = await Promise.all(
    Object.entries(pins).map(async ([name, version]) => {
      try {
        const response = await lookup(`https://registry.npmjs.org/${name}`, {
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) {
          await response.body?.cancel();
          return `release times for ${name} could not be read`;
        }
        const doc = await response.json();
        if (!doc?.time) return `release times for ${name} could not be read`;
        const eligible = Object.keys(doc.versions ?? {}).filter(
          (candidate) =>
            !youngPins(
              { [name]: candidate },
              { [`${name}@${candidate}`]: doc.time[candidate] },
              now,
            ).length,
        );
        const newer = newerPatch(version, eligible);
        return newer ? `behind: ${name} ${version}, ${newer} is out` : undefined;
      } catch {
        return `release times for ${name} could not be read`;
      }
    }),
  );
  return {
    lines: [...lines, ...behind.filter(Boolean).sort()],
    failed: findings.length + read.unread.length,
  };
}

/** Every pin of the profile, pnpm itself too: an app's lockfile names it, so the scanners read it. */
export function profilePins() {
  const [manager, version] = STACK_PROFILE.packageManager.split("@");
  return {
    [manager]: version.split("+")[0],
    ...STACK_PROFILE.dependencies,
    ...STACK_PROFILE.markdown,
    ...STACK_PROFILE.fonts,
    ...STACK_PROFILE.devDependencies,
    ...STACK_PROFILE.overrides,
  };
}

async function main() {
  const pins = profilePins();
  const read = await readAdvisories(pins, {
    token: process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN,
  });
  const { lines, failed } = await stackReport(pins, STACK_PROFILE.advisories, read);
  console.log(
    [
      `Stack profile ${STACK_PROFILE.id}: ${Object.keys(pins).length} pins against ${read.advisories.length} published advisories.`,
      ...lines,
    ].join("\n"),
  );
  console.log(
    failed
      ? `\n${failed} to deal with: move the pin to the fixed version (stack.ts), through the gate.`
      : "\nNo pinned version has a published hole.",
  );
  const android = await androidReport();
  console.log(
    ["\nThe versions smithable android writes:", ...android.lines].join("\n") +
      (android.lines.length ? "" : " none is old."),
  );
  process.exitCode = failed || android.failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
