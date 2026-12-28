import {
  kitSources,
  RELEASE_AGE_EXCEPTIONS,
  RELEASE_POLICY,
  STACK_PROFILE,
} from "@smithable/adapter-tanstack";
import { YamlEditor } from "@smithable/core";
import { describe, expect, it } from "vitest";
import { RELEASE_AGE_MS } from "./advisories.js";
import { reconcileWorkspace } from "./generate.js";

// T4044: pnpm 12's built-in day is not strict (it takes a younger version and writes an exception
// into the file), so every app says its release-age policy itself, and Smithable keeps it there.
const SETTINGS = [
  "minimumReleaseAge",
  "minimumReleaseAgeStrict",
  "minimumReleaseAgeIgnoreMissingTime",
];
const read = (text: string) =>
  Object.fromEntries(text.split("\n").map((l) => l.split(": ")) as [string, string][]);
const BASE = "allowBuilds:\n  better-sqlite3: true\n  esbuild: true\n";
// The reviewed exceptions (F714) as every app's file lists them, or nothing when there are none.
const EXEMPT = RELEASE_AGE_EXCEPTIONS.map(({ name, version }) => `${name}@${version}`);
const EXCLUDE = EXEMPT.length
  ? `minimumReleaseAgeExclude:\n${EXEMPT.map((pair) => `  - ${pair}\n`).join("")}`
  : "";
/** The file's exclusions are exactly the reviewed exceptions, in block form. */
const onlyExceptions = (text: string) => {
  // The parsed list is exactly the pairs, nothing after or before them; the text is the block form.
  expect(new YamlEditor(text).get(["minimumReleaseAgeExclude"])).toEqual(
    EXEMPT.length ? EXEMPT : undefined,
  );
  if (EXCLUDE) expect(text).toContain(EXCLUDE);
  expect(text.match(/Exclude/g) ?? []).toHaveLength(EXCLUDE ? 1 : 0);
};

describe("the release-age policy of a generated app", () => {
  it("is one day, strict, and fails on an age the registry does not say", () => {
    expect(RELEASE_POLICY).toEqual({
      minimumReleaseAge: 1440,
      minimumReleaseAgeStrict: true,
      minimumReleaseAgeIgnoreMissingTime: false,
    });
    expect(RELEASE_POLICY.minimumReleaseAge * 60_000).toBe(RELEASE_AGE_MS);
  });

  it("is in the scaffold file a new app gets, excluding the reviewed exceptions and nothing else", () => {
    const template = kitSources["pnpm-workspace.yaml"] ?? "";
    const lines = read(template.replace(/^#.*\n/gm, ""));
    expect(lines.minimumReleaseAge).toBe("1440");
    expect(lines.minimumReleaseAgeStrict).toBe("true");
    expect(lines.minimumReleaseAgeIgnoreMissingTime).toBe("false");
    onlyExceptions(template);
    expect(template).not.toMatch(/trustPolicy/);
    // An exact name@version each: no bare name, range or wildcard, which pnpm reads as every version.
    for (const pair of EXEMPT) expect(pair).toMatch(/^(@[^/@]+\/)?[^/@]+@\d+\.\d+\.\d+$/);
    // Reconciling the template adds only the profile's overrides, none of the policy again.
    const again = reconcileWorkspace(template);
    for (const setting of SETTINGS)
      expect(again.split("\n").filter((l) => l.startsWith(`${setting}:`))).toHaveLength(1);
    expect(again.slice(0, template.length)).toBe(template);
  });

  it("is written into an existing app's file, once, with the overrides, and then left as it is", () => {
    const first = reconcileWorkspace(BASE);
    expect(first).toContain("minimumReleaseAge: 1440\n");
    expect(first).toContain("minimumReleaseAgeStrict: true\n");
    expect(first).toContain("minimumReleaseAgeIgnoreMissingTime: false\n");
    for (const [name, version] of Object.entries(STACK_PROFILE.overrides))
      expect(first).toContain(`${name}: ${version}`);
    onlyExceptions(first);
    expect(reconcileWorkspace(first)).toBe(first);
  });

  it("brings a weaker value back, and writes no exclusion but the reviewed exceptions", () => {
    const weak = `${BASE}minimumReleaseAge: 60\nminimumReleaseAgeStrict: false\nminimumReleaseAgeIgnoreMissingTime: true\n`;
    const fixed = reconcileWorkspace(weak);
    expect(fixed).toContain("minimumReleaseAge: 1440\n");
    expect(fixed).toContain("minimumReleaseAgeStrict: true\n");
    expect(fixed).toContain("minimumReleaseAgeIgnoreMissingTime: false\n");
    onlyExceptions(fixed);
    onlyExceptions(reconcileWorkspace(BASE));
    expect(reconcileWorkspace(fixed)).toBe(fixed);
  });

  it("removes an old exclusion, pnpm's non-strict mode wrote one, and keeps everything else", () => {
    const own = `# ours\nallowBuilds:\n  esbuild: true # needed\npackages:\n  - tools/*\nminimumReleaseAgeExclude:\n  - left-pad@1.3.0\n  - "@scope/young@2.0.0"\ntrustPolicy: no-downgrade\n`;
    const out = reconcileWorkspace(own);
    onlyExceptions(out);
    expect(out).not.toContain("left-pad");
    expect(out).not.toContain("@scope/young");
    expect(out).toContain("# ours\n");
    expect(out).toContain("esbuild: true # needed");
    expect(out).toContain("packages:\n  - tools/*\n");
    expect(out).toContain("trustPolicy: no-downgrade");
    expect(out).toContain("minimumReleaseAgeStrict: true");
    expect(reconcileWorkspace(out)).toBe(out);
  });

  it("removes an exclusion written inline or last in the file, and stays the same on a second run", () => {
    const [first] = RELEASE_AGE_EXCEPTIONS;
    for (const own of [
      `${BASE}minimumReleaseAgeExclude: [a@1.0.0]\n`,
      `minimumReleaseAgeExclude:\n  - a@1.0.0\n${BASE}`,
      `${BASE}minimumReleaseAgeExclude: []\nminimumReleaseAge: 60\n`,
      // A bare name, a range, a nearby version or one more entry beside an exception is not kept.
      ...(first
        ? [
            `${BASE}minimumReleaseAgeExclude:\n  - ${first.name}\n`,
            `${BASE}minimumReleaseAgeExclude:\n  - ${first.name}@^${first.version}\n`,
            `${BASE}minimumReleaseAgeExclude: [${first.name}@0.0.1]\n`,
            // The same pairs written inline become the block form.
            `${BASE}minimumReleaseAgeExclude: [${EXEMPT.join(", ")}]\n`,
            // The pairs followed by a bare name, which pnpm reads as every version.
            `${BASE}${EXCLUDE}  - ${first.name}\n`,
            `${BASE}minimumReleaseAgeExclude:\n  - ${first.name}@${first.version}\n  - a@1.0.0\n`,
          ]
        : []),
    ]) {
      const out = reconcileWorkspace(own);
      onlyExceptions(out);
      expect(out, own).not.toMatch(/a@1\.0\.0|@\^|@0\.0\.1/);
      expect(out).toContain("minimumReleaseAge: 1440\n");
      expect(reconcileWorkspace(out)).toBe(out);
    }
  });
});
