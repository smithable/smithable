// Whether every browser walk's file a pull request changes has passed a run with that content (T4790):
// for scripts/merge-green.sh. The push no longer asks for a run on the machine, so the merge does.
//   node scripts/walk-merge.mjs <owner/name> <pull request> <head sha>     in a clone of the repository
// A run counts when the file at the commit it tested is the file at the head: one asked for with
// scripts/ci-one.sh (.github/workflows/one.yml), the full check's own job (ci.yml), or one here that
// scripts/walk-record.mjs noted. A commit trailer "Walk-not-run: <reason>" excuses the content it was
// made with. Exit 0: every one has, or none is changed. 3: a run that can say so is going. 1: refuse,
// with the reason; also whenever GitHub's answer or the commits cannot be read.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { checkWalks, WAY_OUT, walksAt } from "./walk-record.mjs";

const ONE = ".github/workflows/one.yml";
const CI = ".github/workflows/ci.yml";
/** The walk a job ran, as scripts/walk-record.mjs names it, from the names the two workflows give. */
export function walkOf(job) {
  if (/^(one app|full-apps) [a-z0-9]/.test(job)) return "<an example that runs the changed step>";
  return /^(?:one studio|full-studio) (walk|look)$/.exec(job)?.[1].replace(/^/, "studio:");
}

/**
 * The verdict for the changed files: `files` as checkWalks gives them, `runs` the branch's workflow
 * runs, `jobsOf` a run's jobs, `blobAt` a file's content at a commit (undefined: not there; null: the
 * commit cannot be had, so its run can count against the file, not for it) and `partOf` the walks the
 * file was part of there: one that did not import it yet says nothing of it. A pass noted here counts
 * until a run asked for by name fails after it. A run that is going is waited for also when
 * an earlier one passed: it can fail. The pair apps a file names (`pairs`) must each have passed on
 * `head` itself, in a job of their own: no other app's run and no note from here counts (T6084).
 */
export function walksPassed(files, runs, jobsOf, blobAt, partOf, head) {
  const jobs = new Map();
  const jobsIn = (run) => {
    if (!jobs.has(run.id)) jobs.set(run.id, jobsOf(run.id));
    return jobs.get(run.id);
  };
  const lacks = [];
  const said = [];
  let going;
  for (const { file, blob, walks, ran, at } of files) {
    let passed;
    let gone;
    // The newest answer of each job asked for by itself: a walk that failed after it passed is red.
    const newest = new Map();
    for (const run of runs) {
      if (![ONE, CI].includes(run.path) || run.conclusion === "skipped") continue;
      const tested = blobAt(run.head_sha, file);
      const unread = tested === null;
      if (unread) gone ??= run;
      else if (tested !== blob) continue;
      const able = unread ? walks : walks.filter((w) => partOf(run.head_sha, file).includes(w));
      if (!able.length) continue;
      const listed = jobsIn(run);
      const mine = listed.filter((job) => able.includes(walkOf(job.name)));
      for (const job of mine) {
        if (unread && job.conclusion === "success") continue;
        if (job.conclusion === "success") passed ??= { job, run };
        if (run.path !== ONE || !["success", "failure", "timed_out"].includes(job.conclusion))
          continue;
        const last = newest.get(job.name);
        if (!last || Date.parse(job.completed_at) > Date.parse(last.job.completed_at))
          newest.set(job.name, { job, run });
      }
      if (run.status !== "completed" && mayRun(run, listed, mine)) going ??= run;
    }
    const red = [...newest.values()].find(
      ({ job }) =>
        job.conclusion !== "success" && !(ran && Date.parse(at) > Date.parse(job.completed_at)),
    );
    if (red) lacks.push(`${file}: "${red.job.name}" failed with it (run ${red.run.id})`);
    else if (ran) said.push(`${file} passed here (${ran})`);
    else if (passed) said.push(`${file} passed "${passed.job.name}" (run ${passed.run.id})`);
    else
      lacks.push(
        `${file}: no run has passed with it; run ${walks[0]}${gone ? ` (the commit run ${gone.id} tested is gone)` : ""}`,
      );
  }
  for (const name of new Set(files.flatMap((f) => f.pairs ?? []))) {
    let passed;
    let newest;
    for (const run of runs) {
      if (![ONE, CI].includes(run.path) || run.conclusion === "skipped") continue;
      if (run.head_sha !== head) continue;
      const listed = jobsIn(run);
      const mine = listed.filter((job) =>
        [`one app ${name}`, `full-apps ${name}`].includes(job.name),
      );
      for (const job of mine) {
        if (job.conclusion === "success") passed ??= { job, run };
        if (run.path !== ONE || !["success", "failure", "timed_out"].includes(job.conclusion))
          continue;
        if (!newest || Date.parse(job.completed_at) > Date.parse(newest.job.completed_at))
          newest = { job, run };
      }
      if (run.status !== "completed" && mayRun(run, listed, mine)) going ??= run;
    }
    if (newest && newest.job.conclusion !== "success")
      lacks.push(`${name}: "${newest.job.name}" failed on this head (run ${newest.run.id})`);
    else if (passed) said.push(`${name} passed "${passed.job.name}" (run ${passed.run.id})`);
    else lacks.push(`${name}: no run of it has passed on this head; run scripts/ci-one.sh ${name}`);
  }
  if (going)
    return { verdict: "wait", why: [`run ${going.id} is ${going.status}`, ...lacks].join("; ") };
  if (!lacks.length) return { verdict: "pass", why: said.join("; ") };
  return { verdict: "refuse", why: lacks.join("; ") };
}

