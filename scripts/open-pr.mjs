// Opens a pull request that is to have labels which start a CI run (full-ci, all-apps), adding each
// only when the run before it is under way (T5848). `gh pr create --label` starts two runs in the
// same second, and GitHub can cancel the one made second: its cancelled `check` is then the newest,
// and the merge stays blocked although the other run passed.
// Before a label that orders a full run it asks for the turn on the files that one change at a time may be on its way
// with (T5984), as scripts/merge-green.sh does before a merge: told to wait, it adds no such label and says so.
//   node scripts/open-pr.mjs --label full-ci [--label all-apps] <arguments of gh pr create>
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { outOfLane } from "./lane-scope.mjs";
import { globToRegExp } from "./sensitive-read.mjs";

const STARTED = ["in_progress", "completed"];
/** Seconds between two questions, and how long a run is waited for. */
const EVERY = 15;
const APPEARS = 180;
const STARTS = 1200;
/** The labels that order a full run. */
const FULL = ["full-ci", "all-apps"];

/** The labels apart from what `gh pr create` gets; `--repo` is read too, for the later questions. */
export function split(args) {
  const labels = [];
  const create = [];
  let repo;
  let pr;
  for (let i = 0; i < args.length; i++) {
    const [, name, inline] = /^(--label|-l|--repo|-R|--pr)(?:=(.*))?$/s.exec(args[i]) ?? [];
    if (!name) {
      create.push(args[i]);
      // The text of a title or a body is never read as an option.
      if (/^(--title|-t|--body|-b)$/.test(args[i])) create.push(args[++i]);
      continue;
    }
    const value = inline ?? args[++i];
    if (!value) throw new Error(`${name} needs a value`);
    if (name === "--label" || name === "-l") labels.push(...value.split(","));
    else if (name === "--pr") pr = value;
    else {
      repo = value;
      create.push("--repo", value);
    }
  }
  return { labels, create, repo, pr };
}

/** Warn from GitHub's PR paths and its base's sensitive list, including paths renamed away. */
export function warnScope({ changed, files, list, labels, say }) {
  if (files.length !== changed || files.some((file) => !file.filename))
    throw new Error("could not list all changed paths");
  const globs = list
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim())
    .filter(Boolean);
  if (!globs.length) throw new Error("the base's sensitive list is empty");
  const paths = files.flatMap(({ filename, previous_filename }) =>
    previous_filename ? [filename, previous_filename] : [filename],
  );
  const patterns = globs.map(globToRegExp);
  const sensitive = paths.filter((path) => patterns.some((pattern) => pattern.test(path)));
  if (sensitive.length)
    say(
      `Sensitive review required for ${[...new Set(sensitive)].map((path) => JSON.stringify(path)).join(", ")}.`,
    );
  const why = outOfLane(paths, globs);
  if (why && !labels.some((label) => FULL.includes(label)))
    say(
      `Outside the wide lane (${JSON.stringify(why)}). No full-ci or all-apps label was requested. Add full-ci before review if a full run is needed.`,
    );
}

function inspectScope(gh, url, headRefOid, labels, say) {
  const [, endpoint] = /\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(url) ?? [];
  const number = url.split("/").at(-1);
  if (!endpoint) throw new Error("could not determine the pull request's repository");
  const meta = `repos/${endpoint}/pulls/${number}`;
  const files = JSON.parse(
    gh(["api", "--paginate", "--slurp", `${meta}/files?per_page=100`]),
  ).flat();
  const { base, head, changed_files, labels: existing } = JSON.parse(gh(["api", meta]));
  if (headRefOid && head.sha !== headRefOid) throw new Error("the pull request head changed");
  const list = gh([
    "api",
    "-H",
    "Accept: application/vnd.github.raw",
    `repos/${endpoint}/contents/scripts/sensitive-paths.txt?ref=${base.sha}`,
  ]);
  warnScope({
    changed: changed_files,
    files,
    list,
    labels: [...labels, ...existing.map((l) => l.name)],
    say,
  });
}

