// The release-age check's reading of the registry (T2110, T2118, T4044), apart from the script that
// runs it so that a test can give it a clock: scripts/stack-release-age.mjs always passes Date.now().
import { setTimeout as pause } from "node:timers/promises";
import { releaseTime, youngPins } from "../packages/cli/src/advisories.ts";

const ATTEMPTS = 3;
const WORKERS = 6;
const RETRY_DELAY_MS = 250;
// A large package's answer holds every version it ever had: react's took 20 s on a bad line (T5784).
export const READ_LIMIT_MS = 90_000;

/** One attempt to read a package's release times, including the response body. */
async function registryTimes(name, registry, limitMs) {
  try {
    const res = await fetch(`${registry}/${name.replaceAll("/", "%2F")}`, {
      signal: AbortSignal.timeout(limitMs),
    });
    if (res.ok) return (await res.json())?.time;
    await res.body?.cancel();
  } catch {
    // A worker retries when the registry supplied no readable release time.
  }
}

/** Release times by "name@version", in a bounded pool that retries only unread times. */
async function releaseTimes(pairs, { registry, asOf, limitMs }) {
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
        const document = await registryTimes(name, registry, limitMs);
        missing = missing.filter((version) => {
          const time = document?.[version];
          if (!(releaseTime(time) <= asOf)) return true;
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

/**
 * The pairs (name, version) too young at `asOf` or whose time could not be read, against the registry
 * at `registry`. The clock and the registry are arguments: the check itself (stack-release-age.mjs)
 * passes Date.now() and its own registry, only a test passes another time or another `limitMs` for one answer. A "name@version" in
 * `exempt` may be young, never unread (youngPins).
 */
export async function ageFailures(pairs, { registry, asOf, exempt, limitMs = READ_LIMIT_MS }) {
  const released = await releaseTimes(pairs, { registry, asOf, limitMs });
  return pairs.flatMap(([name, version]) =>
    youngPins({ [name]: version }, released, asOf, exempt).map((line) =>
      Object.hasOwn(released, `${name}@${version}`)
        ? `${line} (too young)`
        : `${line} after ${ATTEMPTS} tries`,
    ),
  );
}
