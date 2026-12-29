// Whether main may take a pull request now (T5511), for scripts/merge-green.sh, just before it merges:
//   node scripts/main-state.mjs <owner/name> <pull request> <head sha> [--docs]
// Main is broken when somebody says so, in the repository variable MAIN_BROKEN, or when the short checks of its last
// run that has finished them are red. Then only the mend merges: the pull requests that MAIN_BROKEN names after
// "mend", as in `gh variable set MAIN_BROKEN --body "mend #2424: the cli does not build"`.
// And two changes that git merges without a clash can still break each other: when main has changed a file that the
// pull request changes too, since the commit of main its green run was built with, main is brought in and checked
// first. Markdown and the embedded *.gen.ts are left out. A snapshot counts (T5778): git merges two changes of one
// without a clash, and it can then hold neither's output. With --docs (plain documents) only the first is asked.
// GitHub's list of main's runs can be hours old (T6697): it is held against main's own commits, and what it lacks is
// asked by commit. A list that is older than main says neither that main is red nor that it is green.
// Exit 0: it may. 1: it may not, with the reason; also whenever GitHub's answer cannot be read.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const WORKFLOW = ".github/workflows/ci.yml";
const SHORT = ["scope", "secrets", "policy", "lint", "build", "units"];
/** The name ci.yml gives the first step of `check`: the commit of main the run was built with. */
const BUILT = /^Built with main ([0-9a-f]{40})$/;
const LEFT_OUT = /(\.md|\.gen\.ts)$/;
/** How many of main's runs are looked through for one with finished short checks. */
const RUNS = 40;
/** How many of main's last commits are looked for in that list, and how often it is asked for again. */
const RECENT = 5;
const AGAIN = 3;

