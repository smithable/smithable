import { noKeptRule, setCheck, unverified } from "@smithable/core";
import { expect, test, vi } from "vitest";
import {
  checkLines,
  KEPT_WAIT,
  keptPending,
  nextDepth,
  resultPending,
  ruleLines,
  smithTestFinding,
  verifiedLine,
} from "./verified";

const applied = () => {
  const v = unverified("base", { where: "studio", engine: "0.0.0" }, "change");
  v.revision = "a".repeat(40);
  for (const id of ["spec", "generate", "migrate"] as const) setCheck(v, id, "passed", "Fine.");
  setCheck(v, "data", "passed", "12 of 12 customers kept their values.");
  setCheck(v, "outside", "not-configured", "Nothing goes outside the app.");
  // As every change is told: here an app that keeps no rule.
  noKeptRule(v);
  return v;
};

test("the one line in Code mode: applied, data, then the deepest check not run, never a check not run as passed", () => {
  expect(verifiedLine(applied(), true)).toBe(
    "Change applied. Data preserved. Browser flow not tested.",
  );
  const v = applied();
  setCheck(v, "data", "failed", "3 of 12 customers lost their phone");
  expect(verifiedLine(v, true)).toBe(
    "Change applied. Data not preserved: 3 of 12 customers lost their phone.",
  );
  const refused = unverified("base", { where: "studio", engine: "0.0.0" }, "change");
  setCheck(refused, "spec", "failed", "The spec has errors.");
  expect(verifiedLine(refused, true)).toBe("Change not applied. Spec failed: The spec has errors.");
  const tested = applied();
  tested.depth = "tests";
  setCheck(tested, "typecheck", "passed", "Fine.");
  setCheck(tested, "tests", "inconclusive", "The tests did not finish.");
  expect(verifiedLine(tested, true)).toBe(
    "Change applied. Data preserved. Tests inconclusive: The tests did not finish.",
  );
});

test("a kept rule is told by its run alone: never green before it has ended", () => {
  const v = applied();
  setCheck(v, "kept", "not-run", "Being checked now.");
  expect(keptPending(v)).toBe(true);
  expect(verifiedLine(v, true)).toBe(
    "Change applied. Data preserved. Rules you keep: Being checked now. Browser flow not tested.",
  );
  setCheck(v, "kept", "passed", "Late cancel: still as you confirmed (3 of 3).");
  expect(keptPending(v)).toBe(false);
  // An undo is shown before its result is written: it is asked for again until then.
  expect(resultPending(undefined)).toBe(true);
  expect(resultPending(v)).toBe(false);
  expect(verifiedLine(v, true)).toBe(
    "Change applied. Data preserved. Late cancel: still as you confirmed (3 of 3). Browser flow not tested.",
  );
  setCheck(
    v,
    "kept",
    "failed",
    "As the class starts, a member could cancel. You said they may not.",
  );
  expect(verifiedLine(v, true)).toBe(
    "Change applied. Data preserved. Rules you keep failed: As the class starts, a member could cancel. You said they may not.",
  );
  // No rule: nothing to say, and nothing to wait for. Hosted: none is run, so none is waited for.
  setCheck(v, "kept", "not-configured", "The app has no rule you asked to keep checked.");
  expect(keptPending(v)).toBe(false);
  expect(verifiedLine(v, true)).toBe("Change applied. Data preserved. Browser flow not tested.");
  const hosted = applied();
  hosted.environment.where = "hosted";
  setCheck(hosted, "kept", "not-run", "Rules are not checked on the hosted service yet.");
  expect(keptPending(hosted)).toBe(false);
  expect(verifiedLine(hosted, true)).toContain("Rules are not checked on the hosted service yet.");
});

test("two kept rules are listed each with its own answer", () => {
  const v = applied();
  const rules = [
    { rule: "a", asked: "A.", state: "passed", says: "Holds." },
    { rule: "b", asked: "B.", state: "failed", says: "Does not." },
  ] as never[];
  setCheck(v, "kept", "failed", "Of the 2 rules", { evidence: { rules } });
  expect(ruleLines(v)).toEqual([
    { name: "a", text: "“A.” Holds.", failed: false },
    { name: "b", text: "“B.” Does not.", failed: true },
  ]);
});

