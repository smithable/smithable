/**
 * The versions `smithable android` writes into a new Android project, built together. No package
 * manager or bot sees them, so scripts/stack-advisories.mjs holds them against their sources every
 * day (scripts/android-versions.mjs) and says when one is old. After a change here, build a project
 * the command writes (`gradle assembleDebug`). This file imports nothing, so the script runs it as
 * it is.
 */
export const ANDROID_VERSIONS = {
  /** The Gradle plugin says which Gradle it needs. */
  gradle: "9.9.4",
  gradlePlugin: "9.5.3",
  browserHelper: "2.8.0",
  /** Android 16, what Google Play asks of a new app since August 2026. It asks for more each year. */
  targetSdk: 36,
} as const;
