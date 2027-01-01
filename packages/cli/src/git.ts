import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Io } from "./io.js";
import { childOptions } from "./secrets.js";

/**
 * Who a commit is by when Git has no name or address configured (a newly installed Git): a
 * change must not fail for that, so those commits are Smithable's own. The address can never
 * be a real one.
 */
const FALLBACK = { "user.name": "Smithable", "user.email": "studio@smithable.invalid" };
function identity(dir: string): string[] {
  return Object.entries(FALLBACK).flatMap(([key, value]) =>
    spawnSync("git", ["config", key], { ...childOptions(), cwd: dir }).status === 0
      ? []
      : ["-c", `${key}=${value}`],
  );
}

/**
 * The number the next change takes (ask-flows.md §8): one more than the highest
 * `Smithable-Change` trailer in the history, which undo never rewinds, so none is reused.
 */
export function nextChangeNumber(dir: string): number {
  const log = git(dir, ["log", "--format=%(trailers:key=Smithable-Change,valueonly)"]);
  return log.out.split("\n").reduce((n, line) => Math.max(n, Number(line.trim()) || 0), 0) + 1;
}

/**
 * Whether a commit message is one of the person's changes, the ones Changes shows and numbers:
 * a change or an undo, not the start of the history or the project's setting up.
 */
export function isChangeMessage(message: string): boolean {
  const subject = message.split("\n")[0] ?? "";
  return (
    (subject.startsWith("smithable: ") || subject.startsWith('Revert "smithable: ')) &&
    subject !== "smithable: start of history" &&
    !/^Smithable-Setup: /m.test(message)
  );
}

/** The message with its change number as a trailer, in its trailer paragraph when it has one. */
function numbered(dir: string, message: string): string {
  const line = `Smithable-Change: ${nextChangeNumber(dir)}`;
  const text = message.replace(/\n+$/, "");
  const last = text.split("\n\n").at(-1) ?? "";
  return text.includes("\n\n") && /^[A-Z][\w-]+: /.test(last)
    ? `${text}\n${line}\n`
    : `${text}\n\n${line}\n`;
}

/** No hooks, no file monitor and no system configuration: a project's own settings run nothing. */
const SAFE_CONFIG = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

