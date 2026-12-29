// While Git is in the middle of a rebase, a merge or the like, a change is refused before it
// writes anything: its commit would go when the person leaves that. On a commit that no branch
// holds a change is made, and says so.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { generate } from "./generate.js";
import { changeRefusal, ensureRepository, git, underWayRefusal } from "./git.js";
import { runOperation } from "./op.js";
import { beginOp } from "./op-recovery.js";
import { redo } from "./redo.js";
import { restore } from "./restore.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undo, undoLatest } from "./undo.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));
let dir = "";
const write = (path: string, text: string) => writeFileSync(join(dir, path), text);
const run = (...args: string[]) => {
  const done = git(dir, args, { GIT_EDITOR: "true" });
  expect(done.ok, `git ${args.join(" ")}: ${done.out}`).toBe(true);
  return done.out;
};
const stops = (...args: string[]) => expect(git(dir, args).ok).toBe(false);
const head = () => git(dir, ["rev-parse", "HEAD"]).out;
/** Every file of the project but Git's own and the tool's lock, the database too. */
const snapshot = () =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .filter((path) => !/\/(\.git|data\/\.smithable\/lock)\//.test(path))
      .map((path) => [path, readFileSync(path).toString("base64")]),
  );
const addPhone = (io: ReturnType<typeof captureIo>) =>
  runOperation(
    dir,
    io,
    "addField",
    { model: "Customer", field: "phone", type: "phone" },
    { yes: false },
  );
const newLook = (io: ReturnType<typeof captureIo>) =>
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
const note = (text: string, message: string) => {
  write("notes.md", `${text}\n`);
  run("add", "-A");
  run("commit", "-q", "-m", message);
};

/** One change made, and two branches, `main` and `other`, that clash in notes.md. */
beforeEach(async () => {
  vi.mocked(generate).mockReset().mockResolvedValue(0);
  dir = tempDir("smithable-under-way-");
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
  ensureRepository(dir);
  // Git begins no merge for a person without a name, as on a machine where none is set.
  run("config", "user.name", "T");
  run("config", "user.email", "t@example.com");
  run("branch", "-M", "main");
  const io = captureIo();
  expect(
    await runOperation(
      dir,
      io,
      "addField",
      { model: "Customer", field: "city", type: "string" },
      { yes: false },
    ),
    io.stderr,
  ).toBe(0);
  expect(io.stdout).not.toContain("No branch holds");
  run("checkout", "-q", "-b", "other");
  note("theirs", "theirs");
  run("checkout", "-q", "main");
  note("ours", "ours");
  vi.mocked(generate).mockClear();
});

const states: Record<string, { make: () => void; says: string[] }> = {
  "a rebase that clashed": {
    make: () => stops("rebase", "other"),
    says: ["a rebase", "git rebase --continue", "git rebase --abort"],
  },
  "a rebase stopped at a commit, with nothing uncommitted": {
    make: () => {
      stops("rebase", "--exec", "false", "HEAD~1");
      expect(git(dir, ["status", "--porcelain"]).out).toBe("");
    },
    says: ["a rebase", "git rebase --continue", "git rebase --abort"],
  },
  "a rebase of the older kind": {
    make: () => stops("rebase", "--apply", "other"),
    says: ["a rebase", "git rebase --continue", "git rebase --abort"],
  },
  "patches being applied": {
    make: () => {
      const patch = join(tempDir("smithable-patch-"), "theirs.patch");
      writeFileSync(patch, `${run("format-patch", "-1", "--stdout", "other")}\n`);
      stops("am", patch);
    },
    says: ["applying patches", "git am --continue", "git am --abort"],
  },
  "a merge that clashed": {
    make: () => stops("merge", "other"),
    says: ["a merge", "git merge --continue", "git merge --abort"],
  },
  "a merge not committed yet": {
    make: () => run("merge", "--no-commit", "-s", "ours", "other"),
    says: ["a merge", "git merge --continue", "git merge --abort"],
  },
  "a cherry-pick": {
    make: () => stops("cherry-pick", "other"),
    says: ["a cherry-pick", "git cherry-pick --continue", "git cherry-pick --abort"],
  },
  "a revert": {
    make: () => run("revert", "--no-commit", "HEAD"),
    says: ["a revert", "git revert --continue", "git revert --abort"],
  },
  "a bisect": {
    make: () => run("bisect", "start", "HEAD", "HEAD~2"),
    says: ["a bisect", "git bisect reset"],
  },
};

