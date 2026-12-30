import { spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, onTestFinished, test, vi } from "vitest";
import { type Coder, runCoder } from "./code.js";
import { generateProject } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import {
  holdsProject,
  ProjectBusyError,
  ProjectLockError,
  sayLongWork,
  withBuildSetup,
  withProjectMutation,
  withProjectMutationSync,
  withStartClaim,
} from "./project-mutation.js";
import { forgetProjectUserForTests } from "./secrets.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  forgetProjectUserForTests();
});

const deferred = () => {
  let resolve!: () => void;
  return {
    promise: new Promise<void>((done) => {
      resolve = done;
    }),
    resolve: () => resolve(),
  };
};

test("same-process writers queue without blocking the event loop; aliases share the lock", async () => {
  const root = mkdtempSync(join(tmpdir(), "smithable-mutex-"));
  const alias = `${root}-alias`;
  try {
    symlinkSync(root, alias);
    const entered = deferred();
    const release = deferred();
    const order: string[] = [];
    const first = withProjectMutation(root, async () => {
      order.push("first");
      entered.resolve();
      await release.promise;
      order.push("released");
    });
    await entered.promise;
    const second = withProjectMutation(alias, async () => {
      order.push("second");
    });
    await Promise.resolve();
    expect(order).toEqual(["first"]);
    release.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(["first", "released", "second"]);
    expect(readdirSync(root)).toEqual(["data"]);
  } finally {
    rmSync(alias, { force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("OS coordination locks release after a crashed process, without stale-lock deletion", async () => {
  const root = mkdtempSync(join(tmpdir(), "smithable-mutex-crash-"));
  const module = new URL("../dist/project-mutation.js", import.meta.url).href;
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import {withProjectMutation} from ${JSON.stringify(module)}; await withProjectMutation(${JSON.stringify(root)}, async () => { process.stdin.resume(); process.stdout.write('locked\\n'); await new Promise(() => {}); });`,
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  try {
    await new Promise<void>((done, fail) => {
      child.stdout.once("data", () => done());
      child.once("exit", (code) => fail(new Error(`lock holder exited ${code}`)));
    });
    const exited = new Promise((done) => child.once("exit", done));
    child.kill("SIGKILL");
    await exited;
    expect(await withProjectMutation(root, async () => "recovered")).toBe("recovered");
    expect(readdirSync(root)).toEqual(["data"]);
  } finally {
    child.kill();
    rmSync(root, { recursive: true, force: true });
  }
});

test("standalone generation reads the spec only after the current writer releases the lock", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-mutex-generate-"));
  const entered = deferred();
  const release = deferred();
  try {
    const writing = withProjectMutation(dir, async () => {
      entered.resolve();
      await release.promise;
      writeFileSync(
        join(dir, "smithable.yml"),
        "smithable: 0.1\napp: { name: Shared }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
      );
      writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
    });
    await entered.promise;
    const errors: string[] = [];
    const generated = generateProject(
      dir,
      { out: () => {}, err: (error) => errors.push(error) },
      {
        tools: false,
        force: false,
      },
    );
    await Promise.resolve();
    expect(errors).toEqual([]);
    expect(existsSync(join(dir, "package.json"))).toBe(false);
    release.resolve();
    await writing;
    expect(await generated, errors.join("")).toBe(0);
    expect(existsSync(join(dir, "package.json"))).toBe(true);
  } finally {
    release.resolve();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Another process that holds `root`, with `first` run while it does; resolves once it has it. */
async function heldElsewhere(root: string, env: NodeJS.ProcessEnv = {}, first = "") {
  const module = (name: string) => JSON.stringify(new URL(`../dist/${name}.js`, import.meta.url));
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { withProjectMutation, sayLongWork } from ${module("project-mutation")};
      import { ensureRepository } from ${module("git")};
      await withProjectMutation(${JSON.stringify(root)}, async (root) => {
        ${first}
        process.stdout.write("held\\n");
        await new Promise((done) => process.stdin.once("data", done));
      });
      process.exit(0);`,
    ],
    { stdio: ["pipe", "pipe", "inherit"], env: { ...process.env, ...env } },
  );
  onTestFinished(() => void child.kill("SIGKILL"));
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  await new Promise<void>((done, fail) => {
    child.stdout.once("data", () => done());
    child.once("exit", (code) => fail(new Error(`the holder exited ${code}`)));
  });
  return {
    letGo: () => child.stdin.write("go\n"),
    kill: () => {
      child.kill("SIGKILL");
      return exited;
    },
  };
}

test("a wait for another process stops nothing else in this one", async () => {
  const root = tempDir("smithable-mutex-wait-");
  const other = await heldElsewhere(root);
  let longest = 0;
  let last = performance.now();
  const beat = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 5);
  onTestFinished(() => clearInterval(beat));
  setTimeout(other.letGo, 1000);
  expect(await withProjectMutation(root, async () => "mine")).toBe("mine");
  longest = Math.max(longest, performance.now() - last);
  expect(longest).toBeLessThan(200);
});

const TIME = String.raw`since \d\d:\d\d \S+\. Retry when it finishes\.$`;

test("a wait for another process ends after ten seconds, with what it does and since when", async () => {
  const root = tempDir("smithable-mutex-words-");
  const other = await heldElsewhere(root);
  const plain = new RegExp(`^Another change has been running ${TIME}`);
  expect(() => withProjectMutationSync(root, () => {})).toThrow(plain);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  let said: unknown;
  const waiting = withProjectMutation(root, async () => {}).catch((error) => {
    said = error;
  });
  await vi.advanceTimersByTimeAsync(9_800);
  expect(said).toBeUndefined();
  await vi.advanceTimersByTimeAsync(400);
  await waiting;
  expect(said).toBeInstanceOf(ProjectBusyError);
  expect(String((said as Error).message)).toMatch(plain);
  vi.useRealTimers();
  // What a killed one said of itself is not said of the next.
  await other.kill();
  const long = await heldElsewhere(root, {}, 'sayLongWork(root, "The test has been\\nwaiting");');
  expect(() => withProjectMutationSync(root, () => {})).toThrow(
    new RegExp(`^The test has been waiting ${TIME}`),
  );
  await long.kill();
  expect(withProjectMutationSync(root, () => "free")).toBe("free");
});

test("in one process a change waits out another, and is refused behind long work with its words", async () => {
  const root = tempDir("smithable-mutex-long-");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const release = deferred();
  const first = withProjectMutation(root, async (held) => {
    await release.promise;
    sayLongWork(held, "The coder has been writing the code of query:churnRisk");
    await new Promise((done) => setTimeout(done, 15_000));
  });
  const order: string[] = [];
  const said: string[] = [];
  const second = withProjectMutation(root, async () => order.push("second")).catch((error) =>
    said.push(String(error.message)),
  );
  // However long: a change that is no long work is waited for, as before.
  await vi.advanceTimersByTimeAsync(30_000);
  expect(said).toEqual([]);
  release.resolve();
  await vi.advanceTimersByTimeAsync(9_800);
  expect(said).toEqual([]);
  await vi.advanceTimersByTimeAsync(400);
  await second;
  expect(said).toEqual([
    expect.stringMatching(
      new RegExp(`^The coder has been writing the code of query:churnRisk ${TIME}`),
    ),
  ]);
  // The one that gave up has not let anyone past the first.
  expect(() => withProjectMutationSync(root, () => order.push("sync"))).toThrow(ProjectBusyError);
  const third = withProjectMutation(root, async () => order.push("third"));
  await vi.advanceTimersByTimeAsync(3_000);
  expect(order).toEqual([]);
  await vi.advanceTimersByTimeAsync(3_000);
  await Promise.all([first, third]);
  expect(order).toEqual(["third"]);
  expect(withProjectMutationSync(root, () => "free")).toBe("free");
});

test("work in a project opened through a link says what it is too", async () => {
  const root = tempDir("smithable-mutex-link-");
  const alias = `${root}-link`;
  symlinkSync(root, alias, "dir");
  onTestFinished(() => rmSync(alias, { force: true }));
  await withProjectMutation(alias, async () => {
    sayLongWork(alias, "The test has been waiting");
    expect(() => withProjectMutationSync(root, () => {})).toThrow(
      new RegExp(`^The test has been waiting ${TIME}`),
    );
  });
});

test("the coder says which code it writes to a change that meets it", async () => {
  const dir = tempDir("smithable-mutex-coder-");
  const path = "src/custom/queries/churn-risk.ts";
  mkdirSync(join(dir, "src/custom/queries"), { recursive: true });
  writeFileSync(join(dir, path), "original");
  const script = "node --version";
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "coder-fixture", scripts: { typecheck: script, test: script } }),
  );
  ensureRepository(dir);
  let met = "";
  const coder: Coder = {
    name: "fixture",
    location: "local",
    async run(draft) {
      try {
        withProjectMutationSync(dir, () => {});
      } catch (error) {
        met = (error as Error).message;
      }
      writeFileSync(join(draft, path), "written by the coder");
      const usage = { inputTokens: 0, outputTokens: 0, cost: 0, currency: "USD" as const };
      return { provider: "fixture", model: "fixture", tier: "frontier", ...usage };
    },
  };
  const io = captureIo();
  const code = await runCoder(dir, io, coder, {
    parts: [() => ({ prompt: "Write it" })],
    area: "src/custom",
    request: "Write it",
    subject: "Write the code of query:churnRisk",
    places: ["query:churnRisk"],
  });
  expect(code, io.stderr).toBe(0);
  expect(met).toMatch(
    new RegExp(`^The coder has been writing the code of query:churnRisk ${TIME}`),
  );
});

