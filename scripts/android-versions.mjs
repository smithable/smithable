// The versions `smithable android` writes (packages/cli/src/android-versions.ts) against where each
// is published, for scripts/stack-advisories.mjs. A target SDK below what Google Play asks fails, and
// so does a page that no longer says it: a check that reads nothing must not look like a good one.
// A newer stable Gradle, plugin or browser helper is only named, for the weekly bump.
import { setTimeout as sleep } from "node:timers/promises";
import { compareVersions } from "../packages/cli/src/advisories.ts";
import { ANDROID_VERSIONS } from "../packages/cli/src/android-versions.ts";

const FILE = "packages/cli/src/android-versions.ts";
const MAVEN = "https://dl.google.com/dl/android/maven2/com";
export const SOURCES = {
  gradle: "https://services.gradle.org/versions/current",
  gradlePlugin: `${MAVEN}/android/application/com.android.application.gradle.plugin/maven-metadata.xml`,
  browserHelper: `${MAVEN}/google/androidbrowserhelper/androidbrowserhelper/maven-metadata.xml`,
  targetSdk: "https://developer.android.com/google/play/requirements/target-sdk?hl=en",
};
const NAMES = {
  gradle: "Gradle",
  gradlePlugin: "the Android Gradle plugin",
  browserHelper: "androidbrowserhelper",
};
const ATTEMPTS = 3;

/** The newest stable version a source names: no alpha, beta or release candidate. */
const newest = (versions) =>
  versions
    .filter((version) => /^\d+(\.\d+)+$/.test(version))
    .sort(compareVersions)
    .at(-1);

const READ = {
  gradle: (text) => newest([JSON.parse(text).version]),
  gradlePlugin: (text) => newest([...text.matchAll(/<version>([^<]+)</g)].map((m) => m[1])),
  browserHelper: (text) => newest([...text.matchAll(/<version>([^<]+)</g)].map((m) => m[1])),
  // "New apps and app updates must target Android 16 (API level 36) or higher", once per deadline:
  // the highest, so next year's is known as soon as Google writes it there.
  targetSdk: (text) => {
    const said = text.replace(/<[^>]*>/g, " ").replace(/&nbsp;|\s+/g, " ");
    const levels = [
      ...said.matchAll(/new apps[^.]{0,80}?must target Android [\d.]+ ?\( ?API level (\d+)/gi),
    ].map((m) => Number(m[1]));
    return levels.length ? Math.max(...levels) : undefined;
  },
};

/** What a source says now, or undefined when it cannot be read or understood in three tries. */
async function published(key, lookup, retryMs) {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await lookup(SOURCES[key], { signal: AbortSignal.timeout(20_000) });
      const found = response.ok ? READ[key](await response.text()) : undefined;
      if (found) return found;
    } catch {
      // The next try, or unread.
    }
    if (attempt < ATTEMPTS) await sleep(attempt * retryMs);
  }
}

export async function androidReport(
  written = ANDROID_VERSIONS,
  { fetch: lookup = fetch, retryMs = 1000 } = {},
) {
  const [asked, ...latest] = await Promise.all(
    ["targetSdk", ...Object.keys(NAMES)].map((key) => published(key, lookup, retryMs)),
  );
  const failures = !asked
    ? [`✗ the target SDK Google Play asks for could not be read at ${SOURCES.targetSdk}`]
    : asked > written.targetSdk
      ? [
          `✗ Google Play asks new apps for target SDK ${asked}, smithable android writes ${written.targetSdk}: raise it in ${FILE}`,
        ]
      : [];
  const behind = Object.entries(NAMES).flatMap(([key, name], i) => {
    if (!latest[i]) return [`the newest version of ${name} could not be read at ${SOURCES[key]}`];
    return compareVersions(written[key], latest[i]) < 0
      ? [`behind: ${name} ${written[key]}, ${latest[i]} is out (${FILE})`]
      : [];
  });
  return { lines: [...failures, ...behind], failed: failures.length };
}
