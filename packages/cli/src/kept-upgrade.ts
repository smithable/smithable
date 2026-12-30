// An upgrade that the app's own code no longer fits is put back, and kept on a branch where that
// code can be mended against the new types. The branch is open in a folder of its own with its own
// development database: Git then opens it nowhere else, so its migration never meets the project's
// records. The next upgrade takes only src/custom/ from it and makes everything else afresh.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { STACK_PROFILE } from "@smithable/adapter-tanstack";
import { git, gitRead, ROUTE_TREE } from "./git.js";
import type { ProjectWrites } from "./project-writes.js";
import type { TreeChange } from "./tree-files.js";

export const KEPT_BRANCH = `smithable/upgrade-${STACK_PROFILE.id}`;
/** Below the project's data, which Git and the build leave out. */
export const KEPT_FOLDER = "data/.smithable/upgrade";
const REF = `refs/heads/${KEPT_BRANCH}`;
const TRAILER = "Smithable-Kept-Upgrade";
const LITERAL = { GIT_LITERAL_PATHSPECS: "1" };

interface Kept {
  tip: string;
  /** The upgrade as it was kept, and the project's commit it was made from. */
  made: string;
  base: string;
}

function keptUpgrade(dir: string): Kept | undefined {
  const tip = git(dir, ["rev-parse", "--verify", "--quiet", `${REF}^{commit}`]);
  if (!tip.ok) return undefined;
  const made = git(dir, ["rev-list", "-1", `--grep=^${TRAILER}: `, tip.out]).out;
  const base = made && git(dir, ["rev-parse", "--verify", "--quiet", `${made}^`]);
  return base && base.ok ? { tip: tip.out, made, base: base.out } : undefined;
}

/** What is not committed in the kept upgrade's folder; undefined when Git cannot say. */
function unsaved(dir: string): string[] | undefined {
  const folder = join(dir, KEPT_FOLDER);
  if (!existsSync(folder)) return [];
  // Asked of the folder itself: without its own .git file the answer would be the project's.
  const top = git(folder, ["rev-parse", "--show-prefix"]);
  if (!top.ok || top.out !== "") return undefined;
  const status = git(folder, ["status", "--porcelain", "--untracked-files=normal"]);
  // The router's tool may write its tree again there.
  return status.ok
    ? status.out.split("\n").filter((line) => line && !line.endsWith(ROUTE_TREE))
    : undefined;
}

/** Takes the folder and the branch away while the branch is still at `tip`; whether both are gone. */
function drop(dir: string, tip: string): boolean {
  if (unsaved(dir)?.length !== 0) return false;
  const folder = join(dir, KEPT_FOLDER);
  // Forced for the route tree and the packages: nothing else is unsaved there.
  if (existsSync(folder) && !git(dir, ["worktree", "remove", "--force", folder]).ok) return false;
  git(dir, ["worktree", "prune"]);
  const elsewhere = git(dir, ["for-each-ref", "--format=%(worktreepath)", REF]);
  return elsewhere.ok && !elsewhere.out && git(dir, ["update-ref", "-d", REF, tip]).ok;
}

const steps = `Mend the code there:
  cd ${KEPT_FOLDER}
  pnpm install --frozen-lockfile
  pnpm typecheck && pnpm test
Commit it there, then run smithable upgrade again in the project. Only src/custom/ is taken from the branch.
`;

/**
 * Before a failed upgrade's files are put back: keeps them on the branch, and says where. A branch
 * somebody has worked on stays as it is. Undefined when it could not be kept.
 */
export function keepUpgrade(dir: string, writes: ProjectWrites): string | undefined {
  const there = keptUpgrade(dir);
  const folder = join(dir, KEPT_FOLDER);
  if (there && (there.tip !== there.made || unsaved(dir)?.length !== 0)) {
    // Somebody took the folder away: opened again, so the branch is never opened in the project.
    if (!existsSync(folder)) {
      git(dir, ["worktree", "prune"]);
      if (!git(dir, ["worktree", "add", "-q", folder, KEPT_BRANCH]).ok) return undefined;
    }
    return `The branch ${KEPT_BRANCH} has the upgraded app with your work on it, in ${KEPT_FOLDER}, and was left as it is. ${steps}`;
  }
  // One nobody has worked on is made again; a branch of that name that is not ours stays.
  if (there && !drop(dir, there.tip)) return undefined;
  if (git(dir, ["rev-parse", "--verify", "--quiet", REF]).ok) return undefined;
  const gitDir = git(dir, ["rev-parse", "--absolute-git-dir"]);
  const head = git(dir, ["rev-parse", "HEAD"]);
  if (!gitDir.ok || !head.ok || existsSync(folder)) return undefined;
  // Where the project does not leave its data out of Git, the folder would be a change of its own.
  if (!git(dir, ["check-ignore", "-q", "--", KEPT_FOLDER]).ok) return undefined;
  const index = join(gitDir.out, `smithable-kept-${process.pid}.index`);
  const env = { ...LITERAL, GIT_INDEX_FILE: index };
  try {
    if (!git(dir, ["read-tree", head.out], env).ok) return undefined;
    const listed = (args: string[]) => gitRead(dir, args).out.split("\0").filter(Boolean);
    // Never a file that Git ignores, such as .env.
    const seen = new Set([
      ...listed(["diff", "--name-only", "--no-renames", "-z", "HEAD"]),
      ...listed(["ls-files", "--others", "--exclude-standard", "-z"]),
    ]);
    const names = [...writes.changedPaths(), ROUTE_TREE].filter((name) => seen.has(name));
    if (!names.length || !git(dir, ["add", "-A", "--", ...names], env).ok) return undefined;
    const tree = git(dir, ["write-tree"], env);
    if (!tree.ok) return undefined;
    const message = `smithable: the upgrade to stack profile ${STACK_PROFILE.id}, for your own code to be mended\n\n${TRAILER}: ${STACK_PROFILE.id}\n`;
    const commit = git(dir, ["commit-tree", tree.out, "-p", head.out, "-m", message]);
    if (!commit.ok) return undefined;
    const added = git(dir, ["worktree", "add", "-q", "-b", KEPT_BRANCH, folder, commit.out]);
    if (added.ok)
      return `The upgraded app is kept on the branch ${KEPT_BRANCH}, open in ${KEPT_FOLDER} with a development database of its own. ${steps}`;
    git(dir, ["worktree", "prune"]);
    git(dir, ["update-ref", "-d", REF, commit.out]);
    return undefined;
  } finally {
    rmSync(index, { force: true });
  }
}

