import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { runCoder } from "./code.js";
import { ensureRepository, git } from "./git.js";
import { ProjectWrites } from "./project-writes.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

test("a writer commits its new and modified files while leaving another staged file alone", () => {
  const dir = tempDir("smithable-scope-");
  const own = join(dir, "owned.ts");
  const other = join(dir, "other.ts");
  writeFileSync(own, "original");
  writeFileSync(other, "original");
  ensureRepository(dir);
  const writes = new ProjectWrites(dir);

  writes.change([
    { path: own, data: "written" },
    { path: join(dir, "new.ts"), data: "new" },
  ]);
  writeFileSync(other, "written separately");
  expect(git(dir, ["add", "other.ts"]).ok).toBe(true);

  expect(writes.commit("smithable: scoped change").ok).toBe(true);
  expect(git(dir, ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]).out).toBe(
    "new.ts\nowned.ts",
  );
  expect(git(dir, ["diff", "--cached", "--name-only"]).out).toBe("other.ts");
  expect(readFileSync(other, "utf8")).toBe("written separately");
});

test("rollback removes only its outputs and preserves a later edit to an output", () => {
  const dir = tempDir("smithable-scope-");
  const own = join(dir, "owned.ts");
  const later = join(dir, "later.ts");
  const other = join(dir, "other.ts");
  const made = join(dir, "new.ts");
  writeFileSync(own, "original");
  writeFileSync(later, "original");
  ensureRepository(dir);
  const writes = new ProjectWrites(dir);
  writes.change([
    { path: own, data: "written" },
    { path: later, data: "written" },
    { path: made, data: "first" },
  ]);
  writes.change([{ path: made, data: "second" }]);
  writeFileSync(later, "edited afterwards");
  writeFileSync(other, "written separately");

  expect(writes.rollback()).toBe(false);
  expect(readFileSync(own, "utf8")).toBe("original");
  expect(readFileSync(later, "utf8")).toBe("edited afterwards");
  expect(readFileSync(other, "utf8")).toBe("written separately");
  expect(() => readFileSync(made)).toThrow(/ENOENT/);
});

test("a writer leaves its work visible when Git moves to a different branch at the same commit", () => {
  const dir = tempDir("smithable-scope-");
  const path = join(dir, "owned.ts");
  writeFileSync(path, "original");
  ensureRepository(dir);
  const writes = new ProjectWrites(dir);
  writes.change([{ path, data: "written" }]);
  expect(git(dir, ["checkout", "-q", "-b", "other"]).ok).toBe(true);

  expect(writes.commit("smithable: scoped change").ok).toBe(false);
  expect(writes.rollback()).toBe(false);
  expect(readFileSync(path, "utf8")).toBe("written");
});

test.skipIf(process.platform === "win32")(
  "rollback restores a changed file's original mode",
  () => {
    const dir = tempDir("smithable-mode-scope-");
    const path = join(dir, "owned.ts");
    writeFileSync(path, "original", { mode: 0o644 });
    ensureRepository(dir);
    const writes = new ProjectWrites(dir);
    writes.change([{ path, data: "original", mode: 0o755, setMode: true }]);
    expect(statSync(path).mode & 0o777).toBe(0o755);
    expect(writes.rollback()).toBe(true);
    expect(statSync(path).mode & 0o777).toBe(0o644);
  },
);

test.each([
  ["and in it is checked first", undefined, [false, true]],
  ["and a plugin's is checked in the app alone", true as const, [true]],
])(
  "the coder drafts in another directory, keeps a concurrent staged edit out of its commit, %s",
  async (_name, appOnly, where) => {
    const dir = tempDir("smithable-code-scope-");
    const path = "src/custom/example.ts";
    mkdirSync(join(dir, "src/custom"), { recursive: true });
    writeFileSync(join(dir, path), "original");
    writeFileSync(join(dir, "other.ts"), "original");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "coder-fixture",
        scripts: { typecheck: "node --version", test: "node --version" },
      }),
    );
    ensureRepository(dir);
    const io = captureIo();
    const steps: boolean[] = [];
    const result = await runCoder(
      dir,
      io,
      {
        name: "fixture",
        location: "local",
        async run(draft) {
          expect(draft).not.toBe(dir);
          expect(git(draft, ["remote"]).out).toBe("");
          writeFileSync(join(draft, path), "written by the coder");
          if (process.platform !== "win32") chmodSync(join(draft, path), 0o755);
          writeFileSync(join(dir, "other.ts"), "separate staged edit");
          expect(git(dir, ["add", "other.ts"]).ok).toBe(true);
          return {
            provider: "fixture",
            model: "fixture",
            tier: "frontier",
            inputTokens: 0,
            outputTokens: 0,
            cost: 0,
            currency: "USD",
          };
        },
      },
      {
        parts: [() => ({ prompt: "Edit the fixture" })],
        area: "src/custom",
        request: "Edit the fixture",
        subject: "Edit fixture",
        ...(appOnly ? { appOnly } : {}),
        after: (at) => {
          steps.push(at === dir);
          expect(readFileSync(join(at, path), "utf8")).toBe("written by the coder");
          return 0;
        },
      },
    );
    // Smithable's own part: in the copy, for the type check, before the app gets it; a plugin once.
    expect(steps).toEqual(where);
    expect(result, io.stderr).toBe(0);
    expect(git(dir, ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]).out).toBe(path);
    expect(git(dir, ["diff", "--cached", "--name-only"]).out).toBe("other.ts");
    expect(readFileSync(join(dir, path), "utf8")).toBe("written by the coder");
    expect(io.stderr).toContain("other.ts");
    if (process.platform !== "win32") expect(statSync(join(dir, path)).mode & 0o111).toBe(0o111);
  },
);
