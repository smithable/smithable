import { checkOf, setCheck, type Verification } from "@smithable/core";
import type { Io } from "./io.js";
import { keep, ownTests, verify } from "./verify.js";

/** Only mark the result. The post-commit worker takes the copy after the lock is released. */
export function markOwnTests(dir: string, v: Verification): void {
  if (!v.revision || !ownTests(dir).length) return;
  setCheck(v, "tests", "not-run", "The app's own tests are being checked.", {
    evidence: { pendingSince: Date.now() },
  });
}

/** Undo of the newest change can write a revision outside the normal operation path. */
export function markUndoTests(dir: string, io: Io, studio: boolean): void {
  try {
    if (!ownTests(dir).length) return;
    let v: Verification | undefined;
    verify(
      dir,
      { out: () => {}, err: () => {} },
      {
        where: studio ? "studio" : "local",
        depth: "change",
        onResult: (result) => {
          v = result;
        },
      },
    );
    if (!v?.revision) {
      io.err("The undo was saved but the app's tests could not run.\n");
      return;
    }
    markOwnTests(dir, v);
    keep(dir, v);
    if (!studio) io.out(`${checkOf(v, "tests").says} See smithable verify.\n`);
  } catch {
    io.err("The undo was saved but its test result could not be kept.\n");
  }
}
