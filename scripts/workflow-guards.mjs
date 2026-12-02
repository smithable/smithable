// Two cheap checks on .github/workflows (T2118), run by pnpm lint and so by CI's lint step:
//   1. Every job has timeout-minutes (a job that hangs would hold a runner for six hours). A job
//      that calls a reusable workflow (uses:) takes its limit from there and is left out.
//   2. Every required status check of the main branch names a job that a workflow still defines.
//      A renamed job leaves the required name with nothing to report, and no pull request merges.
// REQUIRED is what branch protection asks for; `--live` reads it from GitHub (needs a token that
// may read protection) and fails when it differs, so a change to the protection is noticed.
// Only a workflow that runs on pull requests counts for a required check, and a job with a name
// reports that name, not its id. Exits 1 with each finding.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

export const REQUIRED = ["check"];

/** Findings for the workflow files given as {name: text}. */
export function findings(files, required = REQUIRED) {
  const { parse } = createRequire(new URL("../packages/core/package.json", import.meta.url))(
    "yaml",
  );
  const names = new Set();
  const out = [];
  for (const [file, text] of Object.entries(files)) {
    const doc = parse(text);
    const on = doc?.on ?? doc?.true; // YAML 1.1 reads a bare `on` as true
    const runsOnPullRequests = [on]
      .flat()
      .some((e) => e === "pull_request" || (e && typeof e === "object" && "pull_request" in e));
    for (const [id, job] of Object.entries(doc?.jobs ?? {})) {
      // GitHub reports the job's name when it has one, else its id; an expression stands for none.
      const shown = job?.name === undefined ? id : String(job.name);
      if (runsOnPullRequests && !shown.includes("${{")) names.add(shown);
      if (!job?.uses && job?.["timeout-minutes"] === undefined) {
        out.push(`${file}: job ${id} has no timeout-minutes`);
      }
    }
  }
  for (const name of required) {
    if (!names.has(name)) out.push(`required check "${name}" has no job in any workflow`);
  }
  return out;
}

if (import.meta.main) {
  const dir = new URL("../.github/workflows/", import.meta.url).pathname;
  const files = Object.fromEntries(
    readdirSync(dir)
      .filter((f) => /\.ya?ml$/.test(f))
      .map((f) => [f, readFileSync(join(dir, f), "utf8")]),
  );
  const out = findings(files);
  if (process.argv.includes("--live")) {
    const live = JSON.parse(
      execFileSync("gh", [
        "api",
        "repos/smithable/smithable/branches/main/protection/required_status_checks",
        "--jq",
        ".contexts",
      ]),
    );
    if ([...live].sort().join() !== [...REQUIRED].sort().join()) {
      out.push(`branch protection requires [${live}], REQUIRED says [${REQUIRED}]`);
    }
  }
  if (out.length) {
    console.error(out.join("\n"));
    process.exit(1);
  }
}
