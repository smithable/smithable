// The commits of main a full run covers (T4838, docs/ci.md): from the last one an earlier full run covered to its own.
// Prints "<from>..<to>", both whole hashes, <from> itself not in it. ci.yml puts that in the name of the job
// `covers`, where `gh run view --json jobs` shows it.
//
// An earlier run covered its commit when its `full-result` ended, green or red: a red run has tested what it
// covers, and is a fault to mend, not a gap. A run that was replaced while it waited, was cancelled or still goes has
// covered nothing, so the next one reaches back past it. What cannot be read counts as not covered or, where nothing is
// known, the run claims only what its own push brought: a gap that is reported is better than one that is not.
// Every check of the run waits for the job this is in, so all questions to GitHub together have one minute; after it
// the answer is the short one.
// (env GH_TOKEN, GITHUB_REPOSITORY, BEFORE: main's commit before the push, if a push started it; COVERED_RANGE_MS: another
// limit, for the tests)
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const HASH = /^[0-9a-f]{40}$/;
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const deadline = Date.now() + Number(process.env.COVERED_RANGE_MS ?? 60_000);
const late = () => Date.now() >= deadline;
const api = (path) => {
  if (late()) throw new Error("GitHub took too long");
  return JSON.parse(
    execFileSync("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/actions/${path}`], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: Math.max(deadline - Date.now(), 1),
      killSignal: "SIGKILL",
    }),
  );
};

/** Whether the run tested its commit to an end. */
function ended(run) {
  try {
    const { jobs } = api(`runs/${run.id}/jobs?per_page=100`);
    const [result, second] = jobs.filter((job) => job.name === "full-result");
    return !second && ["success", "failure"].includes(result?.conclusion);
  } catch (error) {
    // No time left for the others either.
    if (late()) throw error;
    console.error(`covered-range: run ${run.id} could not be read: ${error.message}`);
    return false;
  }
}

/** Main's commits before this one, newest first: its own line, not the commits of the branches merged. */
const earlier = git("rev-list", "--first-parent", "-n", "500", "HEAD").split("\n").slice(1);

function lastCovered() {
  const { workflow_runs: runs } = api("workflows/ci.yml/runs?branch=main&per_page=100");
  // A fork's branch may be called main too. A push that started nothing leaves a run of skipped jobs alone, one for each
  // merge: not asked about, or a day of them would be looked up one by one.
  const full = runs.filter(
    (run) =>
      ["push", "schedule", "workflow_dispatch"].includes(run.event) &&
      run.status === "completed" &&
      !["cancelled", "skipped"].includes(run.conclusion),
  );
  return earlier.find((sha) => full.some((run) => run.head_sha === sha && ended(run)));
}

let from;
try {
  from = lastCovered();
} catch (error) {
  console.error(`covered-range: main's runs could not be read: ${error.message}`);
}
const before = process.env.BEFORE ?? "";
from ??= HASH.test(before) && earlier.includes(before) ? before : earlier[0];
const to = git("rev-parse", "HEAD");
if (!HASH.test(from ?? "") || !HASH.test(to)) {
  console.error("covered-range: no commit before this one is known.");
  process.exit(1);
}
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `Covers ${from}..${to}:\n\n\`\`\`text\n${git("log", "--first-parent", "--format=%H %s", `${from}..${to}`)}\n\`\`\`\n`,
  );
console.log(`${from}..${to}`);
