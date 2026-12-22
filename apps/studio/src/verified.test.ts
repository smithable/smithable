import { noKeptRule, setCheck, unverified } from "@smithable/core";
import { expect, test } from "vitest";
import {
  checkLines,
  keptPending,
  nextDepth,
  resultPending,
  ruleLines,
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

test("the one line: applied, data, then the deepest check not run, never a check not run as passed", () => {
  expect(verifiedLine(applied())).toBe("Change applied. Data preserved. Browser flow not tested.");
  const v = applied();
  setCheck(v, "data", "failed", "3 of 12 customers lost their phone");
  expect(verifiedLine(v)).toBe(
    "Change applied. Data not preserved: 3 of 12 customers lost their phone.",
  );
  const refused = unverified("base", { where: "studio", engine: "0.0.0" }, "change");
  setCheck(refused, "spec", "failed", "The spec has errors.");
  expect(verifiedLine(refused)).toBe("Change not applied. Spec failed: The spec has errors.");
  const tested = applied();
  tested.depth = "tests";
  setCheck(tested, "typecheck", "passed", "Fine.");
  setCheck(tested, "tests", "inconclusive", "The tests did not finish.");
  expect(verifiedLine(tested)).toBe(
    "Change applied. Data preserved. Tests inconclusive: The tests did not finish.",
  );
});

test("a kept rule is told by its run alone: never green before it has ended", () => {
  const v = applied();
  setCheck(v, "kept", "not-run", "Being checked now.");
  expect(keptPending(v)).toBe(true);
  expect(verifiedLine(v)).toBe(
    "Change applied. Data preserved. Rules you keep: Being checked now. Browser flow not tested.",
  );
  setCheck(v, "kept", "passed", "Late cancel: still as you confirmed (3 of 3).");
  expect(keptPending(v)).toBe(false);
  // An undo is shown before its result is written: it is asked for again until then.
  expect(resultPending(undefined)).toBe(true);
  expect(resultPending(v)).toBe(false);
  expect(verifiedLine(v)).toBe(
    "Change applied. Data preserved. Late cancel: still as you confirmed (3 of 3). Browser flow not tested.",
  );
  setCheck(
    v,
    "kept",
    "failed",
    "As the class starts, a member could cancel. You said they may not.",
  );
  expect(verifiedLine(v)).toBe(
    "Change applied. Data preserved. Rules you keep failed: As the class starts, a member could cancel. You said they may not.",
  );
  // No rule: nothing to say, and nothing to wait for. Hosted: none is run, so none is waited for.
  setCheck(v, "kept", "not-configured", "The app has no rule you asked to keep checked.");
  expect(keptPending(v)).toBe(false);
  expect(verifiedLine(v)).toBe("Change applied. Data preserved. Browser flow not tested.");
  const hosted = applied();
  hosted.environment.where = "hosted";
  setCheck(hosted, "kept", "not-run", "Rules are not checked on the hosted service yet.");
  expect(keptPending(hosted)).toBe(false);
  expect(verifiedLine(hosted)).toContain("Rules are not checked on the hosted service yet.");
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

test("the checks behind it, and the depth Test it runs next", () => {
  const lines = checkLines(applied());
  expect(lines.find((l) => l.id === "data")?.text).toBe(
    "Data: passed. 12 of 12 customers kept their values.",
  );
  expect(lines.find((l) => l.id === "browser")?.text).toMatch(/^Browser flow: not run \(/);
  expect(nextDepth(applied())).toBe("tests");
  const deep = applied();
  deep.depth = "browser";
  expect(nextDepth(deep)).toBeUndefined();
});
