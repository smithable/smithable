// What a change verified, in Studio's words (docs/design/change-verified.md §5.2, A 236): one
// short line in a fixed order (applied or not; data; then a failed or inconclusive check if any,
// else the deepest check not run, leaving the outside out unless something would fire), and the
// checks behind it. Never a check that was not run said as passed. Outside Code mode both are said
// in an owner's words, without commands or technical labels. A failing test names its file.
import { type Check, type CheckId, humanize, type Verification } from "@smithable/core";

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

/** What each check finds, to an owner: true when it passed, and what is not known until it has run. */
const FINDS: Record<CheckId, string> = {
  spec: "the change fits the rest of the app",
  generate: "the app was made again with the change",
  migrate: "there is room for your records as they are now",
  data: "your records were kept",
  surface: "your own code uses only what it may",
  dependencies: "what the app is built with is in place",
  typecheck: "the app's code fits together",
  tests: "the app's own tests pass",
  kept: "the rules you keep still hold",
  browser: "the app works when it is used in a browser",
  outside: "what the app sends goes where it should",
};

/** What a failed check means to an owner. The others say it themselves, in words an owner reads. */
const FAILED: Partial<Record<CheckId, string>> = {
  spec: "The change does not fit the rest of the app.",
  generate: "The app could not be made again with the change.",
  migrate: "The change could not be made to where your records are kept.",
  surface: "Your own code uses something it may not.",
  dependencies: "What the app is built with could not be put in place.",
  typecheck: "The app's code does not fit together after the change.",
  browser: "The app did not work as it should when it was tried in a browser.",
  outside: "What the app sends did not go where it should.",
};

/** The data's own counts, with the names as words: "Phone number of Customer (4)". */
const dataSays = (says: string) =>
  sentence(
    says
      .replace("Removed with the spec's change", "Removed with the change")
      .replace(/\b([A-Z]\w*)\.([a-z]\w*)/g, (_, m, f) => `${humanize(f)} of ${humanize(m)}`)
      .replace(/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+/g, humanize),
  );

const sentence = (text: string) => {
  const said = text.charAt(0).toUpperCase() + text.slice(1);
  return /[.!?:]$/.test(said) ? said : `${said}.`;
};

/** A check that failed or could not tell, to an owner. */
function ownerProblem(c: Check): string {
  if (c.state !== "failed") return `It could not be told whether ${FINDS[c.id]}.`;
  if (c.id === "data") return dataSays(c.says);
  if (c.id === "tests" && c.evidence?.failures?.length) return c.says;
  if (c.id === "tests")
    return c.evidence?.failed
      ? `${c.evidence.failed} of the app's own tests failed.`
      : "Some of the app's own tests could not run.";
  return FAILED[c.id] ?? sentence(c.says);
}

/** Not run; a browser that is not there to run it is the same to an owner. */
const untested = (c: Check) =>
  c.state === "not-run" || (c.id === "browser" && c.state === "not-configured");

/** Kept, and never more than that: what the change was to remove is not said to be there. */
const ownerData = (data: Check) =>
  /apart from what the change was confirmed to remove|Removed with the/.test(data.says)
    ? "Your records were kept, apart from what this change removes."
    : "Your records were kept.";

/** The change makes the app send something: only then is a check of it missed. */
const sends = (v: Verification) => v.consequences.some((c) => c.about === "outside");

/** What an owner has not had tested: nothing yet, else the browser, else what the app sends. */
function ownerNotTested(v: Verification): string[] {
  const missed = (id: CheckId) => v.checks.some((c) => c.id === id && untested(c));
  const tests = v.checks.find((c) => c.id === "tests");
  if (tests?.evidence?.ownOnly && tests.state === "passed")
    return ["The app's own tests passed. The change as a whole has not been tested."];
  if (tests?.evidence?.ownOnly || tests?.evidence?.pendingSince) return [tests.says];
  if (missed("tests")) return ["The app has not been tested after this change."];
  if (missed("browser")) return ["The app has not been tried in a browser after this change."];
  return missed("outside") && sends(v) ? ["What the app sends has not been checked."] : [];
}

/** The one line to an owner: "Saved. Your records were kept. The app has not been tested after this change." */
function ownerLine(v: Verification): string {
  const check = (id: CheckId) => v.checks.find((c) => c.id === id);
  const applied = v.revision !== "";
  const parts = [applied ? "Saved." : "The change was not made."];
  const data = check("data");
  if (data?.state === "passed") parts.push(ownerData(data));
  else if (data?.state === "failed" || data?.state === "inconclusive")
    parts.push(ownerProblem(data));
  else if (applied) parts.push("Your records were not checked.");
  const wrong = v.checks.filter((c) => c.state === "failed" || c.state === "inconclusive");
  const bad = wrong.find((c) => c.id !== "data" && c.id !== "kept");
  if (bad) parts.push(ownerProblem(bad));
  // The rules are the owner's own, so they are said alike in both modes.
  const kept = check("kept");
  if (applied && kept && kept.state !== "not-configured") parts.push(sentence(keptSays(kept)));
  if (!wrong.length) parts.push(...ownerNotTested(v));
  return parts.join(" ");
}

