import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { ANDROID_VERSIONS } from "./android-versions.js";

const script = fileURLToPath(new URL("../../../scripts/android-versions.mjs", import.meta.url));
const { androidReport, SOURCES } = await import(script);

const maven = (...versions: string[]) =>
  `<metadata><versioning><latest>${versions.at(-1)}</latest><versions>${versions.map((v) => `<version>${v}</version>`).join("\n")}</versions></versioning></metadata>`;
const asks = (android: number, level: number) =>
  `<li>New apps and app updates <b>must target Android&nbsp;${android}\n (API level ${level})</b> or higher to be submitted to Google Play; except for Wear OS apps, which must target Android 99 (API level 99) or higher.</li>`;

const written = { gradle: "9.9.4", gradlePlugin: "9.5.3", browserHelper: "2.8.0", targetSdk: 36 };
const current: Record<string, string> = {
  gradle: JSON.stringify({ version: "9.9.4" }),
  gradlePlugin: maven("9.5.3", "9.10.0-rc01"),
  browserHelper: maven("2.7.4", "2.8.0"),
  targetSdk: asks(16, 36),
};

/** The report when the sources say this; undefined is a source that does not answer. */
async function report(says: Record<string, string | undefined>) {
  const pages = { ...current, ...says };
  const calls: string[] = [];
  const fetch = async (url: string) => {
    const key = Object.keys(SOURCES).find((k) => SOURCES[k] === url) as string;
    calls.push(key);
    const page = pages[key];
    return page === undefined ? new Response("", { status: 503 }) : new Response(page);
  };
  return { ...(await androidReport(written, { fetch, retryMs: 0 })), calls };
}

test("versions that are the newest stable ones, and a target SDK Google Play takes, say nothing", async () => {
  expect(await report({})).toMatchObject({ lines: [], failed: 0 });
});

test("a target SDK below what Google Play asks fails, from the day a later deadline is on its page", async () => {
  const { lines, failed } = await report({ targetSdk: asks(16, 36) + asks(17, 37) });
  expect(failed).toBe(1);
  expect(lines).toEqual([
    "✗ Google Play asks new apps for target SDK 37, smithable android writes 36: raise it in packages/cli/src/android-versions.ts",
  ]);
});

test("a page of Google Play's that cannot be read, or no longer says it, fails after three tries", async () => {
  for (const page of [undefined, "<p>Target a recent API level.</p>"]) {
    const { lines, failed, calls } = await report({ targetSdk: page });
    expect(failed).toBe(1);
    expect(lines[0]).toContain("could not be read");
    expect(calls.filter((key: string) => key === "targetSdk")).toHaveLength(3);
  }
});

test("a newer stable version is named, and an unread source is, without failing", async () => {
  const { lines, failed } = await report({
    gradle: JSON.stringify({ version: "10.0" }),
    gradlePlugin: maven("9.5.3", "9.10.0", "9.9.1", "9.11.0-alpha01"),
    browserHelper: undefined,
  });
  expect(failed).toBe(0);
  expect(lines).toEqual([
    "behind: Gradle 9.9.4, 10.0 is out (packages/cli/src/android-versions.ts)",
    "behind: the Android Gradle plugin 9.5.3, 9.10.0 is out (packages/cli/src/android-versions.ts)",
    `the newest version of androidbrowserhelper could not be read at ${SOURCES.browserHelper}`,
  ]);
});

test("the versions written are in the form the check compares", () => {
  const { targetSdk, ...versions } = ANDROID_VERSIONS;
  expect(targetSdk).toBeGreaterThanOrEqual(36);
  for (const version of Object.values(versions)) expect(version).toMatch(/^\d+(\.\d+)+$/);
});
