// No test run beside Studio's walk on this machine (T2007): the walk fails on timing when other
// runs load the machine, and it holds releases when it does. A walk runs when a gate is in its
// studio or release-review step (the step file beside its lock, scripts/gate.sh; CI's full job on
// the maintainers' runner takes the same gate), or when scripts/test-studio.mjs is a live process
// started outside one. The unit tests (vitest.config.ts) and the browser checks (ports.mjs) ask
// here before they start; the gate's own checks (GATE_OWN) and a walk's own children are let by.
// A machine with no gate lock file (hosted CI, a contributor's) is never refused.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

// As gate.sh picks it.
function gateHome(env) {
  if (env.GATE_HOME) return env.GATE_HOME;
  const shared = "/var/lib/smithable-gate";
  try {
    accessSync(shared, constants.W_OK);
    return shared;
  } catch {
    return join(env.HOME ?? homedir(), "repos");
  }
}

const minutes = (path) => {
  try {
    return `${Math.round((Date.now() - statSync(path).mtimeMs) / 60_000)} min`;
  } catch {
    return "an unknown time";
  }
};

function gateStep(lock) {
  const stepFile = `${lock}.step`;
  const step = read(stepFile).trim();
  if (step !== "studio" && step !== "release-review") return;
  // A step left by a stopped gate has no lock held. Without flock, nothing is known: not refused.
  // 75 is the lock being held and nothing else, so no error of flock's own refuses a run.
  if (spawnSync("flock", ["-n", "-E", "75", lock, "true"]).status !== 75) return;
  const who = read(`${lock}.who`).trim();
  return `a gate is in its ${step} step (for ${minutes(stepFile)}${who ? `; ${who}` : ""})`;
}

/** This process and those above it. */
function ancestors(proc, pid) {
  const found = new Set();
  for (let next = pid; next > 1 && !found.has(next); ) {
    found.add(next);
    const stat = read(join(proc, String(next), "stat"));
    // Fields are counted from the command name's closing parenthesis; the parent is the second.
    next = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) || 0;
  }
  return found;
}

function liveWalk(proc, self) {
  let names;
  try {
    names = readdirSync(proc);
  } catch {
    return; // no /proc
  }
  const own = ancestors(proc, self);
  for (const name of names) {
    if (!/^\d+$/.test(name) || own.has(Number(name))) continue;
    const [command = "", ...args] = read(join(proc, name, "cmdline")).split("\0");
    // The script node runs, not a file another one is given to read.
    const script = args.find((a) => a && !a.startsWith("-"));
    if (basename(command) !== "node" || !/(^|\/)scripts\/test-studio\.mjs$/.test(script ?? ""))
      continue;
    return `scripts/test-studio.mjs runs (pid ${name})`;
  }
}

/** Why a test run may not start now, or undefined when it may. */
export function walkRunning({ env = process.env, proc = "/proc", self = process.pid } = {}) {
  if (env.GATE_OWN === "1") return;
  const lock = join(gateHome(env), ".gate-lock");
  if (!existsSync(lock)) return;
  const why = gateStep(lock) ?? liveWalk(proc, self);
  return (
    why &&
    `Studio's walk is running: ${why}. No test run starts beside it: wait for it to end (scripts/gate.sh --queue shows the gate), then run this again.`
  );
}

/** Vitest's global setup: the run fails with the reason. */
export default function setup() {
  const why = walkRunning();
  if (why) throw new Error(why);
}

/** For a script: exits 78 with the reason. */
export function walkGuard() {
  const why = walkRunning();
  if (!why) return;
  console.error(`walk-guard: ${why}`);
  process.exit(78);
}