test("the checks behind it in Code mode, and the depth Test it runs next", () => {
  const lines = checkLines(applied(), true);
  expect(lines.find((l) => l.id === "data")?.text).toBe(
    "Data: passed. 12 of 12 customers kept their values.",
  );
  expect(lines.find((l) => l.id === "browser")?.text).toMatch(/^Browser flow: not run \(/);
  expect(nextDepth(applied())).toBe("tests");
  const deep = applied();
  deep.depth = "browser";
  expect(nextDepth(deep)).toBeUndefined();
});

/** Every state each check can have, as the hosts write them: with commands, exit codes and file names. */
const everyState = () => {
  const found = [];
  for (const id of applied().checks.map((c) => c.id))
    for (const state of [
      "passed",
      "failed",
      "inconclusive",
      "not-run",
      "not-configured",
    ] as const) {
      const v = applied();
      setCheck(
        v,
        id,
        state,
        // Only the owner's own rules, and what the counts say, are said on.
        id === "kept"
          ? "It says so."
          : id === "data"
            ? "Values were lost: TimeOff.startsAt 3 → 1. Removed with the spec's change: LostItem (4)."
            : "The spec failed (exit 1): smithable validate.",
        {
          reason: "Not part of depth change: run smithable verify --depth tests.",
        },
      );
      found.push(v);
    }
  return [unverified("base", { where: "hosted", engine: "0.0.0" }, "change"), ...found];
};

test("outside Code mode no check names a depth, a command, a file or itself", () => {
  for (const v of everyState())
    for (const text of [verifiedLine(v, false), ...checkLines(v, false).map((l) => l.text)]) {
      expect(text).not.toMatch(
        /depth|smithable|spec|exit|generate|migrat|type check|browser flow/i,
      );
      expect(text).not.toMatch(/[a-z][A-Z]/);
      expect(text).toMatch(/^[A-Z0-9].*[.!?]$/);
    }
});

test("an owner's line: saved, the records, then what is wrong or not tested", () => {
  const line = (v: ReturnType<typeof applied>) => verifiedLine(v, false);
  const v = applied();
  expect(line(v)).toBe(
    "Saved. Your records were kept. The app has not been tested after this change.",
  );
  // Tested, but not in a browser; then what the change makes the app send, and nothing when it sends nothing.
  setCheck(v, "tests", "passed", "3 of 3 tests passed.");
  expect(line(v)).toBe(
    "Saved. Your records were kept. The app has not been tried in a browser after this change.",
  );
  setCheck(v, "browser", "passed", "Fine.");
  setCheck(v, "outside", "not-run", "Not run.");
  expect(line(v)).toBe("Saved. Your records were kept.");
  v.consequences.push({ about: "outside", says: "It sends mail.", undo: "full" } as never);
  expect(line(v)).toBe("Saved. Your records were kept. What the app sends has not been checked.");

  // What the change was to remove is never said to be kept.
  const less = applied();
  setCheck(
    less,
    "data",
    "passed",
    "12 customers kept their values, apart from what the change was confirmed to remove (Customer.phone 12 → 9).",
  );
  expect(line(less)).toContain("Your records were kept, apart from what this change removes.");
  setCheck(less, "data", "passed", "Removed with the spec's change: LostItem (4).");
  expect(line(less)).toContain("Your records were kept, apart from what this change removes.");

  const lost = applied();
  setCheck(lost, "data", "failed", "Values were lost: Customer.phone 12 → 9.");
  expect(line(lost)).toBe("Saved. Values were lost: Phone of Customer 12 → 9.");
  expect(checkLines(less, false).map((l) => l.text)).toContain(
    "Removed with the change: Lost item (4).",
  );
  const broken = applied();
  setCheck(broken, "typecheck", "failed", "The app's type check failed (exit 2).");
  expect(line(broken)).toBe(
    "Saved. Your records were kept. The app's code does not fit together after the change.",
  );
  // A rule that no longer holds hides no other failure.
  setCheck(broken, "kept", "failed", "A member could cancel late.");
  expect(line(broken)).toBe(
    "Saved. Your records were kept. The app's code does not fit together after the change. Rules you keep failed: A member could cancel late.",
  );
  const refused = unverified("base", { where: "studio", engine: "0.0.0" }, "change");
  setCheck(refused, "spec", "failed", "The spec has errors.");
  expect(line(refused)).toBe(
    "The change was not made. The change does not fit the rest of the app.",
  );
});

test("an owner's list says what each check found, and never one that was not run as found", () => {
  const texts = (v: ReturnType<typeof applied>) => checkLines(v, false).map((l) => l.text);
  const lines = texts(applied());
  expect(lines).toContain("The change fits the rest of the app.");
  expect(lines).toContain("12 of 12 customers kept their values.");
  expect(lines).toContain("Not checked: whether the app works when it is used in a browser.");
  expect(lines).not.toContain("The app works when it is used in a browser.");
  // A browser that worked is said of the steps tried, and one that is not there is not left out.
  const tried = applied();
  setCheck(tried, "browser", "passed", "Fine.");
  expect(texts(tried)).toContain("The steps tried in a browser worked.");
  setCheck(tried, "tests", "passed", "3 of 3 tests passed.");
  expect(texts(tried)).toContain("The app's own tests that were run passed.");
  setCheck(tried, "tests", "failed", "2 of 9 tests failed.", { evidence: { ran: 9, failed: 2 } });
  setCheck(tried, "browser", "not-configured", "No sampleusers.");
  expect(texts(tried)).toContain("2 of the app's own tests failed.");
  expect(texts(tried)).toContain(
    "Not checked: whether the app works when it is used in a browser.",
  );
  setCheck(tried, "tests", "failed", "1 test file could not run.", { evidence: { ran: 9 } });
  expect(texts(tried)).toContain("Some of the app's own tests could not run.");
  // A rule the owner keeps is said in their words in both modes.
  const kept = applied();
  setCheck(kept, "kept", "failed", "As the class starts, a member could cancel.");
  expect(texts(kept)).toContain(
    "Rules you keep failed: As the class starts, a member could cancel.",
  );
});

test("a saved change names the failed test and its file in both modes", () => {
  const v = applied();
  const failure = "price includes delivery (src/custom/price.test.ts)";
  setCheck(v, "tests", "failed", `1 of 2 tests failed. ${failure}.`, {
    evidence: { failed: 1, ran: 2, failures: [failure] },
  });
  for (const code of [true, false]) {
    expect(verifiedLine(v, code)).toContain(failure);
    expect(
      checkLines(v, code)
        .map((line) => line.text)
        .join(" "),
    ).toContain(failure);
  }
});

test("local changes refresh pending tests and Smith reads the same revision before saying done", async () => {
  const v = applied();
  const revision = v.revision;
  setCheck(v, "tests", "not-run", "Checking the app's own tests.", {
    evidence: { pendingSince: Date.now() },
  });
  expect(resultPending(v)).toBe(true);
  expect(verifiedLine(v, false)).toContain("Checking");
  const failed = structuredClone(v);
  setCheck(failed, "tests", "failed", "price (src/custom/price.test.ts)", {
    evidence: { failures: ["price (src/custom/price.test.ts)"] },
  });
  expect(resultPending(failed)).toBe(false);
  const read = vi
    .fn()
    .mockResolvedValueOnce({ [revision]: v })
    .mockResolvedValueOnce({ [revision]: failed });
  vi.useFakeTimers();
  try {
    const answer = smithTestFinding(revision, read);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await answer).toContain("price (src/custom/price.test.ts)");
    expect(read.mock.calls).toEqual([[[revision]], [[revision]]]);
    setCheck(failed, "tests", "inconclusive", "Vitest did not write a report.");
    const finding = await smithTestFinding(revision, async () => ({ [revision]: failed }));
    expect(finding).not.toContain("Vitest");
    expect(finding).toContain("It could not be told whether the app's own tests pass.");
    setCheck(failed, "tests", "not-run", "Not run.");
    expect(await smithTestFinding(revision, async () => ({ [revision]: failed }))).toContain(
      "whether the app's own tests pass",
    );
    setCheck(failed, "tests", "passed", "Passed.");
    expect(await smithTestFinding(revision, async () => ({ [revision]: failed }))).toBeUndefined();
    const unavailable = smithTestFinding(revision, async () => ({}));
    await vi.advanceTimersByTimeAsync(KEPT_WAIT);
    expect(await unavailable).toContain("Check the test result");
  } finally {
    vi.useRealTimers();
  }
});

