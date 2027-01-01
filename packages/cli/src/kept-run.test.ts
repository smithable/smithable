import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  checkOf,
  type KeptFound,
  keptFingerprint,
  setCheck,
  type Verification,
} from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { git } from "./git.js";
import { checkKept, foundIn, keptAtFirst, type Ran } from "./kept-run.js";
import { markOwnTests } from "./own-tests.js";
import {
  afterProjectChange,
  withProjectMutation,
  withProjectMutationSync,
} from "./project-mutation.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { loadSpec } from "./validate.js";
import {
  environment,
  keep,
  keptNow,
  keptPath,
  processPlace,
  type RulesFile,
  readKept,
  readRules,
  resultFor,
  verify,
  writeRules,
} from "./verify.js";

const answers = {
  says: "A member can cancel until the class starts, and not after.",
  about: "Booking.capacity.cancelUntil",
  as: "member",
  examples: [
    { at: "10 minutes before session.startsAt", answer: "allowed" as const },
    { at: "session.startsAt", answer: "refused" as const },
  ],
};
const rule = {
  name: "lateCancel",
  ...answers,
  confirmed: { of: keptFingerprint(answers), on: "2026-12-22" },
};
const KEPT = `smithableKept: 0.1
rules:
  lateCancel:
    says: ${answers.says}
    about: ${answers.about}
    as: member
    examples:
${answers.examples.map((e) => `      - { at: ${e.at}, then: ${e.answer} }\n`).join("")}    confirmed: { of: ${rule.confirmed.of}, on: 2026-12-22 }
`;

/** A project with one confirmed rule and one commit. */
function project(kept: string | undefined = KEPT): string {
  const dir = tempDir("smithable-kept-");
  const put = (name: string, text: string) => writeFileSync(join(dir, name), text);
  put(
    "smithable.yml",
    `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, startsAt: datetime!, capacity: int! } }
  Booking:
    fields: { session: Session! }
    capacity: { per: session, max: session.capacity, cancelUntil: session.startsAt }
pages:
  bookings: { crud: Booking }
`,
  );
  put(
    "smithable.auth.yml",
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\ndefaultRole: member\nroles:\n  admin: all\n  member: { pages: [bookings], create: [Booking] }\n",
  );
  if (kept) put("smithable.kept.yml", kept);
  put(".gitignore", "data\n");
  git(dir, ["init", "-q"]);
  commit(dir, "smithable: start of history");
  return dir;
}
function commit(dir: string, message: string): string {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]).out.trim();
}
const quiet = { out: () => {}, err: () => {} };
const found = (...all: KeptFound["found"][]) =>
  all.map((one, index): KeptFound => ({ rule: "lateCancel", index, found: one }));
/** A run that answers this, on the project's own files. */
const ran = (dir: string, more: Omit<Ran, "read">) => async (): Promise<Ran> => {
  const { ir, auth } = loadSpec(dir, quiet);
  if (!ir || !auth) throw new Error("the project's files cannot be read");
  return { read: { ir, auth, rules: [rule] }, ...more };
};
const headOf = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out.trim();
const kept = (dir: string, revision = headOf(dir)) =>
  checkOf(resultFor(dir, revision, environment("local"), "change"), "kept");

afterEach(() => {
  afterProjectChange(undefined);
  vi.unstubAllEnvs();
});

test("a run's answers are kept for its revision, and a later change starts with none", async () => {
  const dir = project();
  await checkKept(dir, "local", { run: ran(dir, { found: found("allowed", "refused") }) });
  expect(kept(dir)).toMatchObject({
    state: "passed",
    evidence: { ran: 1, failed: 0, rules: [{ rule: "lateCancel", state: "passed" }] },
  });
  const next = commit(dir, "another change");
  expect(kept(dir, next).state).toBe("not-run");
});

test("the release review reads the app as it is now, and for the hosted service says not checked", async () => {
  const dir = project();
  await checkKept(dir, "local", { run: ran(dir, { found: found("allowed", "refused") }) });
  expect(keptNow(dir).state).toBe("passed");
  expect(keptNow(dir, true)).toMatchObject({
    state: "not-run",
    says: "Rules are not checked on the hosted service yet.",
  });
  // Studio's own run has the word where there is one.
  await checkKept(dir, "studio", { run: ran(dir, { found: found("allowed", "allowed") }) });
  expect(keptNow(dir).state).toBe("failed");
  // One that was cut off leaves it to the answer the named command gave.
  const cut = readRules(dir, headOf(dir), "studio") as RulesFile;
  writeRules(dir, headOf(dir), "studio", { ...cut, ended: false, started: 0 });
  expect(keptNow(dir).state).toBe("passed");
  writeFileSync(
    join(dir, "smithable.yml"),
    `${readFileSync(join(dir, "smithable.yml"), "utf8")}\n`,
  );
  expect(keptNow(dir)).toMatchObject({ state: "not-run", says: expect.stringContaining("edits") });
});

