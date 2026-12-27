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
  for (let i = 0; i < args.length; i++) {
    const [, name, inline] = /^(--label|-l|--repo|-R)(?:=(.*))?$/s.exec(args[i]) ?? [];
    if (!name) {
      create.push(args[i]);
      // The text of a title or a body is never read as an option.
      if (/^(--title|-t|--body|-b)$/.test(args[i])) create.push(args[++i]);
      continue;
    }
    const value = inline ?? args[++i];
    if (!value) throw new Error(`${name} needs a value`);
    if (name === "--label" || name === "-l") labels.push(...value.split(","));
    else {
      repo = value;
      create.push("--repo", value);
    }
  }
  return { labels, create, repo };
}

/**
 * `gh` takes arguments and gives its output; `wait` sleeps the given seconds; `turn` says of an address
 * whether its full run may start.
 */
export async function openPr(args, { gh, wait, say, turn }) {
  const { labels, create, repo } = split(args);
  const there = repo ? ["--repo", repo] : [];
  const url = gh(["pr", "create", ...create])
    .trim()
    .split("\n")
    .at(-1);
  say(url);
  if (!labels.length) return url;
  const { headRefOid } = JSON.parse(gh(["pr", "view", url, ...there, "--json", "headRefOid"]));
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
    const left = labels.slice(at).join(", ");
    if (!asked && FULL.includes(label)) {
      const { ok, text } = turn(url);
      if (!ok) throw new Error(`${url} is open, without ${left}: ${text}`);
      if (text) say(text);
      asked = true;
    }
    for (let waited = 0; ; waited += EVERY) {
      const fresh = runs().filter((run) => !seen.has(run.databaseId));
      if (fresh.some((run) => STARTED.includes(run.status))) {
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
    });
  } catch (error) {
    console.error(`open-pr: ${error.message}`);
    process.exit(1);
  }
}