const keptSays = (c: Check) =>
  c.state === "passed"
    ? c.says
    : c.state === "not-run"
      ? `${LABEL.kept}: ${c.says}`
      : `${LABEL.kept} ${STATE[c.state]}: ${c.says}`;

/** One check to an owner; none for one the app has nothing for. */
function ownerCheck(c: Check, v: Verification): string | undefined {
  if (c.id === "outside" && c.state === "not-run" && !sends(v)) return undefined;
  if (c.evidence?.ownOnly && c.state === "passed")
    return "The app's own tests passed. Other tests have not run.";
  if (c.evidence?.pendingSince || (c.evidence?.ownOnly && c.state === "not-run")) return c.says;
  if (c.id !== "kept" && untested(c)) return `Not checked: whether ${FINDS[c.id]}.`;
  if (c.state === "not-configured")
    return c.id === "outside"
      ? "Nothing goes outside the app."
      : c.id === "tests"
        ? "The app has no tests of its own."
        : undefined;
  if (c.id === "kept") return sentence(keptSays(c));
  if (c.state !== "passed") return ownerProblem(c);
  if (c.id === "data") return dataSays(c.says);
  // Only what was run is known to work: the tests that name the change, the steps that were tried.
  if (c.id === "tests") return "The app's own tests that were run passed.";
  return c.id === "browser" ? "The steps tried in a browser worked." : sentence(FINDS[c.id]);
}

/** The one line; in Code mode "Change applied. Data preserved. Browser flow not tested." */
export function verifiedLine(v: Verification, codeMode: boolean): string {
  if (!codeMode) return ownerLine(v);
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
  const tests = check("tests");
  if (tests?.state === "not-run" && (tests.evidence?.ownOnly || tests.evidence?.pendingSince))
    parts.push(tests.says);
  if (tests?.state === "passed" && tests.evidence?.ownOnly)
    parts.push("The app's own tests passed. Other tests have not run.");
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
          !c.evidence?.ownOnly &&
          !c.evidence?.pendingSince &&
          (c.id !== "outside" || sends(v)),
      );
    if (deepest) parts.push(notRun(deepest.id));
  }
  return parts.map((p) => (/[.!?:]$/.test(p) ? p : `${p}.`)).join(" ");
}

/** Each check in its order: what it found, or in Code mode its state, what it says and why. */
export function checkLines(
  v: Verification,
  codeMode: boolean,
): { id: CheckId; text: string; state: Check["state"] }[] {
  if (!codeMode)
    return v.checks.flatMap((c) => {
      const text = ownerCheck(c, v);
      return text ? [{ id: c.id, state: c.state, text }] : [];
    });
  // An app without a rule to keep has nothing to say of it.
  const said = v.checks.filter((c) => c.id !== "kept" || c.state !== "not-configured");
  return said.map((c) => {
    const { id, state, evidence } = c;
    let text = `${LABEL[id]}: ${STATE[state]}`;
    if (state !== "not-run" || id === "kept" || evidence?.pendingSince || evidence?.ownOnly)
      text += `. ${c.says}`;
    if (state === "passed" && evidence?.ownOnly) text += " Other tests have not run.";
    if (c.reason && state !== "passed") text += ` (${c.reason})`;
    if (evidence?.ran !== undefined)
      text += ` ${evidence.ran} ran${evidence.failed ? `, ${evidence.failed} failed` : ""}.`;
    return { id, state, text };
  });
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
export const resultPending = (v: Verification | undefined): boolean =>
  !v || keptPending(v) || v.checks.some((c) => c.id === "tests" && !!c.evidence?.pendingSince);

/** Smith can tell the owner the change is saved immediately. Only the result on that
 * commit can say the tests passed, even if the app has since been changed again. */
export async function smithTestFinding(
  revision: string,
  read: (ids: string[]) => Promise<Record<string, Verification>>,
  current = () => true,
): Promise<string | undefined> {
  const unknown = "The change was saved. Check the test result in Changes.";
  const until = Date.now() + KEPT_WAIT;
  while (current() && Date.now() < until) {
    const result = await read([revision]).catch(() => undefined);
    const v = result?.[revision];
    // A failed read or a result not yet written can be tried again.
    if (v) {
      if (v.revision !== revision) return unknown;
      const tests = v.checks.find((c) => c.id === "tests");
      if (tests?.state === "passed") return undefined;
      if (!tests?.evidence?.pendingSince) {
        const finding = tests && ownerCheck(tests, v);
        return finding ? `The change was saved. ${finding}` : unknown;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return unknown;
}

/** The depth "Test it" runs next, or none when the deepest has run. */
export function nextDepth(v: Verification): "tests" | "browser" | undefined {
  return v.depth === "change" || v.checks.some((c) => c.evidence?.ownOnly)
    ? "tests"
    : v.depth === "tests"
      ? "browser"
      : undefined;
}