test("a run that is cut off, or leaves an example out, is inconclusive", async () => {
  const dir = project();
  await checkKept(dir, "local", {
    run: ran(dir, { why: "The check took too long and was stopped." }),
  });
  expect(kept(dir)).toMatchObject({
    state: "inconclusive",
    says: "The check took too long and was stopped.",
  });
  await checkKept(dir, "local", { run: ran(dir, { found: found("allowed") }) });
  expect(kept(dir).state).toBe("inconclusive");
  // A report any part of which cannot be read is none.
  const good = { rule: "lateCancel", index: 0, found: "allowed" };
  expect(foundIn(JSON.stringify([good]))).toEqual([good]);
  expect(foundIn(JSON.stringify([good, { rule: "lateCancel" }]))).toBeUndefined();
  expect(foundIn(JSON.stringify([good]).slice(0, -3))).toBeUndefined();
  expect(foundIn("")).toBeUndefined();
  // A run that was killed itself never says so: told from the time it started.
  const revision = headOf(dir);
  const file = readRules(dir, revision, "local") as RulesFile;
  writeRules(dir, revision, "local", { ...file, ended: false, started: Date.now() - 3_600_000 });
  expect(kept(dir)).toMatchObject({
    state: "inconclusive",
    says: "The check was cut off before it ended.",
  });
  await checkKept(dir, "local", { run: async () => ({ read: undefined, why: "No copy." }) });
  expect(kept(dir)).toMatchObject({ state: "inconclusive", says: "No copy." });
  // Also where the spec's own check fails, which blocks the checks that need it.
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\nmodels: 3\n");
  commit(dir, "a spec that cannot be read");
  await checkKept(dir, "local", { run: async () => ({ read: undefined, why: "No copy." }) });
  let v: Verification | undefined;
  verify(dir, captureIo(), {
    onResult: (one) => {
      v = one;
    },
  });
  expect(checkOf(v as Verification, "spec").state).toBe("failed");
  expect(checkOf(v as Verification, "kept").says).toBe("No copy.");
});

test("a run overtaken by a newer change leaves the newer one not run", async () => {
  const dir = project();
  const old = git(dir, ["rev-parse", "HEAD"]).out.trim();
  let next = "";
  await checkKept(dir, "local", {
    run: async () => {
      next = commit(dir, "a newer change");
      // Nothing waits for a run: another writer gets its turn at once.
      expect(withProjectMutationSync(dir, () => "free")).toBe("free");
      return ran(dir, { found: found("allowed", "refused") })();
    },
  });
  expect(kept(dir, old).state).toBe("passed");
  expect(kept(dir, next).state).toBe("not-run");
});

test("an older run that ends late changes nothing", async () => {
  const dir = project();
  let end = () => {};
  const held = new Promise<void>((done) => {
    end = done;
  });
  let started = () => {};
  const running = new Promise<void>((done) => {
    started = done;
  });
  const older = checkKept(dir, "local", {
    run: async () => {
      started();
      await held;
      return ran(dir, { found: found("allowed", "refused") })();
    },
  });
  await running;
  expect(kept(dir)).toMatchObject({ state: "not-run", says: "Being checked now." });
  await checkKept(dir, "local", { run: ran(dir, { found: found("allowed", "allowed") }) });
  end();
  await older;
  expect(kept(dir).state).toBe("failed");
});

test("another check's result does not put back what the rules' own run found", async () => {
  const dir = project();
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const before = resultFor(dir, revision, environment("local"), "tests");
  await checkKept(dir, "local", { run: ran(dir, { found: found("allowed", "refused") }) });
  setCheck(before, "tests", "failed", "1 of 2 tests failed.");
  keep(dir, before);
  expect(kept(dir).state).toBe("passed");
  expect(checkOf(readKept(dir, revision, "local") as Verification, "tests").state).toBe("failed");
});