test.each([
  ["with a repository of its own", true],
  ["without one", false],
])("two temporary folders are one lock, in a project %s", async (_name, repository) => {
  const root = tempDir("smithable-mutex-tmpdir-");
  if (repository) ensureRepository(root);
  const other = await heldElsewhere(root, { TMPDIR: tempDir("smithable-other-tmp-") });
  expect(() => withProjectMutationSync(root, () => {})).toThrow(ProjectBusyError);
  await other.kill();
  expect(withProjectMutationSync(root, () => "free")).toBe("free");
  // Nothing of it in the project's own files.
  ensureRepository(root);
  expect(git(root, ["status", "--porcelain", "-uall"]).out).toBe("");
  expect(git(root, ["ls-files"]).out).toBe("");
  expect(readdirSync(root)).toEqual(repository ? [".git"] : [".git", "data"]);
});

test("a folder of the project's data has a lock of its own, beside it", async () => {
  const root = tempDir("smithable-mutex-part-");
  const results = join(root, "data/.smithable/verified");
  mkdirSync(results, { recursive: true });
  await withProjectMutation(results, async () => {
    expect(withProjectMutationSync(root, () => "free")).toBe("free");
  });
  expect(readdirSync(results)).toEqual([]);
});

test("a change that makes the repository holds the project to its end", async () => {
  const root = tempDir("smithable-mutex-first-");
  const other = await heldElsewhere(root, {}, "ensureRepository(root);");
  expect(existsSync(join(root, ".git"))).toBe(true);
  expect(() => withProjectMutationSync(root, () => {})).toThrow(ProjectBusyError);
  await other.kill();
  // From now on both are held, so one that saw only the repository's is met too.
  withProjectMutationSync(root, () => {
    for (const at of [".git/smithable-lock", "data/.smithable/lock/project"]) {
      expect(statSync(join(root, `${at}.db`)).size).toBe(0);
      expect(JSON.parse(readFileSync(join(root, `${at}.json`), "utf8"))).toMatchObject({
        what: "Another change has been running",
      });
    }
  });
  expect(existsSync(join(root, ".git/smithable-lock.json"))).toBe(false);
});