test("the app's own tests leave the whole change to test", () => {
  const v = applied();
  setCheck(v, "tests", "passed", "1 of 1 tests passed.", { evidence: { ownOnly: true } });
  expect(verifiedLine(v, false)).toContain("The change as a whole has not been tested.");
  expect(verifiedLine(v, true)).toContain("Other tests have not run.");
  expect(checkLines(v, true).find((c) => c.id === "tests")?.text).toContain(
    "Other tests have not run.",
  );
  expect(
    checkLines(v, false)
      .map((c) => c.text)
      .join(" "),
  ).toContain("Other tests have not run.");
  expect(nextDepth(v)).toBe("tests");
});

test.each(["studio", "hosted"] as const)(
  "a skipped %s check explains why in both modes",
  (where) => {
    const v = applied();
    v.environment.where = where;
    const says =
      where === "hosted"
        ? "The app's own tests run when the app is published."
        : "Not checked: a newer change came right after.";
    setCheck(v, "tests", "not-run", says, { evidence: { ownOnly: true } });
    setCheck(v, "browser", "not-configured", "No browser.");
    expect(resultPending(v)).toBe(false);
    expect(verifiedLine(v, true)).not.toContain("Tests not run.");
    for (const code of [true, false]) {
      expect(verifiedLine(v, code)).toContain(says);
      expect(
        checkLines(v, code)
          .map((c) => c.text)
          .join(" "),
      ).toContain(says);
    }
    expect(nextDepth(v)).toBe("tests");
  },
);

test("Smith retries a missing result and leaves a new request alone", async () => {
  const v = applied();
  const { revision } = v;
  setCheck(v, "tests", "passed", "Passed.");
  const read = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({})
    .mockResolvedValue({ [revision]: v });
  vi.useFakeTimers();
  try {
    const answer = smithTestFinding(revision, read);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await answer).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(3);
    let current = true;
    read.mockResolvedValueOnce({});
    const previous = smithTestFinding(revision, read, () => current);
    current = false;
    await vi.advanceTimersByTimeAsync(1000);
    await previous;
    expect(read).toHaveBeenCalledTimes(4);
  } finally {
    vi.useRealTimers();
  }
});