test("a result another engine made counts as not run, and a new run replaces it", async () => {
  const dir = project();
  const once = () =>
    checkKept(dir, "local", { run: ran(dir, { found: found("allowed", "refused") }) });
  await once();
  const file = readRules(dir, headOf(dir), "local") as RulesFile;
  writeRules(dir, headOf(dir), "local", { ...file, engine: "0.0.0-other" });
  expect(kept(dir).state).toBe("not-run");
  await once();
  expect(kept(dir).state).toBe("passed");
});

test("a run is of the revision it was started for, also when a newer one is there", async () => {
  const dir = project();
  const old = headOf(dir);
  const next = commit(dir, "a newer change");
  const of: string[] = [];
  const answer = ran(dir, { found: found("allowed", "refused") });
  await checkKept(dir, "local", {
    revision: old,
    run: async (_, revision) => {
      of.push(revision);
      return answer();
    },
  });
  expect(of).toEqual([old]);
  expect(kept(dir, old).state).toBe("passed");
  expect(kept(dir, next).state).toBe("not-run");
});

/** Runs of these commits asked for after each change, the first held until `end` is called. */
function inTurn(dir: string) {
  const of: string[] = [];
  let end = () => {};
  const held = new Promise<void>((done) => {
    end = done;
  });
  const answer = ran(dir, {
    found: found("allowed", "refused"),
    tests: { id: "tests", kind: "unit", state: "passed", says: "Passed." },
  });
  const ask = (revision: string) =>
    checkKept(dir, "local", {
      revision,
      run: async (_, at) => {
        of.push(at);
        if (of.length === 1) await held;
        return answer();
      },
    });
  return { of, ask, end: () => end() };
}

test("five commits in a row have at most two runs, the last one of the last commit", async () => {
  const dir = project();
  const { of, ask, end } = inTurn(dir);
  const mark = () => {
    const v = resultFor(dir, headOf(dir), environment("local"), "change");
    setCheck(v, "tests", "not-run", "Checking.", { evidence: { pendingSince: Date.now() } });
    keep(dir, v);
  };
  mark();
  const commits = [headOf(dir)];
  const first = ask(headOf(dir));
  await vi.waitFor(() => expect(of).toHaveLength(1));
  for (const message of ["second", "third", "fourth", "fifth"]) {
    commits.push(commit(dir, message));
    mark();
    // Its process has nothing more to do: the one that checks goes on with the newest.
    expect(await ask(headOf(dir))).toBeUndefined();
    expect(kept(dir)).toMatchObject({
      state: "not-run",
      says: "Waits for the check of an earlier change.",
    });
  }
  end();
  await first;
  expect(of).toEqual([commits[0], commits[4]]);
  expect(commits.map((one) => kept(dir, one).state)).toEqual([
    "passed",
    "not-run",
    "not-run",
    "not-run",
    "passed",
  ]);
  expect(kept(dir, commits[2]).says).toBe("Not checked: a newer change came right after.");
  const tests = commits.map((id) => checkOf(readKept(dir, id, "local") as Verification, "tests"));
  expect(tests.map((c) => c.state)).toEqual(["passed", "not-run", "not-run", "not-run", "passed"]);
  expect(tests[2]?.says).toContain("a newer change");
  expect(tests.every((c) => !c.evidence?.pendingSince)).toBe(true);
  // The turn is free again.
  const next = commit(dir, "sixth");
  await ask(next);
  expect(of).toEqual([commits[0], commits[4], next]);
});

test("a commit asked for after a newer one is passed over", async () => {
  const dir = project();
  const old = headOf(dir);
  const next = commit(dir, "a newer change");
  const { of, ask, end } = inTurn(dir);
  end();
  await ask(next);
  await ask(old);
  expect(of).toEqual([next]);
  expect(kept(dir, old).says).toBe("Not checked: a newer change came right after.");
  expect(kept(dir, next).state).toBe("passed");
});

test("a commit the project was taken back to is checked, though a newer one was", async () => {
  const dir = project();
  const old = headOf(dir);
  const next = commit(dir, "a newer change");
  const { of, ask, end } = inTurn(dir);
  end();
  await ask(next);
  expect(git(dir, ["reset", "-q", "--hard", old]).ok).toBe(true);
  await ask(old);
  expect(of).toEqual([next, old]);
  expect(kept(dir, old).state).toBe("passed");
});