for (const [state, { make, says }] of Object.entries(states))
  test(`${state}: no change, undo, redo or go-back, and nothing has moved`, async () => {
    const change = git(dir, ["log", "--format=%H", "--grep=^Smithable-Op", "-1"]).out;
    make();
    const before = snapshot();
    const at = head();
    const status = git(dir, ["status"]).out;
    for (const [name, work] of Object.entries({
      "a change": addPhone,
      "a new look": newLook,
      undo: (io: ReturnType<typeof captureIo>) => undo(dir, io),
      "undo of the newest": (io: ReturnType<typeof captureIo>) => undoLatest(dir, io),
      redo: (io: ReturnType<typeof captureIo>) => redo(dir, io),
      "a go-back": (io: ReturnType<typeof captureIo>) => restore(dir, io, change, { yes: true }),
    })) {
      const io = captureIo();
      expect(await work(io), `${name}: ${io.stdout}${io.stderr}`).toBe(1);
      for (const words of says) expect(io.stderr, name).toContain(words);
      expect(io.stderr, name).not.toContain("Commit or discard");
      expect(head(), name).toBe(at);
      expect(snapshot(), name).toEqual(before);
      expect(git(dir, ["status"]).out, name).toBe(status);
    }
    expect(changeRefusal(dir)).toContain(says[0]);
    expect(generate).not.toHaveBeenCalled();
  });

test("once the merge is left, the change is made", async () => {
  stops("merge", "other");
  run("merge", "--abort");
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(0);
});

test("a merge in a repository above the project says nothing about the project", () => {
  stops("merge", "other");
  const inner = join(dir, "data/app");
  mkdirSync(inner);
  expect(underWayRefusal(inner)).toBeUndefined();
});

test("a worktree of the project is asked about itself", () => {
  const beside = join(tempDir("smithable-beside-"), "app");
  run("worktree", "add", "-q", "-b", "beside", beside, "main");
  expect(git(beside, ["merge", "other"]).ok).toBe(false);
  expect(underWayRefusal(beside)).toContain("a merge");
  expect(underWayRefusal(dir)).toBeUndefined();
});

test("a change that was cut off waits through a merge, and goes back after it", async () => {
  expect(beginOp(dir, { id: "cut-1", snapshot: false, importing: false })).toBe(true);
  const marker = join(dir, ".git/smithable-op-in-progress.json");
  stops("merge", "other");
  const status = git(dir, ["status"]).out;
  const io = captureIo();
  expect(await addPhone(io)).toBe(1);
  expect(io.stderr).toContain("git merge --abort");
  expect(existsSync(marker)).toBe(true);
  expect(git(dir, ["status"]).out).toBe(status);
  run("merge", "--abort");
  write("smithable.yml", "half written\n");
  const after = captureIo();
  expect(await addPhone(after), after.stderr).toBe(0);
  expect(after.stderr).toContain("cut off before it finished");
});

test("an undo cut off in its revert is put back by the next change, not refused", async () => {
  expect(beginOp(dir, { id: "cut-2", snapshot: false, importing: false })).toBe(true);
  run("revert", "--no-commit", "HEAD");
  expect(existsSync(join(dir, ".git/REVERT_HEAD"))).toBe(true);
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(0);
  expect(readFileSync(join(dir, "notes.md"), "utf8")).toBe("ours\n");
  // The same revert without the note of a change is the person's own.
  run("revert", "--no-commit", "HEAD");
  expect(underWayRefusal(dir)).toContain("a revert");
  run("revert", "--abort");
  unlinkSync(join(dir, "notes.md"));
});

test("on no branch a change and its undo are made, and say that no branch holds them", async () => {
  run("checkout", "-q", "--detach");
  const at = head();
  for (const work of [addPhone, (io: ReturnType<typeof captureIo>) => undo(dir, io)]) {
    const io = captureIo();
    expect(await work(io), io.stderr).toBe(0);
    expect(io.stdout).toContain("No branch holds this change");
    expect(io.stdout).toContain("git switch -c NAME");
  }
  expect(git(dir, ["rev-list", "--count", `${at}..HEAD`]).out).toBe("2");
});
