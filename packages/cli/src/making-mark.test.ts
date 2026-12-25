// A hosted workspace's mark is Studio's own file beside the project (T4956).
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { markFile, readMark, removeMark, writeMark } from "./making-mark.js";
import { tempDir } from "./test-dir.js";

// Another user for the project than the one this process runs as.
vi.mock("./secrets.js", async (original) => ({
  ...(await original<typeof import("./secrets.js")>()),
  projectUser: () => ({ uid: (process.getuid?.() ?? 0) + 1, gid: 1 }),
}));

const project = () => {
  const dir = join(tempDir("smithable-mark-"), "project");
  mkdirSync(dir);
  return dir;
};

test("written beside the project, read back and removed", () => {
  const dir = project();
  expect(readMark(dir)).toBeUndefined();
  writeMark(dir, { describe: "A booking app", from: "/etc" }, 1, 0);
  expect(markFile(dir)).toBe(join(dir, "..", ".project-making.json"));
  expect(existsSync(join(dir, "data"))).toBe(false);
  expect(readMark(dir)).toEqual({ to: { describe: "A booking app" }, drafts: 1, resumes: 0 });
  removeMark(dir);
  expect(readMark(dir)).toBeUndefined();
});

test("who sends the description's form is kept for a draft taken up again", () => {
  const dir = project();
  const to = { describe: "A club's site", teamSendsForm: true };
  writeMark(dir, to, 1, 0);
  expect(readMark(dir)?.to).toEqual(to);
  writeMark(dir, { ...to, teamSendsForm: "yes" }, 1, 0);
  expect(readMark(dir)?.to).toEqual({ describe: "A club's site" });
});

test("a link put at the name is not a mark", () => {
  const dir = project();
  writeFileSync(join(dir, "planted.json"), JSON.stringify({ to: { describe: "x" }, drafts: 0 }));
  symlinkSync(join(dir, "planted.json"), markFile(dir));
  expect(readMark(dir)).toBeUndefined();
});

test("a mark that cannot be written is said, and the older one stays", () => {
  const dir = project();
  writeMark(dir, { describe: "A booking app" }, 0, 0);
  // Something in the way of the new file.
  mkdirSync(`${markFile(dir)}.new`);
  expect(() => writeMark(dir, { describe: "A booking app" }, 1, 0)).toThrow();
  expect(readMark(dir)).toMatchObject({ drafts: 0 });
});

test("a mark that says nothing is removed", () => {
  const dir = project();
  writeFileSync(markFile(dir), "{ half", { mode: 0o600 });
  expect(readMark(dir)).toBeUndefined();
  expect(existsSync(markFile(dir))).toBe(false);
});
