import { checkOf, setCheck, type Verification } from "@smithable/core";
import { git } from "./git.js";
import type { Io } from "./io.js";
import { environment, keep, ownTests, readKept, resultFor } from "./verify.js";

/** Only committed tests can run in the disposable copy, even if the working tree has moved. */
export function markOwnTests(dir: string, v: Verification): void {
  if (!v.revision) return;
  const files = git(dir, ["ls-tree", "-r", "--name-only", "-z", v.revision, "--", "src"]);
  if (!files.ok) {
    setCheck(v, "tests", "inconclusive", "The committed tests could not be listed.");
    return;
  }
  if (
    !ownTests(
      dir,
      files.out.split("\0").filter((file) => file.endsWith(".test.ts")),
    ).length
  )
    return;
  if (v.environment.where === "hosted") {
    setCheck(v, "tests", "not-run", "The app's own tests run when the app is published.", {
      evidence: { ownOnly: true },
    });
    return;
  }
  setCheck(v, "tests", "not-run", "The app's own tests are being checked.", {
    evidence: { ownOnly: true, pendingSince: Date.now() },
  });
}

/** Only a direct revert needs a result here. Inverse operations already recorded theirs. */
export function markUndoTests(dir: string, io: Io, studio: boolean): void {
  try {
    const revision = git(dir, ["rev-parse", "--verify", "HEAD"]).out.trim();
    const env = environment(studio ? "studio" : "local");
    if (
      !revision ||
      readKept(dir, revision, env.where) ||
      (env.where === "studio" && readKept(dir, revision, "local"))
    )
      return;
    const v = resultFor(dir, revision, env, "change");
    markOwnTests(dir, v);
    const tests = checkOf(v, "tests");
    if (!tests.evidence?.ownOnly && tests.state !== "inconclusive") return;
    keep(dir, v);
    if (!studio)
      io.out(`${tests.says}${tests.evidence?.pendingSince ? " See smithable verify." : ""}\n`);
  } catch {
    io.err("The undo was saved but its test result could not be kept.\n");
  }
}