/** Whether the project itself, or this folder, is on the kept branch: no place to upgrade from. */
export const onKept = (dir: string): boolean =>
  git(dir, ["symbolic-ref", "-q", "HEAD"]).out === REF;

export interface Mended {
  changes: TreeChange[];
  names: string[];
  /** Files changed on the branch outside src/custom/, which are not taken. */
  others: string[];
}

/** The code mended on the kept branch; a text when it cannot be taken as it is. */
export function mendedCode(dir: string): Mended | string | undefined {
  const kept = keptUpgrade(dir);
  if (!kept) return undefined;
  const open = unsaved(dir);
  if (open?.length)
    return `The kept upgrade in ${KEPT_FOLDER} has changes that are not committed:\n${open.map((line) => `  ${line}\n`).join("")}Commit them there, then run smithable upgrade again. Nothing was changed.\n`;
  if (kept.tip === kept.made) return undefined;
  const diff = gitRead(dir, ["diff", "--name-only", "--no-renames", "-z", kept.made, kept.tip]);
  if (!diff.ok) return `The branch ${KEPT_BRANCH} could not be read. Nothing was changed.\n`;
  const all = diff.out.split("\0").filter(Boolean);
  const own = all.filter((name) => name.startsWith("src/custom/"));
  const others = all.filter((name) => !own.includes(name) && name !== ROUTE_TREE);
  const entry = (commit: string, name: string) => {
    const { ok, out } = git(dir, ["ls-tree", commit, "--", name], LITERAL);
    if (!ok) throw new Error(`Git could not read ${name} on ${KEPT_BRANCH}.`);
    return out.split("\t")[0] ?? "";
  };
  const changes: TreeChange[] = [];
  const names: string[] = [];
  const both: string[] = [];
  for (const name of own) {
    const [mine, before, mended] = [
      entry("HEAD", name),
      entry(kept.base, name),
      entry(kept.tip, name),
    ];
    if (mine === mended) continue;
    if (mine !== before) {
      both.push(name);
      continue;
    }
    const [mode, , blob] = mended.split(" ");
    if (mended && !mode?.startsWith("100"))
      return `${name} on the branch ${KEPT_BRANCH} is not a regular file, so it was not taken. Nothing was changed.\n`;
    const read = mended ? gitRead(dir, ["cat-file", "blob", blob ?? ""], 1 << 26) : undefined;
    if (read && !read.ok) throw new Error(`Git could not read ${name} on ${KEPT_BRANCH}.`);
    changes.push({ path: join(dir, name), data: read ? read.bytes : null });
    names.push(name);
  }
  return both.length
    ? `Changed both in the project and on the branch ${KEPT_BRANCH} since the upgrade was kept:\n${both.map((name) => `  ${name}\n`).join("")}Make them the same in both and commit, or take the kept upgrade away with: git worktree remove --force ${KEPT_FOLDER} && git branch -D ${KEPT_BRANCH}. Nothing was changed.\n`
    : { changes, names, others };
}

/** After an upgrade that was made: the kept one goes, unless something on it was not taken. */
export function endKept(dir: string, mended: Mended | undefined): string {
  const kept = keptUpgrade(dir);
  if (!kept) return "";
  if (!mended?.others.length && drop(dir, kept.tip)) return "";
  const left = mended?.others.length
    ? `Changed on the branch ${KEPT_BRANCH} outside src/custom/, so not taken:\n${mended.others.map((name) => `  ${name}\n`).join("")}`
    : "";
  return `${left}The branch ${KEPT_BRANCH} is still there. When you need nothing more from it: git worktree remove --force ${KEPT_FOLDER} && git branch -D ${KEPT_BRANCH}\n`;
}
