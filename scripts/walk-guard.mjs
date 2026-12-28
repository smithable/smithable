// While a heavy job that is not a gate (GATE_RUN) holds the gate's lock, a browser check and a full
// unit run are refused, with the holder named (T2027); up to NAMED test files still run. No test run
// at all beside Studio's walk (T2007): the walk fails on timing when other runs load the machine,
// and it holds releases when it does. A walk runs when a gate is in its studio or release-review step
// (the step file beside its lock, scripts/gate.sh; CI's full job on the maintainers' runner takes the
// same gate), or when scripts/test-studio.mjs is a live process started outside one. The unit tests
// (vitest.config.ts) and the browser scripts (walkGuard, ports.mjs) ask here before they start; the
// lock holder's own checks (GATE_OWN) and a walk's own children are let by. A machine with no gate
// lock file (hosted CI, a contributor's) is never refused.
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

// Without flock, nothing is known: not refused. 75 is the lock being held and nothing else, so no
// error of flock's own refuses a run.
const held = (lock) => spawnSync("flock", ["-n", "-E", "75", lock, "true"]).status === 75;

const holder = (lock) => read(`${lock}.who`).trim();

function gateStep(lock) {
  const stepFile = `${lock}.step`;
  const step = read(stepFile).trim();
  if (step !== "studio" && step !== "release-review") return;
  // A step left by a stopped gate has no lock held.
  if (!held(lock)) return;
  const who = holder(lock);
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

// The gate's lock, where it exists and the run is not one of its holder's own.
const askedLock = (env) => {
  if (env.GATE_OWN === "1") return;
  const lock = join(gateHome(env), ".gate-lock");
  return existsSync(lock) ? lock : undefined;
};

/** Why no test run at all may start now (a Studio walk), or undefined. */
export function walkRunning({ env = process.env, proc = "/proc", self = process.pid } = {}) {
  const lock = askedLock(env);
  if (!lock) return;
  const why = gateStep(lock) ?? liveWalk(proc, self);
  return (
    why &&
    `Studio's walk is running: ${why}. No test run starts beside it: wait for it to end (scripts/gate.sh --queue shows the gate), then run this again.`
  );
}

/** Why a heavy run (a browser, every unit test) may not start now, or undefined when it may. */
export function heavyRunning(options = {}) {
  const walk = walkRunning(options);
  if (walk) return walk;
  // A job's turn in the gate's queue, not a gate: beside a gate only its walk is refused.
  const lock = askedLock(options.env ?? process.env);
  if (!lock || read(`${lock}.step`).trim() !== "job" || !held(lock)) return;
  return `A heavy job holds the queue: ${holder(lock) || "holder unknown"}. A browser run or a full unit run does not start beside it: wait for it to end (scripts/gate.sh --queue), or take a turn with SESSION=<name> GATE_RUN='<command>' scripts/gate.sh. A run whose file filters match at most ${NAMED} test files passes, as in \`pnpm exec vitest run packages/<name>/src/<file>.test.ts\`; the word after -u or --update is that option's value, not a filter, so -u goes last.`;
}

const NOT_BESIDE = (what) =>
  `A full unit run does not start beside other heavy work (${what}). Never a second full suite: wait for it to end (scripts/gate.sh --queue), or name at most 3 test files.`;

/** Why a full unit run (no filter, or more than NAMED files) may not start now: a second full suite beside heavy work (T2094). */
export function fullRunRunning({ env = process.env, proc = "/proc", self = process.pid } = {}) {
  const lock = askedLock(env);
  if (!lock) return;
  if (held(lock)) {
    const step = read(`${lock}.step`).trim();
    const who = holder(lock);
    return `${NOT_BESIDE(`a gate holds the queue${step ? ` (step ${step})` : ""}${who ? `: ${who}` : ""}`)}`;
  }
  let names;
  try {
    names = readdirSync(proc);
  } catch {
    return;
  }
  const own = ancestors(proc, self);
  for (const name of names) {
    if (!/^\d+$/.test(name) || own.has(Number(name))) continue;
    const [command = "", ...args] = read(join(proc, name, "cmdline")).split("\0");
    const script = args.find((a) => a && !a.startsWith("-"));
    if (
      basename(command) === "node" &&
      /(^|\/)scripts\/test-(studio|apps)[\w-]*\.mjs$/.test(script ?? "")
    )
      return NOT_BESIDE(`${basename(script)} runs outside the queue (pid ${name})`);
  }
}

const NAMED = 3;

/**
 * Whether this vitest run starts one to NAMED test files, counted as vitest counts them: its own
 * parser says which arguments are file filters (-u, --update and --changed take the word after
 * them as their value) and its glob says which files they match.
 */
export async function startsFewFiles(project, args) {
  const { parseCLI } = await import("vitest/node");
  // parseCLI changes the array it is given.
  const filters = parseCLI(["vitest", ...args]).filter.map((f) => f.replace(/:\d+$/, ""));
  if (!filters.length) return false;
  const { testFiles } = await project.globTestFiles(filters);
  return testFiles.length > 0 && testFiles.length <= NAMED;
}

/** Vitest's global setup: the run fails with the reason. */
export default async function setup(project) {
  const full = heavyRunning() ?? fullRunRunning();
  // Nothing to refuse: the command line is not read (an editor's runner has flags of its own).
  if (!full) return;
  const few = await startsFewFiles(project, process.argv.slice(2)).catch(() => false);
  const why = few ? walkRunning() : full;
  if (why) throw new Error(why);
}

/** For a script that starts a browser: exits 78 with the reason. */
export function walkGuard() {
  const why = heavyRunning();
  if (!why) return;
  console.error(`walk-guard: ${why}`);
  process.exit(78);
}

/** What the walk serves from `site/` (the theme lab's public mode, the voice files) when `pnpm site` has not built it, or undefined (T4195). */
export function siteMissing(repo) {
  const wanted = ["theme-lab/index.html", "vad"];
  const absent = wanted.filter((f) => !existsSync(join(repo, "site", f)));
  if (absent.length)
    return `site/${absent.join(" and site/")} is not built here (a fresh worktree has no site/): run pnpm site first, then pnpm test:studio.`;
}
