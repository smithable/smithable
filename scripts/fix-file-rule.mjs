// The fix-file rule (fixes/README.md; smithable-cloud docs/design/fixes-reach-apps.md §3), as CI
// runs it on pull requests: BASE is the base commit at the event; PR_HEAD the pull request's head;
// NO_FIX_FILE "true" when the event's labels have the label; PR_BODY the pull request's text when the run began. With PR, REPO and
// GITHUB_TOKEN the labels and the text are also read as they are now, so a run started again
// after either changed sees it (A 243). The rule itself, and which part of it passed the change,
// is packages/cli/src/fix-file-rule.ts. Exits 1 with what the change needs.
// With --local (pnpm lint, T1485) the base is origin/main and the branch's commit messages stand
// for the pull request's text. The check includes edits in the worktree and index, so a kit
// change without its fix file or declaration fails before the push. Passing changes are quiet.
// Local checks honor NO_FIX_FILE=true for the label and defer unreadable advisories to CI.
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { inRange, readAdvisories } from "../packages/cli/src/advisories.ts";
import { fixFileRule } from "../packages/cli/src/fix-file-rule.ts";

const local = process.argv.includes("--local");
// From where the branch left the base, so the base's own later changes are not counted.
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
if (local && process.env.CI) process.exit(0);
/** A git answer, or undefined where git refuses (no origin/main, no common history in a shallow clone). */
const quietly = (...args) => {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
};
// CI checks out the pull request merged into main as it is then, which can hold commits after
// BASE: that merge's first parent is the base, so only the pull request counts. A checkout that
// is not the merge of PR_HEAD is refused rather than compared with the wrong commit.
const merged = !local && Boolean(process.env.PR_HEAD);
if (merged && quietly("rev-parse", "--verify", "-q", "HEAD^2") !== process.env.PR_HEAD) {
  console.error(
    `fix-file rule: the checkout is not ${process.env.PR_HEAD} merged into main; push again for a new run.`,
  );
  process.exit(1);
}
const base = local
  ? quietly("rev-parse", "--verify", "-q", "origin/main^{commit}")
  : merged
    ? quietly("rev-parse", "HEAD^1")
    : process.env.BASE;
if (!base) {
  if (!local) console.log("Not a pull request: no fix-file rule.");
  process.exit(0);
}
// Where the branch left the base: the files as they were then.
const from = local ? quietly("merge-base", base, "HEAD") : git("merge-base", base, "HEAD").trim();
if (!from) process.exit(0);
/** A file at a commit, or undefined where it is not there. */
function show(spec) {
  try {
    return execFileSync("git", ["show", spec], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
}
const enginePaths = [
  "packages/adapter-tanstack/templates/",
  "packages/adapter-tanstack/src/",
  "packages/cli/src/generate.ts",
];
const fixPath = "fixes/*.yml";
const tracked = (diff, filter, ...paths) =>
  git("diff", "--name-only", "-z", `--diff-filter=${filter}`, ...diff, "--", ...paths)
    .split("\0")
    .filter(Boolean);
const committed = {
  diff: [`${base}...HEAD`],
  read: (path) => show(`HEAD:${path}`),
  added: [],
};

const now = local ? undefined : await pullNow();
const labelled = process.env.NO_FIX_FILE === "true" || Boolean(now?.labelled);
// The text as it is now when it could be asked (an emptied text is empty), else the event's.
const body = local
  ? git("log", "--format=%B", `${from}..HEAD`)
  : now
    ? now.body
    : process.env.PR_BODY;
const views = local ? localViews() : [committed];
const working = views[0];
// A fix can still be unstaged while the corresponding kit change is staged. A fix removed from
// the working tree does not cover that change any more.
const fixes = [
  ...tracked(working.diff, "AM", fixPath),
  ...working.added.filter((path) => /^fixes\/.*\.yml$/.test(path)),
];
let unread = false;
let result;
for (const view of views) {
  unread = false;
  const engine = [...tracked(view.diff, local ? "ACMRDTU" : "ACMRD"), ...view.added].filter(
    (path) =>
      enginePaths.some((prefix) =>
        prefix.endsWith("/") ? path.startsWith(prefix) : path === prefix,
      ) && !/(\.test\.ts|\.gen\.ts|\/__snapshots__\/.*)$/.test(path),
  );
  result = await fixFileRule({
    engine: [...new Set(engine)],
    fixes,
    diffOf: (path) =>
      view.added.includes(path)
        ? `+${(view.read(path) ?? "").replaceAll("\n", "\n+")}`
        : git("diff", "--unified=0", ...view.diff, "--", path),
    filesOf: (path) => ({ before: show(`${from}:${path}`), after: view.read(path) }),
    labelled,
    body,
    advisories: async (pins) => {
      const read = await readAdvisories(pins, { token: process.env.GITHUB_TOKEN });
      unread = read.unread.length > 0;
      return unread ? undefined : read.advisories;
    },
    inRange,
  });
  if (!result.ok && (!local || !unread)) break;
  if (!result.ok)
    console.log(`fix-file rule: advisories not read here; CI decides.\n${result.why}`);
}
const { ok, why } = result;

if (local) {
  if (ok) process.exit(0);
  if (unread) process.exit(0);
  console.error(
    `fix-file rule (against origin/main):\n${why}\nHere the branch's commit messages stand for the pull request's text: put the line in both.`,
  );
  process.exit(1);
}
(ok ? console.log : console.error)(why);
if (!ok) process.exit(1);

function localViews() {
  process.chdir(git("rev-parse", "--show-toplevel").trim());
  const added = git(
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
    "--",
    ...enginePaths,
    fixPath,
  )
    .split("\0")
    .filter(Boolean);
  const views = [{ diff: [from], read: workingFile, added }];
  // If an unstaged edit masks an indexed change, the index still needs checking. Likewise,
  // staged edits can mask changes already committed on this branch.
  if (tracked([], "ACMRDTU", ...enginePaths).length) {
    views.push({ diff: ["--cached", from], read: (path) => show(`:${path}`), added: [] });
  }
  if (tracked(["--cached", "HEAD"], "ACMRDTU", ...enginePaths).length) views.push(committed);
  return views;
}

function workingFile(path) {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) return readlinkSync(path);
    if (stat.isFile()) return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
}

/** The pull request's labels and text as they are now (GitHub's API; undefined when it cannot be asked). */
async function pullNow() {
  const { PR, REPO, GITHUB_TOKEN } = process.env;
  if (!PR || !REPO || !GITHUB_TOKEN) return undefined;
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/pulls/${PR}`, {
      headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
    });
    if (!response.ok) return undefined;
    const pull = await response.json();
    return {
      labelled: (pull.labels ?? []).some((l) => l.name === "no-fix-file"),
      body: typeof pull.body === "string" ? pull.body : "",
    };
  } catch {
    return undefined;
  }
}