test("a commit of another branch, asked for late, does not take the place of the one the app is at", async () => {
  const dir = project();
  const { of, ask, end } = inTurn(dir);
  const start = headOf(dir);
  const first = ask(start);
  await vi.waitFor(() => expect(of).toHaveLength(1));
  const other = commit(dir, "on another branch");
  expect(git(dir, ["checkout", "-q", "-b", "mine", start]).ok).toBe(true);
  const now = commit(dir, "where the app is");
  await ask(now);
  await ask(other);
  end();
  await first;
  expect(of).toEqual([start, now]);
  expect(kept(dir, now).state).toBe("passed");
});

test("what a person's own check found stays while the change waits, and when it is passed over", async () => {
  const dir = project();
  const { of, ask, end } = inTurn(dir);
  const first = ask(headOf(dir));
  await vi.waitFor(() => expect(of).toHaveLength(1));
  const second = commit(dir, "second");
  await checkKept(dir, "local", { run: ran(dir, { found: found("allowed", "refused") }) });
  expect(kept(dir, second).state).toBe("passed");
  await ask(second);
  expect(kept(dir, second).state).toBe("passed");
  await ask(commit(dir, "third"));
  expect(kept(dir, second).state).toBe("passed");
  end();
  await first;
});

test("a check whose process is gone, or that has hung, holds up no later one", async () => {
  const dir = project();
  const { of, ask, end } = inTurn(dir);
  end();
  const gone = spawnSync(process.execPath, ["-e", ""]).pid;
  const turn = join(dir, "data/.smithable/kept-turn.json");
  mkdirSync(join(dir, "data/.smithable"), { recursive: true });
  for (const by of [
    { pid: gone, since: Date.now() },
    { pid: process.pid, since: Date.now() - 3_600_000 },
  ]) {
    const waited = headOf(dir);
    const next = { run: "1", revision: waited, where: "local" };
    writeFileSync(turn, JSON.stringify({ newest: waited, by, next }));
    const now = commit(dir, "a later change");
    await ask(now);
    expect(of.at(-1)).toBe(now);
    expect(kept(dir, now).state).toBe("passed");
  }
  expect(of).toHaveLength(2);
});

test("a check that waits says so only while the process it waits for is there", async () => {
  const dir = project();
  const { of, ask, end } = inTurn(dir);
  end();
  const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    stdio: "ignore",
  });
  const over = new Promise((done) => holder.once("exit", done));
  try {
    mkdirSync(join(dir, "data/.smithable"), { recursive: true });
    writeFileSync(
      join(dir, "data/.smithable/kept-turn.json"),
      JSON.stringify({
        newest: headOf(dir),
        by: { pid: holder.pid, since: Date.now(), on: processPlace() },
      }),
    );
    await ask(commit(dir, "while another process checks"));
    expect(of).toHaveLength(0);
    expect(kept(dir)).toMatchObject({
      state: "not-run",
      says: "Waits for the check of an earlier change.",
    });
  } finally {
    holder.kill("SIGKILL");
    await over;
  }
  // Another machine with the same folder cannot know: a process number is its own machine's.
  const file = readRules(dir, headOf(dir), "local") as RulesFile;
  writeRules(dir, headOf(dir), "local", { ...file, on: "another-machine" });
  expect(kept(dir)).toMatchObject({ says: "Waits for the check of an earlier change." });
  writeRules(dir, headOf(dir), "local", file);
  // Nobody goes on with it now: said at once, with the command that does.
  expect(kept(dir)).toMatchObject({
    state: "inconclusive",
    says: "The check was cut off before it ended.",
    reason: "Run smithable verify --kept.",
  });
});

test("a package linked from another folder is not the revision's: nothing is told", async () => {
  const outside = tempDir("smithable-linked-");
  const said = async (link: (dir: string) => void) => {
    const dir = project();
    link(dir);
    await checkKept(dir, "local");
    expect(kept(dir).state).toBe("inconclusive");
    return kept(dir).says;
  };
  const inside = (folder: string) => (dir: string) => {
    mkdirSync(join(dir, folder, "@acme"), { recursive: true });
    symlinkSync(outside, join(dir, folder, "@acme/prices"));
  };
  expect(await said(inside("node_modules"))).toContain("@acme/prices is linked from another");
  // As pnpm keeps what a package needs, beside it.
  expect(await said(inside("node_modules/.pnpm/shop@1.0.0/node_modules"))).toContain(
    "@acme/prices is linked from another",
  );
  expect(await said(inside("node_modules/shop/node_modules"))).toContain(
    "@acme/prices is linked from another",
  );
  expect(await said((dir) => symlinkSync(outside, join(dir, "node_modules")))).toContain(
    "folder node_modules is linked from another",
  );
});

