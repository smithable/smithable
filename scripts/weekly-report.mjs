// The weekly long run's issue text (weekly.yml): which parts failed on a property, which were cut
// short and where they were, which stopped before any property. Usage:
//   node scripts/weekly-report.mjs <jobs.json> <logs dir> <body.md>
// jobs.json: [{name, conclusion}] of the run; a part's job is named "properties (<part>)" and its
// log is <logs dir>/properties-<part>.log. Prints the issue's kind: failed or cut.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The type check says ✗ as each run fails, before its summary at the end.
const FAILED =
  /Property failed|FAIL |Counterexample|Type check after random changes failed|^✗ run /m;
const PROGRESS = /^property (start|done) (\S+) (.*)$/;

/** The properties a log shows as started and not done. */
export function running(log) {
  const open = new Map();
  for (const line of log.split("\n")) {
    const m = PROGRESS.exec(line.trim());
    if (!m) continue;
    if (m[1] === "start") open.set(m[3], m[2]);
    else open.delete(m[3]);
  }
  return [...open].map(([name, since]) => `${name} (since ${since})`);
}

/** The lines around a failure, as the issue shows them. */
function excerpt(log) {
  const lines = log.split("\n");
  const keep = new Set();
  for (const [i, line] of lines.entries())
    if (FAILED.test(line) || /seed:|path:/.test(line))
      for (let n = i; n <= i + 40 && n < lines.length; n++) keep.add(n);
  return [...keep].slice(0, 120).map((n) => lines[n]);
}

// A fence in the output would end the block early.
const block = (lines) => ["```", ...lines.map((l) => l.replaceAll("```", "` ` `")), "```"];

/** One part that did not succeed: its kind and its text. `log` is undefined when it left none. */
export function part(name, conclusion, log) {
  if (log !== undefined && FAILED.test(log))
    return { kind: "failed", text: [`### ${name}: a failure`, "", ...block(excerpt(log))] };
  const at = running(log ?? "");
  const cut =
    conclusion === "cancelled" ||
    conclusion === "timed_out" ||
    /^weekly: out of time$/m.test(log ?? "");
  const head = cut
    ? `### ${name}: cut short (cancelled or out of time), ${log === undefined ? "outcome not known" : "no failure in its log"}`
    : `### ${name}: stopped without a property failure (see the run)`;
  const where = at.length
    ? ["It was on:", "", ...at.map((a) => `- ${a}`)]
    : [log === undefined ? "No log." : "No property was running when the log ends."];
  const tail = cut || log === undefined ? [] : ["", ...block(log.trimEnd().split("\n").slice(-30))];
  return { kind: cut ? "cut" : "failed", text: [head, "", ...where, ...tail] };
}

if (import.meta.main) {
  const [jobsFile, logs, out] = process.argv.slice(2);
  const parts = [];
  for (const job of JSON.parse(readFileSync(jobsFile, "utf8"))) {
    const of = /^properties \((.+)\)$/.exec(job.name)?.[1];
    if (!of || !["failure", "cancelled", "timed_out"].includes(job.conclusion)) continue;
    const file = join(logs, `properties-${of}.log`);
    parts.push(part(of, job.conclusion, existsSync(file) ? readFileSync(file, "utf8") : undefined));
  }
  // No part to name (the job that sets the seed failed): still a failure to look at.
  const kind = parts.length && parts.every((p) => p.kind === "cut") ? "cut" : "failed";
  const text = parts.length
    ? parts.flatMap((p) => [...p.text, ""])
    : ["No part of the run says what happened: see the run.", ""];
  writeFileSync(out, `${text.join("\n").slice(0, 50_000)}\n`);
  console.log(kind);
}