export function git(
  dir: string,
  args: string[],
  extraEnv?: NodeJS.ProcessEnv,
  input?: Uint8Array,
): { ok: boolean; out: string } {
  const who = ["commit", "commit-tree", "revert", "tag"].includes(args[0] ?? "")
    ? identity(dir)
    : [];
  // Every change commit gets its number here, the one place they all pass through; the
  // project's mutation lock, held by every change, keeps two from taking the same one.
  const m = args[0] === "commit" ? args.indexOf("-m") + 1 : 0;
  if (m > 0 && isChangeMessage(args[m] ?? ""))
    args = [...args.slice(0, m), numbered(dir, args[m] ?? ""), ...args.slice(m + 1)];
  const result = spawnSync("git", [...SAFE_CONFIG, ...who, ...args], {
    cwd: dir,
    encoding: "utf8",
    ...(input ? { input } : {}),
    ...childOptions({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" }, extraEnv),
  });
  // A Git that did not run has no output, only why.
  const out = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() || result.error?.message || "";
  return { ok: result.status === 0, out };
}

/**
 * A Git command that changes nothing in the repository (show, ls-tree, ls-files, rev-list,
 * merge-file -p), with git()'s safe configuration: its standard output untrimmed, as text and as
 * the bytes Git wrote, its error output apart, and whether it succeeded (output past
 * `maxBuffer`, Node's own 1 MiB unless given, is a failure).
 */
export function gitRead(
  dir: string,
  args: string[],
  maxBuffer = 1024 * 1024,
): { ok: boolean; out: string; bytes: Buffer; err: string } {
  const result = spawnSync("git", [...SAFE_CONFIG, ...args], {
    cwd: dir,
    maxBuffer,
    stdio: ["ignore", "pipe", "pipe"],
    ...childOptions({ ...process.env, GIT_CONFIG_NOSYSTEM: "1" }),
  });
  const bytes = result.stdout ?? Buffer.alloc(0);
  return {
    ok: result.status === 0 && !result.error,
    out: bytes.toString("utf8"),
    bytes,
    err: String(result.stderr ?? ""),
  };
}

/** The most of a project's history read at once: far past what any app has, and it fails loudly. */
const LONGEST_HISTORY = 256 * 1024 * 1024;

/** The history could not be read whole: never taken for a shorter one, or for none. */
export class HistoryError extends Error {}

/**
 * `git log` with these arguments, whose format ends or begins each commit with \x1e: one text a
 * commit. Each holds its operation's arguments, so the whole passes git()'s 1 MiB in an app with
 * long texts or many themes. None in a repository without a commit; else a log that fails throws.
 */
export function history(dir: string, args: string[]): string[] {
  const log = gitRead(dir, ["log", ...args], LONGEST_HISTORY);
  if (log.ok) return log.out.split("\x1e").filter((entry) => entry.trim());
  if (!git(dir, ["rev-parse", "--verify", "-q", "HEAD"]).ok) return [];
  throw new HistoryError(
    "The project's history could not be read. Try again; if it stays so, see what `git log` says in the project's folder.",
  );
}

/**
 * Whether `dir` is a Git repository of its own. A repository that starts in a folder above it
 * (an app made inside a clone of something else) is not the app's: its changes and undo would
 * be that repository's commits, and that repository's other edits would stand in their way.
 */
export function ownRepository(dir: string): boolean {
  const prefix = git(dir, ["rev-parse", "--show-prefix"]);
  return prefix.ok && prefix.out === "";
}

/**
 * Whether the folder has no entry named `.git` at all, so no change has ever been recorded in it.
 * One that is damaged, unreadable or a link to nowhere counts as there: nothing is said then.
 */
export function noHistory(dir: string): boolean {
  try {
    lstatSync(join(dir, ".git"));
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

const unusable = (said: string) =>
  `Git cannot be used here, so nothing was changed. It said:\n${said}\n`;

/**
 * Why Git cannot be used in `dir`, in Git's own words, or undefined: it answers for the folder's
 * own repository, or the folder has none and can get one. Git missing or refusing the folder is
 * neither, and `ownRepository`'s no would be taken for "none".
 */
export function gitUnusable(dir: string): string | undefined {
  const { ok, out } = git(dir, ["rev-parse", "--show-prefix"], {
    // Untranslated, so that "no repository" can be told from the rest.
    LC_ALL: "C",
    // Nothing above the folder is looked at: one without a repository gets its own, whatever is there.
    ...(existsSync(dir) ? { GIT_CEILING_DIRECTORIES: dirname(realpathSync(dir)) } : {}),
  });
  // A folder with a .git of its own has to be that repository, or it would be set up over.
  const usable = lstatSync(join(dir, ".git"), { throwIfNoEntry: false })
    ? ok && out === ""
    : ok || out.includes("not a git repository");
  return usable ? undefined : unusable(out);
}

/** Where a project's own history stands: whether it has one, and its newest commit. */
export interface Standing {
  own: boolean;
  head: { ok: boolean; out: string };
}

/** Reads it once, for a request that asks several things of the same history. */
export function standing(dir: string): Standing {
  const own = ownRepository(dir);
  return { own, head: own ? git(dir, ["rev-parse", "HEAD"]) : { ok: false, out: "" } };
}

/**
 * Whether the app is as it was made (first-look.md §1): its own repository, whose commits are only
 * the start of the history and the setting up, none of them a change of the owner's or made by
 * hand. Read from the app's history, so a second browser or machine reads it the same.
 */
export function asMade(dir: string, own = ownRepository(dir)): boolean {
  if (!own) return false;
  // Past a handful of commits it is not new; no need to read the whole history.
  const log = git(dir, ["log", "-n", "20", "--format=%B%x00"]);
  if (!log.ok) return false;
  const messages = log.out
    .split("\0")
    .map((m) => m.trim())
    .filter(Boolean);
  return (
    messages.length < 20 &&
    messages.every((m) => m === "smithable: start of history" || /^Smithable-Setup: /m.test(m)) &&
    // Files changed by hand and not yet committed are a change too.
    uncommitted(dir).length === 0
  );
}

/**
 * Makes `dir` a Git repository of its own with a first commit, if it is not one yet. Returns why
 * Git cannot be used there, before or after, and then nothing of the app's may be written.
 */
export function ensureRepository(dir: string): string | undefined {
  if (ownRepository(dir)) return undefined;
  const why = gitUnusable(dir);
  if (why) return why;
  const init = git(dir, ["init", "-q"]);
  // Only in a repository of its own: else `add` and `commit` would reach one above.
  if (!init.ok || !ownRepository(dir)) return gitUnusable(dir) ?? unusable(init.out);
  for (const args of [
    ["add", "-A"],
    ["commit", "-q", "--allow-empty", "-m", "smithable: start of history"],
  ]) {
    const step = git(dir, args);
    if (!step.ok) return unusable(step.out);
  }
  return undefined;
}

/** `ensureRepository`, saying why it could not: false means stop, with nothing written. */
export function historyReady(dir: string, io: Io): boolean {
  const why = ensureRepository(dir);
  if (why) io.err(why);
  return !why;
}

export const ROUTE_TREE = "src/routeTree.gen.ts";

/** Uncommitted changes, as `git status --short` lines, new files too whatever settings hide. */
export function uncommitted(dir: string): string[] {
  const status = git(dir, ["status", "--porcelain", "--untracked-files=normal"]);
  return status.out.split("\n").filter(Boolean);
}

/** Names Git's lock on the project's index when there is one, and what to do about it; else "". */
export function indexLock(dir: string): string {
  const gitDir = git(dir, ["rev-parse", "--absolute-git-dir"]);
  const lock = join(gitDir.out, "index.lock");
  if (!gitDir.ok || !existsSync(lock)) return "";
  if (process.env.SMITHABLE_HOSTED_LEVEL?.trim())
    return "Git's index is locked in this workspace. Try again in a moment. If the problem continues, contact support.";
  return `Git's index is locked by ${lock}: another Git program is at work there, such as an editor's, or one that was stopped left the file behind. When no Git program is running, delete it.`;
}

/** The note of a change that has begun, in the project's Git folder (op-recovery.ts). */
export const OP_MARKER = "smithable-op-in-progress.json";

/** What Git keeps in its folder while it is in the middle of something, and the ways out of it. */
const UNDER_WAY: [file: string, what: string, finish: string, leave?: string][] = [
  ["rebase-merge", "a rebase", "git rebase --continue", "git rebase --abort"],
  ["rebase-apply/applying", "applying patches", "git am --continue", "git am --abort"],
  ["rebase-apply", "a rebase", "git rebase --continue", "git rebase --abort"],
  ["MERGE_HEAD", "a merge", "git merge --continue", "git merge --abort"],
  ["CHERRY_PICK_HEAD", "a cherry-pick", "git cherry-pick --continue", "git cherry-pick --abort"],
  ["REVERT_HEAD", "a revert", "git revert --continue", "git revert --abort"],
  ["BISECT_LOG", "a bisect", "git bisect reset"],
];

/**
 * The refusal while the project's own Git is in the middle of a rebase, a merge or the like, with
 * the commands that end it: a commit made there goes when the person leaves it. Not for the revert
 * of an undo that was cut off, which the next change puts back.
 */
export function underWayRefusal(dir: string): string | undefined {
  const files = [...UNDER_WAY.map(([file]) => file), OP_MARKER];
  const asked = files.flatMap((file) => ["--git-path", file]);
  const read = gitRead(dir, ["rev-parse", "--show-prefix", ...asked]);
  const [prefix, ...paths] = read.out.split("\n");
  // No repository, or one that starts in a folder above: not the project's.
  if (!read.ok || prefix !== "") return undefined;
  const there = files.map((_, i) => existsSync(resolve(dir, paths[i] ?? "")));
  const cutOff = there.at(-1);
  const found = UNDER_WAY.find(([file], i) => there[i] && !(cutOff && file === "REVERT_HEAD"));
  if (!found) return undefined;
  const [, what, finish, leave] = found;
  return `Git is in the middle of something in this project (${what}), so nothing was changed. Finish it with: ${finish}${leave ? `, or leave it with: ${leave}` : ""}. Then try again.\n`;
}

/** Why no change can be made on the project as it stands: Git's own work, or uncommitted edits. */
export function changeRefusal(dir: string, why = ""): string | undefined {
  return underWayRefusal(dir) ?? uncommittedRefusal(dir, why);
}

/** What the answer to a change adds when no branch holds its commit; else "". */
export function detachedNote(dir: string): string {
  return git(dir, ["symbolic-ref", "-q", "HEAD"]).ok
    ? ""
    : "No branch holds this change, since the project is on a commit and not on a branch: it is left behind when you switch to one. Keep it with: git switch -c NAME\n";
}

const LITERAL = { GIT_LITERAL_PATHSPECS: "1" };

/** What the project's index, or a commit, has for these files: mode and content by name. */
function entriesOf(dir: string, names: string[], commit?: string): Map<string, string> | undefined {
  const from = commit ? ["ls-tree", "-z", commit] : ["ls-files", "-s", "-z"];
  const { ok, out } = git(dir, [...from, "--", ...names], LITERAL);
  if (!ok) return undefined;
  const found = new Map<string, string>();
  for (const entry of out.split("\0").filter(Boolean)) {
    const tab = entry.indexOf("\t");
    // "mode type content" in a commit, "mode content stage" in the index: 0, but in a merge.
    const [mode, a, b] = entry.slice(0, tab).split(" ");
    found.set(entry.slice(tab + 1), commit ? `${mode} ${b} 0` : `${mode} ${a} ${b}`);
  }
  return found;
}

/**
 * Brings the project's index to the last commit for these files, trying for a second while another
 * Git program holds it. Only an entry that is still as before that commit moves, looked at right
 * before: any other version is one that someone staged meanwhile, and stays. Returns why it could
 * not, or undefined.
 */
export function indexFollows(dir: string, names: string[]): string | undefined {
  const until = Date.now() + 1000;
  const before = entriesOf(dir, names, "HEAD^");
  for (;;) {
    const now = entriesOf(dir, names);
    if (!before || !now) return "Git could not say what is staged.";
    const same = names.filter((name) => now.get(name) === before.get(name));
    if (!same.length) return undefined;
    const reset = git(dir, ["reset", "-q", "--", ...same], LITERAL);
    if (reset.ok) return undefined;
    if (Date.now() >= until)
      return indexLock(dir) || `Git could not bring its index along (${reset.out}).`;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
}

/**
 * The files whose index entry the last commit left behind (its index was locked, or it was killed
 * before the index followed): still as before that commit, while the file itself is not. That
 * version is in the history, so nothing is lost with it; any other one staged is someone's own. So
 * is every one after a commit that is not Smithable's: Git itself brought the index along then.
 */
function leftBehind(dir: string): string[] {
  const status = gitRead(dir, [
    "status",
    "--porcelain",
    "-z",
    "--no-renames",
    "--untracked-files=all",
  ]);
  const entries = status.out.split("\0").filter(Boolean);
  // "D " and "??" for one file: the index does not have it yet.
  const differs = new Set(entries.filter((e) => e[1] !== " ").map((e) => e.slice(3)));
  const staged = entries
    .filter((e) => !" ?".includes(e[0] ?? "") && differs.has(e.slice(3)))
    .map((e) => e.slice(3));
  if (!status.ok || !staged.length || !ownRepository(dir)) return [];
  const last = gitRead(dir, ["log", "-1", "--format=%B"]).out;
  if (!/^(Revert ")?smithable: |^Smithable-/m.test(last)) return [];
  const before = gitRead(dir, ["diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD^"]);
  const others = new Set(before.out.split("\0"));
  return before.ok ? staged.filter((name) => !others.has(name)) : [];
}

/**
 * Before a change looks for uncommitted edits: an index the last commit left behind is brought
 * along. The refusal when it cannot be: committing what is staged then, as the refusal for edits
 * advises, would take the project back to before that commit.
 */
export function indexRefusal(dir: string): string | undefined {
  const names = leftBehind(dir);
  const why = names.length ? indexFollows(dir, names) : undefined;
  return (
    why &&
    `The last change is made, but Git's index does not have it yet, so nothing more can be changed. ${why} Then try again. Do not commit what is staged: it is the project from before the last change.\n`
  );
}

/**
 * The refusal when there are uncommitted changes (listing them), or undefined: a change made
 * on top of someone's edits could not be undone on its own.
 */
export function uncommittedRefusal(dir: string, why = ""): string | undefined {
  let dirty = uncommitted(dir);
  if (dirty.length) {
    // A status that failed is its error's lines, not edits of anyone's.
    const stopped = gitUnusable(dir) ?? indexRefusal(dir);
    if (stopped) return stopped;
    dirty = uncommitted(dir);
  }
  // The route tree alone, rewritten by the preview's own router generator while an undo's or a
  // change's files were landing, with no route file changed: Studio's generated file, put back
  // as committed rather than blocking Studio's own next change (T2509). A changed route beside it
  // still refuses.
  if (dirty.length === 1 && dirty[0]?.trim() === `M ${ROUTE_TREE}`) {
    git(dir, ["checkout", "--", ROUTE_TREE]);
    dirty = uncommitted(dir);
  }
  if (dirty.length === 0) return undefined;
  return `Commit or discard these changes first${why ? `, ${why}` : ""}:\n${dirty.map((l) => `  ${l}\n`).join("")}`;
}

/** Returns a commit message's trailer value (`Smithable-Op: …`), if it has one. */
export function trailer(body: string, key: string): string | undefined {
  return new RegExp(`^${key}: (.+)$`, "m").exec(body)?.[1];
}

/**
 * Puts every file back as in the last commit: undoes a failed operation's writes. Staged ones
 * too (T1996): `checkout -- .` alone restores from the index, so a write already added stayed.
 * Each step is limited to `dir`, never the whole of a repository it sits in.
 */
export function discardChanges(dir: string, staged = true): boolean {
  // staged=false: the old way, for a change that started on a tree with edits of someone's own.
  const reset = staged ? git(dir, ["reset", "-q", "--", "."]).ok : true;
  return reset && git(dir, ["checkout", "--", "."]).ok && git(dir, ["clean", "-fdq"]).ok;
}
