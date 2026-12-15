// Main's full checks since the last read: node scripts/main-runs.mjs [days, default 1].
// Gates run what a change needs (scripts/gate-plan.mjs), so what main's scheduled and
// hand-started runs find is read every day. Lists each run since then by its `full-result` job, or `full` for runs before the hosted check (a run
// that skipped it, main unchanged, checked nothing), and names the last COMPLETED one. Exit 1
// when that one failed, or when none completed in the time: then start one by hand.
// The latest scheduled run of each active workflow is also shown, independent of the full-check window.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const DONE = new Set(["success", "failure", "timed_out"]);

/** The job that stands for a run's full check: `full-result` (hosted parts, T2254), or `full` for runs
 * before that. A skipped one is passed over for one that ran; only when all are skipped it is "skipped". */
export function fullOf(jobs) {
  const all = jobs.filter((j) => j.name === "full-result" || j.name === "full");
  return all.find((j) => j.conclusion !== "skipped") ?? all[0];
}

/** runs, newest first: { createdAt, url, full } where full is the job's conclusion or status. */
export function report(runs, since) {
  const lines = runs
    .filter((r) => Date.parse(r.createdAt) >= since)
    .map((r) => `${r.createdAt} full=${r.full} ${r.url}`);
  const last = runs.find((r) => DONE.has(r.full));
  const fresh = last && Date.parse(last.createdAt) >= since;
  lines.push(
    last
      ? `last completed full run: ${last.full}, ${last.createdAt} ${last.url}`
      : "no completed full run among the runs read",
  );
  if (!fresh)
    lines.push("none completed in the time: start one with gh workflow run ci.yml --ref main");
  return { lines, ok: Boolean(fresh) && last.full === "success" };
}

const gh = (...args) => JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));

/** Each active workflow's newest scheduled run on main. Workflows without a run drop out. */
export function scheduledLines(read = gh) {
  const pages = read(
    "api",
    "--paginate",
    "--slurp",
    "repos/{owner}/{repo}/actions/workflows?per_page=100",
  );
  return pages.flatMap(({ workflows }) =>
    workflows
      .filter(({ state }) => state === "active")
      .flatMap(({ id, name }) => {
        const [run] = read(
          "run",
          "list",
          "--workflow",
          String(id),
          "--branch",
          "main",
          "--event",
          "schedule",
          "--limit",
          "1",
          "--json",
          "createdAt,status,conclusion,url",
        );
        return run ? [`${name}: ${run.conclusion || run.status}, ${run.createdAt} ${run.url}`] : [];
      }),
  );
}

function main(days) {
  const since = Date.now() - days * 86_400_000;
  const listed = ["schedule", "workflow_dispatch"]
    .flatMap((event) =>
      gh(
        ...["run", "list", "--workflow", "ci.yml", "--branch", "main", "--event", event],
        ...["--limit", "20", "--json", "databaseId,createdAt,url"],
      ),
    )
    .toSorted((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const runs = [];
  for (const run of listed) {
    const { jobs } = gh("run", "view", String(run.databaseId), "--json", "jobs");
    const job = fullOf(jobs);
    const full = job ? job.conclusion || job.status : "not started";
    runs.push({ ...run, full });
    // Older runs than the time asked for matter only until one that completed.
    if (Date.parse(run.createdAt) < since && DONE.has(full)) break;
  }
  const { lines, ok } = report(runs, since);
  console.log(lines.join("\n"));
  const scheduled = scheduledLines();
  console.log(
    ["Latest scheduled runs on main:", ...(scheduled.length ? scheduled : ["none found"])].join(
      "\n",
    ),
  );
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(Number(process.argv[2] ?? 1));
