// A Git that is missing or refuses the folder stops a change before it writes anything, and is
// never taken for a folder without a history; files hidden from a plain status still count.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { generate } from "./generate.js";
import { ensureRepository, git, gitUnusable } from "./git.js";
import { runOperation } from "./op.js";
import { redo } from "./redo.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undo, undoLatest } from "./undo.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));
let dir = "";
const write = (path: string, text: string) => writeFileSync(join(dir, path), text);
/** Every file of the project but Git's own and the tool's lock, byte for byte. */
const snapshot = () =>
  Object.fromEntries(
    (readdirSync(dir, { recursive: true, withFileTypes: true }) ?? [])
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .filter((path) => !/\/(\.git|data\/\.smithable\/lock)\//.test(path))
      .map((path) => [path, readFileSync(path).toString("base64")]),
  );
const marker = () => existsSync(join(dir, ".git/smithable-op-in-progress.json"));
const addPhone = (io: ReturnType<typeof captureIo>) =>
  runOperation(
    dir,
    io,
    "addField",
    { model: "Customer", field: "phone", type: "phone" },
    { yes: false },
  );
const applyTheme = (io: ReturnType<typeof captureIo>) =>
  runOperation(
    dir,
    io,
    "applyTheme",
    {
      name: "paper",
      text: 'smithableTheme: 0.1\nname: paper\nmodes: light\nlight: { background: "#ffffff", foreground: "#101522", primary: "#335588" }\n',
      mode: "create",
    },
    { yes: true, reportLater: true },
  );

function project(history = true): void {
  dir = tempDir("smithable-unusable-");
  for (const folder of ["src/custom", "data", ".smithable"])
    mkdirSync(join(dir, folder), { recursive: true });
  write(".gitignore", "data/\n");
  write(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n",
  );
  write("smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  write("smithable.ux.yml", "smithableUx: 0.1\ntheme: { preset: modern }\n");
  write(".smithable/files.json", '{"files":{}}\n');
  write("data/app.db", "records\n");
  if (history) ensureRepository(dir);
}

beforeEach(() => {
  vi.mocked(generate).mockReset().mockResolvedValue(0);
  // Only what the test says about who owns what: no `safe.directory` of the machine's.
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const states = {
  "a folder of another owner": {
    make: () => vi.stubEnv("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1"),
    said: "dubious ownership",
  },
  "no Git": { make: () => vi.stubEnv("PATH", tempDir("smithable-nogit-")), said: "ENOENT" },
};

for (const [state, { make, said }] of Object.entries(states)) {
  for (const [change, run] of Object.entries({ "a change": addPhone, "a new look": applyTheme }))
    test(`${state}: ${change} is refused with Git's words and nothing is written`, async () => {
      project();
      const before = snapshot();
      const head = git(dir, ["rev-parse", "HEAD"]).out;
      make();
      const io = captureIo();
      const code = await run(io);
      vi.unstubAllEnvs();
      expect(snapshot()).toEqual(before);
      expect(generate).not.toHaveBeenCalled();
      expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
      expect(marker()).toBe(false);
      expect(code, io.stderr).toBe(1);
      expect(io.stderr).toContain("Git cannot be used here, so nothing was changed.");
      expect(io.stderr).toContain(said);
    });

  test(`${state}: undo and redo give Git's words, not that there is no history`, async () => {
    project();
    make();
    for (const run of [undo, undoLatest, redo]) {
      const io = captureIo();
      expect(await run(dir, io)).toBe(1);
      expect(io.stderr).toContain(said);
      expect(io.stderr).not.toContain("no history");
    }
  });
}

test("a folder without a history still gets one", async () => {
  project(false);
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(0);
  expect(git(dir, ["rev-list", "--count", "HEAD"]).out).toBe("2");
});

test("a new history Git then refuses to use: no file of the project is written", async () => {
  project(false);
  const before = snapshot();
  vi.stubEnv("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1");
  const io = captureIo();
  const code = await addPhone(io);
  vi.unstubAllEnvs();
  expect(snapshot()).toEqual(before);
  expect(generate).not.toHaveBeenCalled();
  expect(code, io.stderr).toBe(1);
  expect(io.stderr).toContain("dubious ownership");
});

test("what counts as usable: no history of its own is, a broken pointer to one is not", () => {
  project();
  const inner = join(dir, "data");
  expect(gitUnusable(dir)).toBeUndefined();
  expect(gitUnusable(inner)).toBeUndefined();
  // Another's history above a folder without one says nothing about that folder.
  vi.stubEnv("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1");
  expect(gitUnusable(inner)).toBeUndefined();
  vi.unstubAllEnvs();
  project(false);
  write(".git", "gitdir: /nowhere-at-all\n");
  // Git's words for it differ between its versions, so only that it is refused is told.
  expect(gitUnusable(dir)).toContain("Git cannot be used here");
  const below = join(dir, "data/below");
  mkdirSync(below);
  expect(gitUnusable(below)).toBeUndefined();
});

test("a damaged history of its own is refused, never set up over", async () => {
  project();
  rmSync(join(dir, ".git/HEAD"));
  const before = snapshot();
  const io = captureIo();
  const code = await addPhone(io);
  expect(existsSync(join(dir, ".git/HEAD"))).toBe(false);
  expect(snapshot()).toEqual(before);
  expect(generate).not.toHaveBeenCalled();
  expect(code, io.stderr).toBe(1);
  expect(io.stderr).toContain("Git cannot be used here");
});

test("a history that cannot be started never reaches the repository above", () => {
  project();
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  const inner = join(dir, "data/app");
  mkdirSync(inner);
  writeFileSync(join(inner, "file.txt"), "inner\n");
  chmodSync(inner, 0o555);
  const why = ensureRepository(inner);
  chmodSync(inner, 0o755);
  expect(why).toContain("Git cannot be used here");
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(head);
  expect(git(dir, ["diff", "--cached", "--name-only"]).out).toBe("");
});

test("a history whose first files cannot be taken in stops the change", async () => {
  project(false);
  write("locked.txt", "no\n");
  const before = snapshot();
  chmodSync(join(dir, "locked.txt"), 0);
  const io = captureIo();
  const code = await addPhone(io);
  chmodSync(join(dir, "locked.txt"), 0o644);
  expect(snapshot()).toEqual(before);
  expect(generate).not.toHaveBeenCalled();
  expect(code, io.stderr).toBe(1);
  expect(io.stderr).toContain("locked.txt");
});

test("a folder without a history gets one, whatever stands above it", () => {
  project(false);
  write(".git", "junk\n");
  const below = join(dir, "data/below");
  mkdirSync(below);
  writeFileSync(join(below, "file.txt"), "below\n");
  expect(ensureRepository(below)).toBeUndefined();
  expect(git(below, ["rev-list", "--count", "HEAD"]).out).toBe("1");
});

test("untracked files hidden in Git's settings: a new file still refuses the change", async () => {
  project();
  git(dir, ["config", "status.showUntrackedFiles", "no"]);
  write("notes.md", "mine\n");
  const before = snapshot();
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(1);
  expect(io.stderr).toContain("notes.md");
  expect(snapshot()).toEqual(before);
  expect(generate).not.toHaveBeenCalled();
});

test("untracked files hidden in Git's settings: one made during a failed change is kept", async () => {
  project();
  git(dir, ["config", "status.showUntrackedFiles", "no"]);
  vi.mocked(generate).mockImplementation(async () => {
    // Nothing else differs by then: the new file is all there is to keep.
    git(dir, ["checkout", "--", "."]);
    write("notes.md", "mine\n");
    return 1;
  });
  const io = captureIo();
  expect(await addPhone(io)).not.toBe(0);
  const ref = /kept in (refs\/smithable\/failed\/[\w-]+) /.exec(io.stderr)?.[1] ?? "";
  expect(ref, io.stderr).not.toBe("");
  expect(git(dir, ["show", `${ref}:notes.md`]).out).toBe("mine");
});

test("a dry run of an import only shows, so it is not refused for Git", async () => {
  project();
  write("data/in.csv", "name\nRack\n");
  const before = snapshot();
  vi.stubEnv("GIT_TEST_ASSUME_DIFFERENT_OWNER", "1");
  const io = captureIo();
  await runOperation(
    dir,
    io,
    "importRecords",
    { model: "Customer", from: "data/in.csv", dryRun: true },
    { yes: false },
  );
  // The preview, as with a Git that answers.
  expect(io.stderr).toContain('2: {"name":"Rack"}');
  expect(snapshot()).toEqual(before);
});
