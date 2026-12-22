import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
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
import {
  afterProjectChange,
  withProjectMutation,
  withProjectMutationSync,
} from "./project-mutation.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { loadSpec } from "./validate.js";
import { environment, keep, readKept, resultFor, verify } from "./verify.js";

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
const kept = (dir: string, revision = git(dir, ["rev-parse", "HEAD"]).out.trim()) =>
  checkOf(readKept(dir, revision, "local") as Verification, "kept");

afterEach(() => {
  afterProjectChange(undefined);
  vi.unstubAllEnvs();
});

test("a run's answers are kept for its revision, and a later change starts with none", async () => {
  const dir = project();
  await checkKept(dir, "local", ran(dir, { found: found("allowed", "refused") }));
  expect(kept(dir)).toMatchObject({
    state: "passed",
    evidence: { ran: 1, failed: 0, rules: [{ rule: "lateCancel", state: "passed" }] },
  });
  const next = commit(dir, "another change");
  expect(readKept(dir, next, "local")).toBeUndefined();
  expect(checkOf(resultFor(dir, next, environment("local"), "change"), "kept").state).toBe(
    "not-run",
  );
});

test("a run that is cut off, or leaves an example out, is inconclusive", async () => {
  const dir = project();
  await checkKept(dir, "local", ran(dir, { why: "The check took too long and was stopped." }));
  expect(kept(dir)).toMatchObject({
    state: "inconclusive",
    says: "The check took too long and was stopped.",
  });
  await checkKept(dir, "local", ran(dir, { found: found("allowed") }));
  expect(kept(dir).state).toBe("inconclusive");
  // Half a line, as a run that was stopped while writing leaves it, is no answer.
  expect(foundIn('{"rule":"lateCancel","index":0,"found":"allowed"}\n{"rule":"late')).toHaveLength(
    1,
  );
});

test("a run overtaken by a newer change leaves the newer one not run", async () => {
  const dir = project();
  const old = git(dir, ["rev-parse", "HEAD"]).out.trim();
  let next = "";
  await checkKept(dir, "local", async () => {
    next = commit(dir, "a newer change");
    return ran(dir, { found: found("allowed", "refused") })();
  });
  expect(kept(dir, old).state).toBe("passed");
  expect(readKept(dir, next, "local")).toBeUndefined();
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
  const older = checkKept(dir, "local", async () => {
    started();
    await held;
    return ran(dir, { found: found("allowed", "refused") })();
  });
  await running;
  expect(kept(dir)).toMatchObject({ state: "not-run", says: "Being checked now." });
  await checkKept(dir, "local", ran(dir, { found: found("allowed", "allowed") }));
  end();
  await older;
  expect(kept(dir).state).toBe("failed");
});

test("another check's result does not put back what the rules' own run found", async () => {
  const dir = project();
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const before = resultFor(dir, revision, environment("local"), "tests");
  await checkKept(dir, "local", ran(dir, { found: found("allowed", "refused") }));
  setCheck(before, "tests", "failed", "1 of 2 tests failed.");
  keep(dir, before);
  expect(kept(dir).state).toBe("passed");
  expect(checkOf(readKept(dir, revision, "local") as Verification, "tests").state).toBe("failed");
});

test("a result another engine made counts as not run", async () => {
  const dir = project();
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  await checkKept(dir, "local", ran(dir, { found: found("allowed", "refused") }));
  const v = readKept(dir, revision, "local") as Verification;
  v.environment.engine = "0.0.0-other";
  keep(dir, v, undefined, true);
  expect(kept(dir).state).toBe("not-run");
});

test("an app without a rule has nothing to check, and the hosted service says it does not", async () => {
  const none = project("smithableKept: 0.1\n");
  const run = vi.fn();
  await checkKept(none, "local", run);
  expect(kept(none).state).toBe("not-configured");
  const bare = project("");
  verify(bare, captureIo(), { json: true });
  expect(kept(bare).state).toBe("not-configured");
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "small");
  const dir = project();
  await checkKept(dir, undefined, run);
  const hosted = readKept(dir, git(dir, ["rev-parse", "HEAD"]).out.trim(), "hosted");
  expect(checkOf(hosted as Verification, "kept")).toMatchObject({ state: "not-run" });
  const v = resultFor(dir, "", environment(), "change");
  keptAtFirst(dir, v);
  expect(checkOf(v, "kept").says).toMatch(/hosted service/);
  expect(run).not.toHaveBeenCalled();
});

test("each commit a writer makes is told once, after it has let the project go", async () => {
  const dir = project();
  const told: string[] = [];
  afterProjectChange((root) => {
    told.push(root);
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
  expect(told).toHaveLength(1);
});

test("an undo waits for a result being written instead of being refused", async () => {
  const dir = project();
  const url = JSON.stringify(new URL("../dist/project-mutation.js", import.meta.url).href);
  const other = spawn(process.execPath, [
    "--input-type=module",
    "-e",
    `const { withProjectMutation } = await import(${url});
     await withProjectMutation(${JSON.stringify(dir)}, async () => {
       console.log("held");
       await new Promise((done) => setTimeout(done, 400));
     });`,
  ]);
  await once(other.stdout, "data");
  expect(withProjectMutationSync(dir, () => "done")).toBe("done");
  await once(other, "exit");
});

test("verify --kept refuses a place it does not know", async () => {
  const io = captureIo();
  expect(
    await run(["verify", "--kept", "--where", "../elsewhere", "--dir", project()], io),
  ).not.toBe(0);
  expect(io.stderr).toContain("local, studio or hosted");
});
