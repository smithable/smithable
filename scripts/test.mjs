// `pnpm test`: Vitest, but a full local run (no path, no filter) is refused outside CI and a gate's
// units step (T2744): a whole-suite run on the machine overloaded it (2026-12-09). Name a path
// (`pnpm test <path>`), or run scripts/verify.sh for the test files the change touched. CI sets CI; the
// gate sets SMITHABLE_FULL_UNITS for its own units step (scripts/gate.sh).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const args = process.argv.slice(2);
// An option that takes a value: the word after it is not a path.
const valued = new Set([
  "--maxWorkers",
  "--minWorkers",
  "--reporter",
  "--exclude",
  "--project",
  "--shard",
  "--outputFile",
  "--testTimeout",
  "--hookTimeout",
  "--teardownTimeout",
  "--retry",
  "--bail",
  "--pool",
  "--root",
  "--dir",
  "--config",
  "-c",
  "--mode",
  "--environment",
]);
const named = new Set(["-t", "--testNamePattern", "--changed", "--related"]);
// A word counts as a path only when it looks like one (a slash, ".test") or exists on disk: the
// value of an option this list does not know ("--testTimeout 60000") is not one (T2744).
function isPath(w) {
  return w.includes("/") || w.includes(".test") || existsSync(w);
}
export function isFull(list) {
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (a === "--") break; // what follows is not read as an option or a filter: no path, a full run
    if (named.has(a) || a.startsWith("--testNamePattern=") || a.startsWith("--changed="))
      return false;
    if (valued.has(a)) i++;
    else if (!a.startsWith("-") && isPath(a)) return false;
  }
  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (isFull(args) && !process.env.CI && !process.env.SMITHABLE_FULL_UNITS) {
    console.error(
      "A full local unit run is refused: run scripts/verify.sh (the test files the change touched) or name a path.",
    );
    process.exit(1);
  }
  const r = spawnSync("pnpm", ["exec", "vitest", "run", ...args], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