test.skipIf(process.platform === "win32")("a group that shares the project shares its lock", () => {
  const root = tempDir("smithable-mutex-group-");
  ensureRepository(root);
  const before = process.umask(0o002);
  try {
    expect(withProjectMutationSync(root, () => "mine")).toBe("mine");
  } finally {
    process.umask(before);
  }
  expect(statSync(join(root, ".git/smithable-lock.db")).mode & 0o777).toBe(0o664);
});

test("a lock file that cannot be used is said at once, not waited for", async () => {
  const root = tempDir("smithable-mutex-broken-");
  ensureRepository(root);
  const file = join(root, ".git/smithable-lock.db");
  writeFileSync(file, "not a database, and long enough to be read as one".repeat(20));
  const take = () => withProjectMutationSync(root, () => {});
  expect(take).toThrow(ProjectLockError);
  expect(take).toThrow(`file is not a database (${file})`);
  rmSync(file);
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    writeFileSync(file, "");
    chmodSync(file, 0o444);
    await expect(withProjectMutation(root, async () => {})).rejects.toThrow(
      `this user may not write the coordination file ${file}`,
    );
  }
});

test.runIf(process.getuid)("with a project user the lock is not in that user's folder", () => {
  const root = tempDir("smithable-mutex-user-");
  const tmp = tempDir("smithable-user-tmp-");
  ensureRepository(root);
  vi.stubEnv("TMPDIR", tmp);
  vi.stubEnv("SMITHABLE_PROJECT_UID", String(process.getuid?.()));
  vi.stubEnv("SMITHABLE_PROJECT_GID", String(process.getgid?.()));
  forgetProjectUserForTests();
  withProjectMutationSync(root, () => {
    expect(readdirSync(join(root, ".git")).filter((f) => f.startsWith("smithable"))).toEqual([]);
    expect(readdirSync(tmp)).toEqual([`sm-project-mutation-locks-${process.getuid?.()}`]);
  });
});