/**
 * `gh` takes arguments and gives its output; `wait` sleeps the given seconds; `turn` says of an address
 * whether its full run may start.
 */
export async function openPr(args, { gh, wait, say, turn, localHead, scope = inspectScope }) {
  const { labels, create, repo, pr } = split(args);
  const there = repo ? ["--repo", repo] : [];
  if (pr && (!labels.length || create.length !== there.length))
    throw new Error("--pr takes --label and optional --repo only");
  const expected = pr ? localHead() : undefined;
  const view = (target, fields) =>
    JSON.parse(gh(["pr", "view", target, ...there, "--json", fields]));
  const current = pr && view(pr, "url,headRefOid,labels");
  const url =
    current?.url ??
    gh(["pr", "create", ...create])
      .trim()
      .split("\n")
      .at(-1);
  say(url);
  if (pr && expected !== current.headRefOid)
    throw new Error(
      `${url} is still on ${current.headRefOid}; wait for checked-out head ${expected} to be visible before labelling.`,
    );
  let headRefOid = current?.headRefOid;
  try {
    headRefOid ??= view(url, "headRefOid").headRefOid;
    scope(gh, url, headRefOid, labels, say);
  } catch (error) {
    say(
      `Could not classify ${url}: ${error.message}. Check its sensitive paths and CI labels before requesting review.`,
    );
  }
  if (!labels.length) return url;
  if (!headRefOid)
    throw new Error(`${url} is open, but its head could not be read; no label was added.`);
  const runs = () =>
    JSON.parse(
      gh([
        "run",
        "list",
        ...there,
        "--workflow",
        "ci.yml",
        "--commit",
        headRefOid,
        "--event",
        "pull_request",
        "--json",
        "databaseId,status",
      ]),
    );
  const seen = new Set();
  let asked = false;
  for (const [at, label] of labels.entries()) {
    if (current?.labels.some(({ name }) => name === label)) continue;
    const left = labels.slice(at).join(", ");
    if (!asked && FULL.includes(label)) {
      const { ok, text } = turn(url);
      if (!ok) throw new Error(`${url} is open, without ${left}: ${text}`);
      if (text) say(text);
      asked = true;
    }
    for (let waited = 0; ; waited += EVERY) {
      const fresh = runs().filter((run) => !seen.has(run.databaseId));
      if (fresh.length && STARTED.includes(fresh[0].status)) {
        for (const run of fresh) seen.add(run.databaseId);
        break;
      }
      if (waited >= (fresh.length ? STARTS : APPEARS))
        throw new Error(
          `${url} is open, but ${fresh.length ? "its CI run has not started" : "no CI run appeared (plain documents start none)"}: ` +
            `add ${left} yourself when a run is under way (gh pr edit --add-label).`,
        );
      await wait(EVERY);
    }
    if (pr && view(url, "headRefOid").headRefOid !== headRefOid)
      throw new Error(`${url} changed head while waiting; no ${label} label was added.`);
    gh(["pr", "edit", url, ...there, "--add-label", label]);
    say(`Labelled ${label}.`);
  }
  return url;
}

/** The maintainers' own script that keeps the turn; without it nothing is asked. */
export function askTurn(
  url,
  script = process.env.MERGE_TURN ?? join(homedir(), "repos/.session-scripts/merge-queue.sh"),
) {
  if (!existsSync(script)) return { ok: true, text: "" };
  const { status, stdout, stderr } = spawnSync(script, ["turn", url], {
    encoding: "utf8",
    timeout: 180_000,
  });
  const text = `${stdout ?? ""}${stderr ?? ""}`.trim();
  return { ok: status === 0, text: text || (status === 0 ? "" : "its turn could not be asked") };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await openPr(process.argv.slice(2), {
      gh: (args) => execFileSync("gh", args, { encoding: "utf8" }),
      wait: (seconds) => new Promise((done) => setTimeout(done, seconds * 1000)),
      say: (line) => console.log(line),
      turn: askTurn,
      localHead: () => execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    });
  } catch (error) {
    console.error(`open-pr: ${error.message}`);
    process.exit(1);
  }
}
