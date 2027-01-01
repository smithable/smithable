import { existsSync } from "node:fs";
import { join } from "node:path";
import { checkOf, setCheck, type Verification } from "@smithable/core";
import type { Io } from "./io.js";
import { runVitest, withTestCopy } from "./kept-run.js";
import { readTreeText } from "./secrets.js";
import { removeTree } from "./tree-files.js";
import { keep, ownTests, RULES_MOST, recordTests, testReport, verify } from "./verify.js";

/** Only after commit. Never install packages, run in the working tree or roll a change back. */
export async function testOwnCode(dir: string, v: Verification): Promise<void> {
  try {
    if (!ownTests(dir).length) return;
    await withTestCopy(dir, v.revision, async (copy, prepare) => {
      const files = ownTests(copy);
      if (!files.length) return;
      if (prepare() || !existsSync(join(copy, "node_modules/vitest/vitest.mjs"))) {
        setCheck(
          v,
          "tests",
          "inconclusive",
          "The app's test packages are unavailable. Run smithable verify --depth tests.",
        );
        return;
      }
      removeTree(join(copy, ".git"));
      const report = "own-tests.json";
      removeTree(join(copy, report));
      const code = await runVitest(
        copy,
        ["--reporter", "json", "--outputFile.json", report, "--passWithNoTests=false", ...files],
        RULES_MOST,
      );
      if (code === undefined) {
        setCheck(v, "tests", "inconclusive", "The app's tests took too long and were stopped.");
        return;
      }
      const text = readTreeText(join(copy, report), 8 * 1024 * 1024);
      recordTests(v, files.length, files.length, text ? testReport(copy, files, text, code) : {});
    });
  } catch {
    setCheck(
      v,
      "tests",
      "inconclusive",
      "The app's tests could not run. Run smithable verify --depth tests.",
    );
  }
}

/** Undo writes its own revision outside the normal operation path. */
export async function testUndo(dir: string, io: Io, studio: boolean): Promise<void> {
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
    await testOwnCode(dir, v);
    const tests = checkOf(v, "tests");
    if (tests.state !== "passed") io.out(`${tests.says}\n`);
    keep(dir, v);
  } catch {
    io.err("The undo was saved but its test result could not be kept.\n");
  }
}
