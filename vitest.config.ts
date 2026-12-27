import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.tsx",
      // The kit's own tests, which every generated app that has the file runs too.
      "packages/adapter-tanstack/templates/src/kit/*.test.ts",
      // The scripts' tests that need the build; the others are in package.json's lint.
      "scripts/bench-smith-talks.test.mjs",
      "scripts/booking-search.test.mjs",
      "scripts/option-sheet.test.mjs",
      "scripts/smith-cases.test.mjs",
    ],
    exclude: [
      ...configDefaults.exclude,
      // Needs an app's database and mail: packages/cli/src/kit-contact-runtime.test.ts runs it.
      "packages/adapter-tanstack/templates/src/kit/contact.test.ts",
    ],
    // One timeout for the suite: under load (a gate, main's full run) a test that takes a
    // fraction of a second alone can pass 5 s, and per-file raises only chased the next file
    // (T1481, T1495). A test that is slow alone is still looked at, not covered by this.
    testTimeout: 30_000,
    // No test run beside Studio's walk on this machine (T2007).
    globalSetup: ["./scripts/walk-guard.mjs"],
    // The weekly long run: say which property it is on (docs/ci.md).
    setupFiles: process.env.FC_PROGRESS ? ["./scripts/weekly-progress.mjs"] : [],
  },
});
