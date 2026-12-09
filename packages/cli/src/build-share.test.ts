import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { buildAside, shareLike } from "./new.js";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const mode = (path: string) => statSync(path).mode & 0o7777;

/** A project folder as the hosted workspace has it: setgid and group-writable (T2668). */
function project(bits: number): string {
  const dir = mkdtempSync(join(tmpdir(), "share-"));
  made.push(dir);
  chmodSync(dir, bits);
  return dir;
}

/** What this process makes with a common umask: no group write. */
function aside(dir: string): string {
  const at = join(dir, ".smithable-build");
  mkdirSync(join(at, "src"), { recursive: true, mode: 0o755 });
  chmodSync(at, 0o755);
  chmodSync(join(at, "src"), 0o755);
  writeFileSync(join(at, "src", "a.ts"), "");
  chmodSync(join(at, "src", "a.ts"), 0o644);
  writeFileSync(join(at, "run.sh"), "");
  chmodSync(join(at, "run.sh"), 0o755);
  mkdirSync(join(at, "node_modules"));
  chmodSync(join(at, "node_modules"), 0o755);
  return at;
}

test("the build folder and its copies take the group rights of a group-writable project (T2668)", () => {
  const dir = project(0o2775);
  const at = aside(dir);
  shareLike(dir, at);
  expect(mode(at)).toBe(0o2775);
  expect(mode(join(at, "src"))).toBe(0o2775);
  expect(mode(join(at, "src", "a.ts"))).toBe(0o664);
  expect(mode(join(at, "run.sh"))).toBe(0o775);
  // The prepared dependencies were moved in as the project had them: left alone.
  expect(mode(join(at, "node_modules"))).toBe(0o755);
  expect(statSync(join(at, "src", "a.ts")).gid).toBe(statSync(dir).gid);
});

test("a project its group may not write keeps the build folder as it was made", () => {
  const dir = project(0o755);
  const at = aside(dir);
  shareLike(dir, at);
  expect(mode(at)).toBe(0o755);
  expect(mode(join(at, "src", "a.ts"))).toBe(0o644);
});

test("the build runs in a folder the project's group may write (T2668)", async () => {
  const dir = project(0o2775);
  writeFileSync(join(dir, "smithable.yml"), "");
  chmodSync(join(dir, "smithable.yml"), 0o644);
  let seen = { folder: 0, file: 0 };
  const code = await buildAside(
    dir,
    () => {},
    async (at) => {
      seen = { folder: mode(at), file: mode(join(at, "smithable.yml")) };
      return 1;
    },
  );
  expect(code).toBe(1);
  expect(seen.folder & 0o2070).toBe(0o2070);
  expect(seen.file & 0o060).toBe(0o060);
});