test("a copy that cannot be made says so, and is not left as being checked", async () => {
  const dir = project();
  // A temporary folder that takes nothing.
  const full = tempDir("smithable-full-");
  chmodSync(full, 0o500);
  vi.stubEnv("TMPDIR", full);
  try {
    await checkKept(dir, "local");
  } finally {
    chmodSync(full, 0o700);
  }
  expect(kept(dir)).toMatchObject({
    state: "inconclusive",
    says: expect.stringMatching(/^The check could not be run: /),
  });
});

test("a revision that had the rule still has it once a later one does not", async () => {
  const dir = project();
  const old = headOf(dir);
  const v = resultFor(dir, old, environment("local"), "change");
  keptAtFirst(dir, v);
  keep(dir, v);
  rmSync(join(dir, "smithable.kept.yml"));
  commit(dir, "the rule is dropped");
  expect(checkOf(readKept(dir, old, "local") as Verification, "kept").state).toBe("not-run");
  expect(kept(dir).state).toBe("not-configured");
});

test("an app without a rule has nothing to check, and the hosted service says it does not", async () => {
  const none = project("smithableKept: 0.1\n");
  const { ir, auth } = loadSpec(none, quiet);
  if (!ir || !auth) throw new Error("the project's files cannot be read");
  await checkKept(none, "local", { run: async () => ({ read: { ir, auth, rules: [] } }) });
  expect(kept(none).state).toBe("not-configured");
  const bare = project("");
  const never = vi.fn();
  await checkKept(bare, "local", { run: never });
  verify(bare, captureIo(), { json: true });
  expect(kept(bare).state).toBe("not-configured");
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "small");
  const dir = project();
  await checkKept(dir, undefined, { run: never });
  const v = resultFor(dir, headOf(dir), environment(), "change");
  expect(checkOf(v, "kept").says).toMatch(/hosted service/);
  keptAtFirst(dir, v);
  expect(checkOf(v, "kept").says).toMatch(/hosted service/);
  expect(never).not.toHaveBeenCalled();
});

test("each commit a writer makes is told once, after it has let the project go", async () => {
  const dir = project();
  const told: string[] = [];
  afterProjectChange((root, revision) => {
    told.push(revision);
    // Free again: a new writer gets its turn.
    void withProjectMutation(root, async () => {});
  });
  await withProjectMutation(dir, async () => commit(dir, "a change"));
  await withProjectMutation(dir, async () => {});
  await expect(
    withProjectMutation(dir, async () => {
      throw new Error("refused");
    }),
  ).rejects.toThrow("refused");
  expect(told).toEqual([headOf(dir)]);
});

test("with edits not committed, verify --kept runs nothing and says why", async () => {
  const dir = project();
  writeFileSync(join(dir, "notes.md"), "not committed");
  const io = captureIo();
  expect(await run(["verify", "--kept", "--dir", dir], io)).toBe(1);
  expect(io.stderr).toContain("commit");
  expect(readRules(dir, headOf(dir), "local")).toBeUndefined();
});

test("the commit told is the writer's own, also when another one commits right after", async () => {
  const dir = project();
  const told: string[] = [];
  afterProjectChange((_, revision) => told.push(revision));
  // The project is free from COMMIT on: another process commits at once.
  const exec = DatabaseSync.prototype.exec;
  let mine = "";
  const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    exec.call(this, sql);
    if (sql === "COMMIT") commit(dir, "another writer's");
  });
  try {
    await withProjectMutation(dir, async () => {
      mine = commit(dir, "mine");
    });
    withProjectMutationSync(dir, () => {
      mine = `${mine} ${commit(dir, "mine again")}`;
    });
  } finally {
    spy.mockRestore();
  }
  expect(told.join(" ")).toBe(mine);
});

test("verify --kept refuses a place it does not know", async () => {
  const io = captureIo();
  expect(
    await run(["verify", "--kept", "--where", "../elsewhere", "--dir", project()], io),
  ).not.toBe(0);
  expect(io.stderr).toContain("local, studio or hosted");
});

