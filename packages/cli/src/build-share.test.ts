import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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

test("the build folder takes the group rights of a group-writable project (T2668)", () => {
  const dir = project(0o2775);
  const at = join(dir, ".smithable-build");
  mkdirSync(at);
  chmodSync(at, 0o755);
  shareLike(dir, at);
  expect(mode(at)).toBe(0o2775);
  expect(statSync(at).gid).toBe(statSync(dir).gid);
});

test("a project its group may not write keeps the build folder as it was made", () => {
  const dir = project(0o755);
  const at = join(dir, ".smithable-build");
  mkdirSync(at);
  chmodSync(at, 0o755);
  shareLike(dir, at);
  expect(mode(at)).toBe(0o755);
});

test("a link in the build folder's place is refused and what it points to is left alone", () => {
  const dir = project(0o2775);
  const elsewhere = project(0o700);
  symlinkSync(elsewhere, join(dir, ".smithable-build"));
  expect(() => shareLike(dir, join(dir, ".smithable-build"))).toThrow();
  expect(mode(elsewhere)).toBe(0o700);
});

test("the build runs in a folder the project's group may write, its copies as the project had them (T2668)", async () => {
  const dir = project(0o2775);
  writeFileSync(join(dir, "smithable.yml"), "");
  chmodSync(join(dir, "smithable.yml"), 0o664);
  // Studio's own file, read only by Studio: its copy gives the group nothing more.
  writeFileSync(join(dir, "own.txt"), "");
  chmodSync(join(dir, "own.txt"), 0o600);
  let seen = { folder: 0, file: 0, own: 0 };
  const code = await buildAside(
    dir,
    () => {},
    async (at) => {
      seen = {
        folder: mode(at),
        file: mode(join(at, "smithable.yml")),
        own: mode(join(at, "own.txt")),
      };
      return 1;
    },
  );
  expect(code).toBe(1);
  expect(seen.folder & 0o2070).toBe(0o2070);
  expect(seen.file).toBe(0o664);
  expect(seen.own).toBe(0o600);
});

test("a folder already holding something in the build folder's place is refused", () => {
  const dir = project(0o2775);
  const at = join(dir, ".smithable-build");
  mkdirSync(join(at, "inside"), { recursive: true });
  chmodSync(at, 0o700);
  expect(() => shareLike(dir, at)).toThrow();
  expect(mode(at)).toBe(0o700);
});

test("the group gets on the build folder what it has on the project folder", () => {
  const dir = project(0o2730);
  const at = join(dir, ".smithable-build");
  mkdirSync(at);
  chmodSync(at, 0o755);
  shareLike(dir, at);
  expect(mode(at)).toBe(0o2735);
});
