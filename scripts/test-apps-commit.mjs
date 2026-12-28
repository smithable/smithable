import { spawnSync } from "node:child_process";

/**
 * Commits in `dir` with an identity of its own, so a machine without one configured commits too.
 * `args` are git commit's other arguments. A commit that fails throws, unless `check` is false.
 */
export function commitIn(dir, args, { check = true } = {}) {
  const result = spawnSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@smithable.invalid", "commit", ...args],
    { cwd: dir, encoding: "utf8" },
  );
  if (check && result.status !== 0)
    throw new Error(`git commit ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
  return result;
}