test.each(["local", "hosted"] as const)(
  "the %s worker keeps rules and tests separate and leaves deeper answers alone",
  async (where) => {
    const dir = project();
    if (where === "hosted") vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
    mkdirSync(join(dir, "src/custom"), { recursive: true });
    writeFileSync(join(dir, "src/custom/price.test.ts"), "");
    writeFileSync(join(dir, ".gitignore"), "data\nnode_modules\n");
    const revision = commit(dir, "test the price");
    mkdirSync(join(dir, "node_modules/vitest"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules/vitest/vitest.mjs"),
      `
    import { existsSync, mkdirSync, writeFileSync } from "node:fs";
    const report = process.env.SMITHABLE_KEPT_REPORT;
    if (report) {
      writeFileSync(report, JSON.stringify(${JSON.stringify(found("allowed", "refused"))}));
      mkdirSync("data", {recursive: true});
      writeFileSync("data/leftover", "");
      writeFileSync("tried", "");
    } else {
      if (!existsSync("tried") || ["data/leftover","kept.vitest.config.ts","src/generated/kept.test.ts",
        "src/generated/kept-guard.ts","src/generated/kept-cases.json"].some(existsSync)) process.exit(2);
      writeFileSync(process.argv[process.argv.indexOf("--outputFile.json") + 1],
        JSON.stringify({numPassedTests: 1, numFailedTests: 0}));
    }
  `,
    );
    const v = resultFor(dir, revision, environment(where), "change");
    keptAtFirst(dir, v);
    markOwnTests(dir, v);
    keep(dir, v);
    const raw = () => readFileSync(keptPath(dir, revision, where), "utf8");
    const saved = raw();
    const before = captureIo();
    expect(await run(["verify", "--dir", dir], before)).toBe(0);
    expect(before.stdout).toContain("The spec has no errors.");
    expect(raw()).toBe(saved);
    const elapsed = await checkKept(dir, where, { revision });
    const answer = readKept(dir, revision, where) as Verification;
    if (where === "hosted") {
      expect(elapsed).toBeUndefined();
      expect(checkOf(answer, "tests").state).toBe("not-run");
      expect(checkOf(answer, "tests").evidence?.pendingSince).toBeUndefined();
      expect(before.stdout).toContain("when the app is published");
      expect(readRules(dir, revision, where, "tests")).toBeUndefined();
      expect(readRules(dir, revision, where)).toBeUndefined();
      return;
    }
    expect(before.stdout).toContain("being checked");
    expect(checkOf(answer, "tests").state, checkOf(answer, "tests").says).toBe("passed");
    expect(checkOf(answer, "kept").state).toBe("passed");
    expect(readRules(dir, revision, where, "tests")?.started).toBeGreaterThan(
      readRules(dir, revision, where)?.started ?? Infinity,
    );
    const after = captureIo();
    expect(await run(["verify", "--dir", dir], after)).toBe(0);
    expect(after.stdout).toContain("1 of 1 tests passed. Other tests have not run.");
    expect(raw()).toBe(saved);
    setCheck(v, "tests", "failed", "A later run failed.");
    keep(dir, v);
    expect(checkOf(readKept(dir, revision, where) as Verification, "tests").state).toBe("failed");
  },
);

test("the committed revision alone selects the app's tests", () => {
  const dir = project();
  const file = join(dir, "src/custom/wip.test.ts");
  mkdirSync(join(dir, "src/custom"), { recursive: true });
  writeFileSync(file, "");
  const v = resultFor(dir, headOf(dir), environment("local"), "change");
  markOwnTests(dir, v);
  expect(checkOf(v, "tests").evidence?.pendingSince).toBeUndefined();
  const revision = commit(dir, "include the test");
  rmSync(file);
  const added = resultFor(dir, revision, environment("local"), "change");
  markOwnTests(dir, added);
  expect(checkOf(added, "tests").evidence?.pendingSince).toBeDefined();
});

test("the rules have a saved answer while the app's own tests are still running", async () => {
  const dir = project();
  mkdirSync(join(dir, "src/custom"), { recursive: true });
  writeFileSync(join(dir, "src/custom/price.test.ts"), "");
  const revision = commit(dir, "test the price");
  const v = resultFor(dir, revision, environment("local"), "change");
  markOwnTests(dir, v);
  keep(dir, v);
  let during: RulesFile | undefined;
  await checkKept(dir, "local", {
    revision,
    run: async (_root, _at, _asked, startTests) => {
      const result = await ran(dir, { found: found("allowed", "refused") })();
      await startTests?.(result);
      during = readRules(dir, revision, "local");
      expect(readRules(dir, revision, "local", "tests")?.ended).toBeFalsy();
      return { read: undefined, why: "The test process stopped." };
    },
  });
  expect(during?.ended).toBe(true);
  expect(during?.check.state).toBe("passed");
  expect(readRules(dir, revision, "local")).toEqual(during);
});