/** Whether a run that is going can still say how one of the walks went. */
function mayRun(run, listed, mine) {
  // The jobs of a matrix are listed only once its plan has ended, and the plan once what it needs
  // has; a plan that is skipped or failed makes none.
  const plan = listed.find((job) => job.name === (run.path === ONE ? "plan" : "full-plan"));
  if (plan?.status !== "completed") return true;
  if (plan.conclusion !== "success") return false;
  // The full check's two matrices are listed apart, so only its end says what else it runs.
  if (run.path === CI) return true;
  // A run by name has one job.
  if (mine.length) return mine.some((job) => job.status !== "completed");
  return !listed.some((job) => /^one (app|studio) [a-z0-9]/.test(job.name));
}

const EXIT = { pass: 0, wait: 3, refuse: 1 };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [repo, pr, head] = process.argv.slice(2);
  const quiet = { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] };
  const git = (...args) => execFileSync("git", args, quiet).trim();
  const api = (...args) => JSON.parse(execFileSync("gh", ["api", ...args], quiet));
  const pages = (path) => api("--paginate", "--slurp", path);
  const held = new Map();
  let said;
  try {
    said = judge();
  } catch (error) {
    const lines = `${error.stderr || error.message}`.trim().split("\n");
    said = {
      verdict: "refuse",
      why: `whether its walks passed could not be read: ${lines[0]}`,
    };
  }
  if (said.why) console.log(said.why);
  process.exitCode = EXIT[said.verdict];

  function judge() {
    let origin = "";
    try {
      origin = git("remote", "get-url", "origin").replace(/\.git$/, "");
    } catch {
      // Not in a clone at all.
    }
    if (!origin.endsWith(`/${repo}`) && !origin.endsWith(`:${repo}`)) {
      if (!hasWalks()) return { verdict: "pass" };
      return {
        verdict: "refuse",
        why: `whether it changes a walk cannot be seen here: run this in a clone of ${repo}`,
      };
    }
    const fetch = () =>
      git("fetch", "-q", "origin", "+refs/heads/main:refs/remotes/origin/main", head);
    try {
      fetch();
    } catch {
      // Another session's fetch in the same repository can hold the ref for a moment (T5778).
      fetch();
    }
    const base = git("merge-base", "refs/remotes/origin/main", head);
    const files = checkWalks(base, head).filter((f) => !f.reason);
    if (!files.length) return { verdict: "pass" };
    const pull = api(`repos/${repo}/pulls/${pr}`);
    const branch = encodeURIComponent(pull.head.ref);
    const runs = pages(`repos/${repo}/actions/runs?branch=${branch}&per_page=100`)
      .flatMap((page) => page.workflow_runs)
      // Another repository's branch can have the same name.
      .filter((run) => run.head_repository?.full_name === pull.head.repo?.full_name);
    const parts = new Map();
    const verdict = walksPassed(
      files,
      runs,
      (id) =>
        pages(`repos/${repo}/actions/runs/${id}/jobs?per_page=100`).flatMap((page) => page.jobs),
      (commit, file) => {
        if (!have(commit)) return null;
        return git("ls-tree", "--full-tree", commit, "--", file).split(/\s/)[2];
      },
      (commit, file) => {
        if (!parts.has(commit)) parts.set(commit, walksAt(commit));
        return parts.get(commit).get(file) ?? [];
      },
      head,
    );
    if (verdict.verdict === "refuse")
      verdict.why += `. Run it with scripts/ci-one.sh <example | studio:walk | studio:look> --pr ${pr}, or give the content a commit trailer "${WAY_OUT}: <reason>"`;
    return verdict;
  }

  /** Whether a commit is here, fetched when it is not: a force-push leaves a run's commit behind. */
  function have(commit) {
    if (!held.has(commit)) {
      const look = () => git("cat-file", "-e", `${commit}^{commit}`);
      try {
        look();
        held.set(commit, true);
      } catch {
        try {
          git("fetch", "-q", "origin", commit);
          look();
          held.set(commit, true);
        } catch {
          held.set(commit, false);
        }
      }
    }
    return held.get(commit);
  }

  /** Whether the repository has walks at all; anything but a plain "not found" is an error. */
  function hasWalks() {
    try {
      api(`repos/${repo}/contents/scripts/walk-record.mjs`);
      return true;
    } catch (error) {
      if (/HTTP 404/.test(error.stderr)) return false;
      throw error;
    }
  }
}
