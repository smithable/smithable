import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ensureRepository, git } from "./git.js";
import { pruneRecoveryRefs, sweepScratch } from "./stale-work.js";
import { tempDir } from "./test-dir.js";

test("Studio's scratch sweep removes only old folders of dead processes", () => {
  const root = tempDir("scratch-sweep-");
  const child = spawnSync(process.execPath, ["-e", ""]);
  expect(child.status).toBe(0);
  const old = `smithable-runtime-undo-${child.pid}-Old111`;
  const live = `smithable-coder-${process.pid}-Live11`;
  const fresh = `smithable-kept-${child.pid}-New111`;
  const link = `smithable-staged-${child.pid}-Link11`;
  const other = `someone-else-${child.pid}-Old222`;
  const legacy = "smithable-staged-Old333";
  const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  for (const name of [old, live, fresh, other, legacy]) mkdirSync(join(root, name));
  for (const name of [old, live, other, legacy])
    utimesSync(join(root, name), twoDaysAgo, twoDaysAgo);
  symlinkSync(join(root, other), join(root, link), "dir");
  sweepScratch(root);
  expect(readdirSync(root).sort()).toEqual([live, fresh, link, other, legacy].sort());
});

test("recovery refs keep the twenty newest of their own kind", () => {
  const dir = tempDir("ref-retention-");
  writeFileSync(join(dir, "note"), "kept\n");
  ensureRepository(dir);
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  const failed = "refs/smithable/failed";
  const cutOff = "refs/smithable/cut-off";
  for (const kind of [failed, cutOff]) {
    const commands = Array.from(
      { length: 22 },
      (_, i) => `create ${kind}/${String(i).padStart(2, "0")} ${head}\n`,
    ).join("");
    expect(git(dir, ["update-ref", "--stdin"], undefined, Buffer.from(commands)).ok).toBe(true);
  }
  const refs = (kind: string) =>
    git(dir, ["for-each-ref", "--format=%(refname:short)", kind]).out.split("\n");
  pruneRecoveryRefs(dir, `${failed}/21`);
  expect(refs(failed)).toHaveLength(20);
  expect(refs(failed).at(0)).toBe("smithable/failed/02");
  expect(refs(cutOff)).toHaveLength(22);
  pruneRecoveryRefs(dir, `${cutOff}/21`);
  expect(refs(cutOff)).toHaveLength(20);
  expect(refs(cutOff).at(0)).toBe("smithable/cut-off/02");
});