/** Whether the mark names this pull request as the mend: "mend #1", "mend #1, #2". */
export function mends(mark, pr) {
  const named = /\bmend((?:[\s,]+#\d+)+)/i.exec(mark ?? "")?.[1] ?? "";
  return named.match(/\d+/g)?.includes(String(pr)) ?? false;
}

/** What the short checks of one run of main say: "green", "red" with the jobs, or nothing (yet). */
export function shortChecks(jobs) {
  // A job that was cancelled or skipped is no answer: the run before it is asked.
  const bad = jobs
    .filter((j) => SHORT.includes(j.name) && ["failure", "timed_out"].includes(j.conclusion))
    .map((j) => j.name);
  if (bad.length) return { state: "red", failed: bad.join(", ") };
  return jobs.some((j) => j.name === "short-result" && j.conclusion === "success")
    ? { state: "green" }
    : undefined;
}

// Only the dedicated report may fail. An older workflow with a failed planning step
// gives no such evidence, even when the previous full run failed on the same commit.
function repeatsFullFailure(run, jobs) {
  if (run.event !== "schedule" || !/^[0-9a-f]{40}$/.test(run.head_sha)) return false;
  const scopes = jobs.filter((j) => j.name === "scope");
  const steps = scopes[0]?.steps ?? [];
  const failed = steps.filter((s) => !["success", "skipped"].includes(s.conclusion));
  return (
    scopes.length === 1 &&
    scopes[0].conclusion === "failure" &&
    steps.some((s) => s.name === "Full check or short run" && s.conclusion === "success") &&
    failed.length === 1 &&
    failed[0].conclusion === "failure" &&
    failed[0].name === `Repeat scheduled full failure on ${run.head_sha}`
  );
}

/**
 * Whether a workflow runs on every push to main, from its `on`. Undefined for a form that is not read here, so that
 * nothing is guessed: no package reads YAML where this runs. With paths, or for tags alone, it does not.
 */
export function runsOnPush(workflow) {
  const lines = workflow.split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, "").trimEnd());
  const plain = (s) => s.trim().replace(/^(["'])(.*)\1$/, "$2");
  /** The entries of the block at `from`: each key or "- item", what stands beside it, and its own lines. */
  const entries = (block) => {
    const inside = block.filter(Boolean);
    const depth = inside[0]?.search(/\S/);
    const found = [];
    for (const line of inside) {
      if (line.search(/\S/) > depth) found.at(-1).block.push(line);
      else {
        const [, item, key, value] = /^\s*(?:- *(.+)|([^:]+):(?:\s+(.*))?)$/.exec(line) ?? [];
        found.push({ key: plain(item ?? key ?? ""), item: !!item, value: value ?? "", block: [] });
      }
    }
    return found;
  };
  /** The words of "a", "[a, b]" or a block of "- a"; undefined for anything else. */
  const words = (value, block) => {
    const list = value
      ? (/^\[(.*)\]$/.exec(value)?.[1] ?? value).split(",").map(plain).filter(Boolean)
      : entries(block).map((e) => (e.item ? e.key : ""));
    return list.length && list.every((w) => /^[\w./-]+$/.test(w)) ? list : undefined;
  };
  const start = lines.findIndex((l) => /^(["']?)on\1:/.test(l));
  if (start < 0) return undefined;
  const beside = lines[start].replace(/^[^:]*:/, "").trim();
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^\S/.test(l));
  const block = end < 0 ? rest : rest.slice(0, end);
  const events = beside ? [] : entries(block);
  if (beside || events.some((e) => e.item)) return words(beside, block)?.includes("push");
  if (!events.length || events.some((e) => !/^\w+$/.test(e.key))) return undefined;
  const push = events.find((e) => e.key === "push");
  if (!push) return false;
  if (push.value) return undefined;
  const filters = entries(push.block);
  const has = (key) => filters.find((f) => f.key === key);
  if (filters.some((f) => !/^(branches|tags|tags-ignore|paths|paths-ignore)$/.test(f.key)))
    return undefined;
  if (has("paths") || has("paths-ignore")) return false;
  const branches = has("branches");
  return branches ? words(branches.value, branches.block)?.includes("main") : !filters.length;
}

/** The last commits of main itself, newest first, by their first parents; `commit` gives one that the list lacks. */
export function firstParents(commits, commit, most = RECENT) {
  const known = new Map(commits.map((c) => [c.sha, c]));
  const line = [];
  for (let at = commits[0]; at && line.length < most; ) {
    line.push(at.sha);
    const parent = line.length < most ? at.parents[0]?.sha : undefined;
    at = parent && (known.get(parent) ?? commit(parent));
  }
  return line;
}

/**
 * Main's runs, newest first. `cut`: the list held none of main's last commits, so only the runs asked for by commit are
 * given, and nothing is known of those before. `unknown`: those of the last commits, but the newest, that no run was
 * found of; `why`: the list cannot be judged at all.
 */
function runsOfMain(ask) {
  // The commits after the list, so that a merge between the two is a commit without a run, and never the reverse.
  const look = () => {
    const runs = ask.mainRuns();
    const recent = ask.recent();
    return { runs, recent, lacks: recent.filter((sha) => !runs.some((r) => r.head_sha === sha)) };
  };
  let now = look();
  if (!now.lacks.length) return { runs: now.runs };
  // A repository without the workflow has no runs to miss.
  const workflow = ask.workflow();
  const each = workflow === undefined ? false : runsOnPush(workflow);
  if (each === undefined)
    return {
      why: "GitHub's list of main's runs lacks some, and whether each push to main starts one could not be read from ci.yml (runsOnPush in scripts/main-state.mjs)",
    };
  // Such a workflow has no run to miss.
  if (!each) return { runs: now.runs };
  for (let i = 0; now.lacks.length === now.recent.length && i < AGAIN; i++) {
    ask.wait();
    now = look();
  }
  const { runs, recent, lacks } = now;
  const cut = lacks.length === recent.length;
  // In main's own order: a run found by commit stands where its commit does.
  const of = recent.map((sha) =>
    lacks.includes(sha) ? ask.runsOf(sha) : runs.filter((r) => r.head_sha === sha),
  );
  // What stands before them in the list is newer still, when it is the commits that are behind.
  const first = cut ? runs.length : runs.findIndex((r) => recent.includes(r.head_sha));
  const newer = cut ? [] : runs.slice(0, first);
  const older = runs.slice(first).filter((r) => !recent.includes(r.head_sha));
  return {
    runs: [...newer, ...of.flat(), ...older],
    cut,
    recent,
    unknown: recent.filter((_, i) => i && !of[i].length),
  };
}

/** The files both have changed, a renamed one under both its names. */
export function shared(own, main) {
  const names = (files) => files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  const theirs = new Set(names(main));
  return [...new Set(names(own))].filter((f) => theirs.has(f) && !LEFT_OUT.test(f));
}

/**
 * The verdict. `ask` holds GitHub's answers, each asked for when it is needed: mark(), mainRuns(), recent(),
 * workflow(), runsOf(commit), wait(), jobs(run id), pull(), headRuns(), files(), forked(), since(commit).
 */
export function mainState(ask, { pr, head, docs = false }) {
  const refuse = (why) => ({ ok: false, why });
  const { base } = ask.pull();
  if (base.ref !== "main") return { ok: true, why: `it goes into ${base.ref}, not main` };
  const mark = ask.mark()?.trim();
  const mend = mends(mark, pr);
  if (mark && !mend) return refuse(`main is marked as broken ("${mark}"): only its mend merges`);
  if (!mend) {
    let repeated;
    let green = false;
    const { runs, cut, recent = [], unknown = [], why } = runsOfMain(ask);
    if (why) return refuse(why);
    for (const run of runs) {
      // A run speaks for main only when each commit after its own has one too.
      const place = recent.indexOf(run.head_sha);
      const missed = unknown.find((sha) => place < 0 || recent.indexOf(sha) < place);
      if (missed)
        return refuse(
          `GitHub names no run of ${missed.slice(0, 9)} on main, which has one: nothing is known of main until a later one has finished. Try again in a few minutes`,
        );
      const jobs = ask.jobs(run.id);
      const said = shortChecks(jobs);
      if (said?.failed === "scope" && repeatsFullFailure(run, jobs)) {
        repeated ??= run.head_sha;
        continue;
      }
      if (said?.state === "red")
        return refuse(
          `main is red: ${said.failed} failed in run ${run.id}, on ${run.head_sha.slice(0, 9)}. Only its mend merges, once the orchestrator or HA has named it (docs/ci.md). The mend's merge starts a run on main, and main opens again when its short checks are green`,
        );
      if (said) {
        green = true;
        if (run.head_sha === repeated) repeated = undefined;
        break;
      }
    }
    if (cut && !green)
      return refuse(
        "GitHub's list of main's runs is older than main, and no finished run was found by its last commits: that says nothing about main. Try again in a few minutes",
      );
    if (repeated) return refuse(`no green short checks found for ${repeated.slice(0, 9)}`);
  }
  if (docs) return { ok: true, why: "main is not broken" };
  // The newest green run of this head; one from before that step was there says nothing, and the commit the branch
  // left main at stands for it.
  const green = ask
    .headRuns()
    .filter(
      (r) =>
        r.path === WORKFLOW &&
        r.event === "pull_request" &&
        r.conclusion === "success" &&
        r.head_sha === head &&
        r.pull_requests.some((p) => p.number === pr),
    )
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  const steps = green ? ask.jobs(green.id).flatMap((j) => (j.name === "check" ? j.steps : [])) : [];
  const built = steps.map((s) => BUILT.exec(s.name)?.[1]).find(Boolean) ?? ask.forked();
  const main = ask.since(built);
  // GitHub names at most 300 files of a comparison.
  if (main.length >= 300)
    return refuse(
      `main has changed ${main.length} files or more since ${built.slice(0, 9)}, which its green run was built with. Merge main into the branch, push and wait for the checks`,
    );
  const both = shared(ask.files(), main);
  return both.length
    ? refuse(
        `both sides changed ${both.join(", ")}: main has since ${built.slice(0, 9)}, which its green run was built with. Merge main into the branch, push and wait for the checks`,
      )
    : { ok: true, why: `main has changed none of its files since ${built.slice(0, 9)}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [repo, pr, head, docs] = process.argv.slice(2);
  const gh = (...args) =>
    execFileSync("gh", ["api", ...args], {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "pipe"],
    });
  const api = (path) => JSON.parse(gh(`repos/${repo}/${path}`));
  const pages = (path) => JSON.parse(gh("--paginate", "--slurp", `repos/${repo}/${path}`)).flat();
  /** An answer, or `none` when GitHub says that there is no such thing. */
  const orNone = (work, none) => {
    try {
      return work();
    } catch (error) {
      if (/HTTP 404/.test(String(error.stderr))) return none;
      throw error;
    }
  };
  const RAW = "Accept: application/vnd.github.raw";
  let said;
  try {
    said = mainState(
      {
        mark: () => orNone(() => api("actions/variables/MAIN_BROKEN").value, undefined),
        // A repository without this workflow has no short checks to ask about.
        mainRuns: () =>
          orNone(
            () => api(`actions/workflows/ci.yml/runs?branch=main&per_page=${RUNS}`).workflow_runs,
            [],
          ).filter((r) => r.event !== "pull_request"),
        recent: () =>
          firstParents(api("commits?sha=main&per_page=100"), (sha) => api(`commits/${sha}`)),
        workflow: () =>
          orNone(() => gh("-H", RAW, `repos/${repo}/contents/${WORKFLOW}?ref=main`), undefined),
        runsOf: (sha) =>
          api(`actions/runs?head_sha=${sha}&per_page=100`).workflow_runs.filter(
            (r) => r.path === WORKFLOW && r.head_branch === "main" && r.event !== "pull_request",
          ),
        wait: () => execFileSync("sleep", ["5"]),
        // Every page: a full run has more than a hundred jobs.
        jobs: (id) => pages(`actions/runs/${id}/jobs?per_page=100`).flatMap((p) => p.jobs),
        pull: () => api(`pulls/${pr}`),
        headRuns: () => api(`actions/runs?head_sha=${head}&per_page=100`).workflow_runs,
        files: () => pages(`pulls/${pr}/files?per_page=100`),
        forked: () => api(`compare/main...${head}`).merge_base_commit.sha,
        since: (commit) => api(`compare/${commit}...main`).files,
      },
      { pr: Number(pr), head, docs: docs === "--docs" },
    );
  } catch (error) {
    said = {
      ok: false,
      why: `the state of main could not be read: ${String(error.stderr || error.message).split("\n")[0]}`,
    };
  }
  console.log(said.why);
  process.exitCode = said.ok ? 0 : 1;
}
