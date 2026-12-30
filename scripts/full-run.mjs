// Whether a pull request labelled full-ci or all-apps has the full run it asks for (T4643): for
// scripts/merge-green.sh, which would otherwise go by the status `check` alone, and that one can be
// green from a run before the label was added while the ordered full run is still going.
//   node scripts/full-run.mjs <owner/name> <pull request> <head sha>
// Exit 0: no such label, or its full run is green on this head. 3: it is going. 4: no run has
// started since the label was added. 1: refuse, with the reason; also whenever GitHub's answer
// cannot be read.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const LABELS = ["full-ci", "all-apps"];
const WORKFLOW = ".github/workflows/ci.yml";
/** The name ci.yml gives its plan's step: the labels the run was started with. */
const PLAN = /^Plan the full check:((?: full-ci)?(?: all-apps)?)$/;
const wantedOf = (pull) => pull.labels.map((l) => l.name).filter((name) => LABELS.includes(name));
const at = (time) => {
  const ms = Date.parse(time);
  if (Number.isNaN(ms)) throw new Error(`GitHub gave no time: ${time}`);
  return ms;
};

/**
 * The verdict, from GitHub's answers as they are: the pull request, its issue's events, the head's
 * workflow runs, and `jobsOf` for a run's jobs. Runs are placed by when they were made, never by
 * their number: of two made together the cancelled one can have the higher.
 */
export function fullRun(pull, events, runs, head, jobsOf) {
  const wanted = wantedOf(pull);
  if (pull.head.sha !== head)
    return { verdict: "refuse", why: `the head is ${pull.head.sha} by now` };
  if (!wanted.length) return { verdict: "pass", why: "no full run is asked for" };
  const named = wanted.join(" and ");
  let since = 0;
  for (const name of wanted) {
    const added = events.filter((e) => e.event === "labeled" && e.label?.name === name);
    if (!added.length) return { verdict: "refuse", why: `when ${name} was added cannot be seen` };
    since = Math.max(since, ...added.map((e) => at(e.created_at)));
  }
  // A run whose every job was skipped says nothing either way, nor does one cancelled before it had a job (T5469): a
  // pull request opened with two labels starts three runs in a second or two, and only one goes on.
  const asked = runs.filter(
    (r) =>
      r.path === WORKFLOW &&
      r.event === "pull_request" &&
      r.head_sha === head &&
      // The same commit can be another pull request's head, with labels of its own.
      r.pull_requests.some((p) => p.number === pull.number) &&
      r.conclusion !== "skipped" &&
      at(r.created_at) >= since &&
      !(r.conclusion === "cancelled" && jobsOf(r.id).total_count === 0),
  );
  if (!asked.length)
    return { verdict: "missing", why: `no run has started since ${named} was added` };
  const shared = asked.find((r) => r.pull_requests.length > 1);
  if (shared)
    return {
      verdict: "refuse",
      why: `run ${shared.id} is another pull request's too: it cannot be told whose labels it had`,
    };
  const going = asked.find((r) => r.status !== "completed");
  if (going) return { verdict: "wait", why: `its full run ${going.id} is ${going.status}` };
  const green = Math.max(
    ...asked.filter((r) => r.conclusion === "success").map((r) => at(r.created_at)),
  );
  // A run cancelled by one made with it is no result; a failed one is, until a later run is green.
  const bad = asked.find((r) =>
    r.conclusion === "cancelled"
      ? at(r.created_at) > green
      : r.conclusion !== "success" && at(r.created_at) >= green,
  );
  if (bad) return { verdict: "refuse", why: `its full run ${bad.id} ended ${bad.conclusion}` };
  // Two made in the same second can have been started with different labels: one has to have had them all.
  let said;
  for (const run of asked.filter((r) => r.conclusion === "success" && at(r.created_at) === green)) {
    said = covered(run, jobsOf(run.id), wanted, head);
    if (said.verdict === "pass") break;
  }
  return said;
}

/** Whether a green run did the whole full check that the labels ask for. */
function covered({ id }, { total_count, jobs }, wanted, head) {
  const refuse = (why) => ({ verdict: "refuse", why: `run ${id} ${why}` });
  if (jobs.length !== total_count) return refuse("does not list all its jobs");
  const result = jobs.filter((j) => j.name === "full-result");
  if (result.length !== 1 || result[0].conclusion !== "success")
    return refuse("is green but did not make the full check");
  const other = jobs.find((j) => !["success", "skipped"].includes(j.conclusion));
  if (other) return refuse(`has ${other.name} ended ${other.conclusion}`);
  const steps = jobs.filter((j) => j.name === "full-plan").flatMap((j) => j.steps ?? []);
  const plans = steps.map((step) => PLAN.exec(step.name)).filter(Boolean);
  const had = plans.length === 1 ? plans[0][1].split(" ") : [];
  const without = wanted.filter((name) => !had.includes(name));
  if (without.length) return refuse(`was not started with ${without.join(" and ")}`);
  return { verdict: "pass", why: `full run ${id} is green on ${head}` };
}

const EXIT = { pass: 0, wait: 3, missing: 4, refuse: 1 };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [repo, pr, head] = process.argv.slice(2);
  const api = (...args) =>
    JSON.parse(
      execFileSync("gh", ["api", ...args], {
        encoding: "utf8",
        maxBuffer: 1 << 28,
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  const pages = (path) => api("--paginate", "--slurp", path);
  let said;
  try {
    const pull = api(`repos/${repo}/pulls/${pr}`);
    const labelled = pull.labels.some((l) => LABELS.includes(l.name));
    said = fullRun(
      pull,
      labelled ? pages(`repos/${repo}/issues/${pr}/events?per_page=100`).flat() : [],
      labelled
        ? pages(`repos/${repo}/actions/runs?head_sha=${head}&per_page=100`).flatMap(
            (p) => p.workflow_runs,
          )
        : [],
      head,
      (id) => {
        const all = pages(`repos/${repo}/actions/runs/${id}/jobs?per_page=100`);
        return { total_count: all[0].total_count, jobs: all.flatMap((p) => p.jobs) };
      },
    );
    // A label added, or a push made, while this was read: look again.
    if (said.verdict === "pass") {
      const now = api(`repos/${repo}/pulls/${pr}`);
      if (now.head.sha !== head || String(wantedOf(now)) !== String(wantedOf(pull)))
        said = { verdict: "wait", why: "its labels or its head changed just now" };
    }
  } catch (error) {
    said = {
      verdict: "refuse",
      why: `whether it needs a full run could not be read: ${String(error.message).split("\n")[0]}`,
    };
  }
  console.log(said.why);
  process.exitCode = EXIT[said.verdict];
}
