import { kitSources, RELEASE_POLICY, STACK_PROFILE } from "@smithable/adapter-tanstack";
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

describe("the release-age policy of a generated app", () => {
  it("is one day, strict, and fails on an age the registry does not say", () => {
    expect(RELEASE_POLICY).toEqual({
      minimumReleaseAge: 1440,
      minimumReleaseAgeStrict: true,
      minimumReleaseAgeIgnoreMissingTime: false,
    });
    expect(RELEASE_POLICY.minimumReleaseAge * 60_000).toBe(RELEASE_AGE_MS);
  });

  it("is in the scaffold file a new app gets, with no exception or exclusion", () => {
    const template = kitSources["pnpm-workspace.yaml"] ?? "";
    const lines = read(template.replace(/^#.*\n/gm, ""));
    expect(lines.minimumReleaseAge).toBe("1440");
    expect(lines.minimumReleaseAgeStrict).toBe("true");
    expect(lines.minimumReleaseAgeIgnoreMissingTime).toBe("false");
    expect(template).not.toMatch(/Exclude|trustPolicy/);
    // Reconciling the template adds only the profile's overrides, none of the policy again.
    const again = reconcileWorkspace(template);
    for (const setting of SETTINGS)
      expect(again.split("\n").filter((l) => l.startsWith(`${setting}:`))).toHaveLength(1);
  });

  it("is written into an existing app's file, once, with the overrides, and then left as it is", () => {
    const first = reconcileWorkspace(BASE);
    expect(first).toContain("minimumReleaseAge: 1440\n");
    expect(first).toContain("minimumReleaseAgeStrict: true\n");
    expect(first).toContain("minimumReleaseAgeIgnoreMissingTime: false\n");
    for (const [name, version] of Object.entries(STACK_PROFILE.overrides))
      expect(first).toContain(`${name}: ${version}`);
    expect(reconcileWorkspace(first)).toBe(first);
  });

  it("brings a weaker value back, and writes no exception or exclusion of its own", () => {
    const weak = `${BASE}minimumReleaseAge: 60\nminimumReleaseAgeStrict: false\nminimumReleaseAgeIgnoreMissingTime: true\n`;
    const fixed = reconcileWorkspace(weak);
    expect(fixed).toContain("minimumReleaseAge: 1440\n");
    expect(fixed).toContain("minimumReleaseAgeStrict: true\n");
    expect(fixed).toContain("minimumReleaseAgeIgnoreMissingTime: false\n");
    expect(fixed).not.toMatch(/Exclude/);
    expect(reconcileWorkspace(BASE)).not.toMatch(/Exclude/);
    expect(reconcileWorkspace(fixed)).toBe(fixed);
  });

  it("removes an old exclusion, pnpm's non-strict mode wrote one, and keeps everything else", () => {
    const own = `# ours\nallowBuilds:\n  esbuild: true # needed\npackages:\n  - tools/*\nminimumReleaseAgeExclude:\n  - left-pad@1.3.0\n  - "@scope/young@2.0.0"\ntrustPolicy: no-downgrade\n`;
    const out = reconcileWorkspace(own);
    expect(out).not.toContain("minimumReleaseAgeExclude");
    expect(out).not.toContain("left-pad");
    expect(out).toContain("# ours\n");
    expect(out).toContain("esbuild: true # needed");
    expect(out).toContain("packages:\n  - tools/*\n");
    expect(out).toContain("trustPolicy: no-downgrade");
    expect(out).toContain("minimumReleaseAgeStrict: true");
    expect(reconcileWorkspace(out)).toBe(out);
  });

  it("removes an exclusion written inline or last in the file, and stays the same on a second run", () => {
    for (const own of [
      `${BASE}minimumReleaseAgeExclude: [a@1.0.0]\n`,
      `minimumReleaseAgeExclude:\n  - a@1.0.0\n${BASE}`,
      `${BASE}minimumReleaseAgeExclude: []\nminimumReleaseAge: 60\n`,
    ]) {
      const out = reconcileWorkspace(own);
      expect(out).not.toMatch(/Exclude/);
      expect(out).toContain("minimumReleaseAge: 1440\n");
      expect(reconcileWorkspace(out)).toBe(out);
    }
  });
});
