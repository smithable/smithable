// What a change verified, in Studio's words (docs/design/change-verified.md §5.2, A 236): one
// short line in a fixed order (applied or not; data; then a failed or inconclusive check if any,
// else the deepest check not run, leaving the outside out unless something would fire), and the
// checks behind it. Never a check that was not run said as passed.
import type { Check, CheckId, Verification } from "@smithable/core";

export const LABEL: Record<CheckId, string> = {
  spec: "Spec",
  generate: "Generate",
  migrate: "Migration",
  data: "Data",
  surface: "Your own code",
  dependencies: "Dependency setup",
  typecheck: "Type check",
  tests: "Tests",
  kept: "Rules you keep",
  browser: "Browser flow",
  outside: "Outside the app",
};

const STATE: Record<Check["state"], string> = {
  passed: "passed",
  failed: "failed",
  "not-run": "not run",
  inconclusive: "inconclusive",
  "not-configured": "not configured",
};

/** A check that is not run, said as such: "Browser flow not tested." */
const notRun = (id: CheckId) =>
  id === "browser" ? "Browser flow not tested." : `${LABEL[id]} not run.`;

/** The one line: "Change applied. Data preserved. Browser flow not tested." */
export function verifiedLine(v: Verification): string {
  const check = (id: CheckId) => v.checks.find((c) => c.id === id);
  const applied = v.revision !== "";
  const parts = [applied ? "Change applied." : "Change not applied."];
  const data = check("data");
  if (data?.state === "passed") parts.push("Data preserved.");
  else if (data?.state === "failed") parts.push(`Data not preserved: ${data.says}`);
  else if (data?.state === "inconclusive") parts.push("Data inconclusive.");
  else if (applied) parts.push("Data not checked.");
  const bad = v.checks.find(
    (c) => c.id !== "data" && (c.state === "failed" || c.state === "inconclusive"),
  );
  if (bad) parts.push(`${LABEL[bad.id]} ${STATE[bad.state]}: ${bad.says}`);
  // The rules the owner keeps, in their own words: what the run said, or that it has not (§5).
  const kept = check("kept");
  if (applied && kept && kept !== bad && kept.state !== "not-configured")
    parts.push(kept.state === "passed" ? kept.says : `${LABEL.kept}: ${kept.says}`);
  // After a failure the deeper checks are not the next thing to say.
  if (!bad && data?.state !== "failed" && data?.state !== "inconclusive") {
    // The deepest check not run, the outside only when something would fire.
    const deepest = [...v.checks]
      .reverse()
      .find(
        (c) =>
          c.state === "not-run" &&
          c.id !== "data" &&
          c.id !== "kept" &&
          (c.id !== "outside" || v.consequences.some((x) => x.about === "outside")),
      );
    if (deepest) parts.push(notRun(deepest.id));
  }
  return parts.map((p) => (/[.!?:]$/.test(p) ? p : `${p}.`)).join(" ");
}

/** Each check in its order, with its state, what it says and why. */
export function checkLines(
  v: Verification,
): { id: CheckId; text: string; state: Check["state"] }[] {
  // An app without a rule to keep has nothing to say of it.
  const said = v.checks.filter((c) => c.id !== "kept" || c.state !== "not-configured");
  return said.map((c) => ({
    id: c.id,
    state: c.state,
    text: `${LABEL[c.id]}: ${STATE[c.state]}${c.state === "not-run" && c.id !== "kept" ? "" : `. ${c.says}`}${
      c.reason && c.state !== "passed" ? ` (${c.reason})` : ""
    }${c.evidence?.ran !== undefined ? ` ${c.evidence.ran} ran${c.evidence.failed ? `, ${c.evidence.failed} failed` : ""}.` : ""}`,
  }));
}

/** Each kept rule with its own state, when there are more than the check's one line tells. */
export function ruleLines(v: Verification): { name: string; text: string; failed: boolean }[] {
  const rules = v.checks.find((c) => c.id === "kept")?.evidence?.rules ?? [];
  return rules.length < 2
    ? []
    : rules.map((r) => ({
        name: r.rule,
        text: `“${r.asked}” ${r.says}`,
        failed: r.state === "failed",
      }));
}

/** The longest a run of the kept rules is waited for: its own three minutes, and its start. */
export const KEPT_WAIT = 4 * 60_000;

/**
 * Whether the kept rules' answer is still to come: they run once the change is answered
 * (keep-checking.md §4), so the result read first has none. On the hosted service none comes.
 */
export const keptPending = (v: Verification): boolean =>
  v.revision !== "" &&
  v.environment.where !== "hosted" &&
  v.checks.some((c) => c.id === "kept" && c.state === "not-run");

/**
 * Whether the newest change has more to tell: its rules' answer, or its whole result. An undo's is
 * written only once the preview has its database back, after Changes already shows it.
 */
export const resultPending = (v: Verification | undefined): boolean => !v || keptPending(v);

/** The depth "Test it" runs next, or none when the deepest has run. */
export function nextDepth(v: Verification): "tests" | "browser" | undefined {
  return v.depth === "change" ? "tests" : v.depth === "tests" ? "browser" : undefined;
}