test.runIf(process.getuid)("lock files in the private folder are their owner's alone", () => {
  const root = tempDir("smithable-mutex-modes-");
  const tmp = tempDir("smithable-modes-tmp-");
  ensureRepository(root);
  vi.stubEnv("TMPDIR", tmp);
  const locks = join(tmp, `sm-project-mutation-locks-${process.getuid?.()}`);
  const modes = () =>
    readdirSync(locks).map((f) => [
      f.replace(/[0-9a-f]{64}/, "*"),
      (statSync(join(locks, f)).mode & 0o777).toString(8),
    ]);
  const before = process.umask(0o022);
  try {
    withBuildSetup(root, () => {});
    withStartClaim(root, () => {});
    expect(modes()).toEqual([
      ["build-*.db", "600"],
      ["start-*.db", "600"],
    ]);
    // One an earlier version left is narrowed when it is next used.
    for (const f of readdirSync(locks)) chmodSync(join(locks, f), 0o644);
    withStartClaim(root, () => {});
    expect(modes()).toEqual([
      ["build-*.db", "644"],
      ["start-*.db", "600"],
    ]);
    // With a project user the project's own lock and its note are there as well.
    vi.stubEnv("SMITHABLE_PROJECT_UID", String(process.getuid?.()));
    vi.stubEnv("SMITHABLE_PROJECT_GID", String(process.getgid?.()));
    forgetProjectUserForTests();
    withProjectMutationSync(root, () => {
      expect(modes().filter(([f]) => f?.startsWith("*"))).toEqual([
        ["*.db", "600"],
        ["*.db-journal", "600"],
        ["*.json", "600"],
      ]);
    });
  } finally {
    process.umask(before);
  }
});

test("a project is held from before a writer's commit until it is let go", async () => {
  const root = tempDir("holds-");
  ensureRepository(root);
  expect(holdsProject(root)).toBe(false);
  expect(holdsProject(`${root}-moved`)).toBe(false);
  await withProjectMutation(root, async () => {
    await Promise.resolve();
    expect(holdsProject(root)).toBe(true);
  });
  expect(holdsProject(root)).toBe(false);
});
