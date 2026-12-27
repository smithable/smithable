// Runs `pnpm test:apps` for every example at the same time, one process each with its own
// ports, and prints each example's lines as they come, prefixed with its name, so a run that
// stops shows where. Same checks as scripts/test-apps.mjs, which this runs; about as long as
// the slowest example. Stopping this stops them, and they stop their servers.
// TEST_APPS_CONCURRENCY limits how many run at once (default: half the cores, at least two): all
// ten at once on eight cores put the load at nine to twelve, and a server's health or a page's
// hydration waited past its time (2026-10-18); the self-hosted CI runner runs three, since it
// shares the machine with the sessions' own work.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { variants } from "./feature-pairs.mjs";
import { appBases } from "./ports.mjs";
import { RETRIED, retriedNote } from "./test-apps-first-load.mjs";
import { walkRecord } from "./walk-record.mjs";

const repo = new URL("..", import.meta.url).pathname;
// The examples named on the command line, or every example (scripts/gate.sh names the ones a
// change needs).
const named = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(join(repo, "examples"), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
if (!process.argv.slice(2).length) named.push(...variants);
// The slowest first, so that none of them starts last and runs alone (CI's times, 2026-11-25);
// the rest keep their order after them. ultra, with every kind of page, is the longest by far.
const slowest = ["ultra", "crm", "booking", "status", "invoicing", "kiosk"];
const rank = (e) => (slowest.includes(e) ? slowest.indexOf(e) : slowest.length);
const examples = named.toSorted((a, b) => rank(a) - rank(b));

// Each example its own ports from the base (TEST_APPS_PORT, default 4400); two checkouts testing at
// the same time keep apart by bases 1000 apart (appBases in ports.mjs, which gate-ports.mjs checks too).
const ports = appBases(Number(process.env.TEST_APPS_PORT ?? 4400), examples.length);

const passed = walkRecord("scripts/test-apps-parallel.mjs");
const children = new Set();
const specRun = process.env.SPEC_RUN ?? randomUUID();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    for (const child of children) child.kill(signal);
    process.exit(130);
  });
const width = Math.max(...examples.map((e) => e.length));
const atOnce = Math.max(
  1,
  Number(process.env.TEST_APPS_CONCURRENCY) || Math.max(2, Math.floor(cpus().length / 2)),
);
let retried = 0;
/** Runs `tasks` with at most `atOnce` in flight, keeping their order in the results. */
async function limited(tasks) {
  const results = new Array(tasks.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(atOnce, tasks.length) }, async () => {
      while (i < tasks.length) {
        const at = i++;
        results[at] = await tasks[at]();
      }
    }),
  );
  return results;
}
/** Runs one example in its own process on the ports from `port`; resolves with its exit code. */
const run = (example, port, label = example) =>
  new Promise((resolve) => {
    const child = spawn("node", [join(repo, "scripts/test-apps.mjs"), example], {
      cwd: repo,
      env: { ...process.env, SPEC_RUN: specRun, TEST_APPS_PORT: String(port) },
    });
    children.add(child);
    // Each line as it comes, so a stuck run shows which step it is in.
    const prefix = `${label.padEnd(width)} | `;
    let pending = "";
    const write = (chunk) => {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (line.includes(RETRIED)) retried++;
        process.stdout.write(`${prefix}${line}\n`);
      }
    };
    child.stdout.on("data", write);
    child.stderr.on("data", write);
    child.on("close", (code) => {
      if (pending) process.stdout.write(`${prefix}${pending}\n`);
      children.delete(child);
      resolve({ example, code });
    });
  });
// An app that failed is generated and tested once more (T2195): green the second time passes and is
// named below; a real failure fails twice and still stops the gate. The second run takes the same
// slot at once (T2242), so it runs beside the others and not one by one after them.
// Only a few: a fault every app shares would run them all again and tell nothing new.
const MOST_RETRIED = 2;
const firstFailed = [];
const second = new Set();
let secondRuns = 0;
await limited(
  examples.map((example, i) => async () => {
    const first = await run(example, ports[i]);
    if (first.code === 0) return;
    firstFailed.push(example);
    if (secondRuns >= MOST_RETRIED) return;
    secondRuns++;
    console.log(`\nRunning ${example} once more (it failed the first time).`);
    const again = await run(example, ports[i], `${example} (2nd)`);
    if (again.code === 0) second.add(example);
  }),
);
if (firstFailed.length > MOST_RETRIED)
  console.log(
    `\nNo second run for ${firstFailed.length - MOST_RETRIED} of ${firstFailed.length} failed apps (more than ${MOST_RETRIED}): that is no flake.`,
  );
const failed = firstFailed.filter((e) => !second.has(e));
const secondNote = second.size
  ? `\nPassed on a second run (a flake to fix, not a pass to trust): ${[...second].join(", ")}`
  : "";
console.log(
  failed.length
    ? `\nFailed: ${failed.join(", ")}${retriedNote(retried)}${secondNote}`
    : `\nAll ${examples.length} example apps passed.${retriedNote(retried)}${secondNote}`,
);
if (!failed.length) passed(examples.join(" "));
// For the gate's next plan of this branch (scripts/gate-plan.mjs): what failed stays in it.
const note = process.env.GATE_FAILED_FILE;
if (note)
  try {
    // Renamed into place: a run cut off here leaves the earlier note whole.
    if (failed.length) {
      // A cut-off run's leftover may be another user's: removed, not written over.
      rmSync(`${note}.new`, { force: true });
      writeFileSync(`${note}.new`, `${failed.join("\n")}\n`);
      renameSync(`${note}.new`, note);
    } else rmSync(note, { force: true });
  } catch (error) {
    console.error(`The failed apps could not be noted for the next run: ${error.message}`);
  }
process.exit(failed.length ? 1 : 0);
