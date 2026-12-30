// The parts of a full check that run as parallel jobs on GitHub's hosted runners
// (.github/workflows/ci.yml, job full-plan): the example apps in groups, and Studio's steps.
// Main's scheduled run takes everything; a pull request takes what scripts/gate.sh --plan says
// its change needs (T2449), the same plan a local gate draws.
// Every planned folder of examples/ is in exactly one group, so a new example is never left out:
// the slowest ones (CI's times, 2026-12-04) run alone, the rest three at a time.
//   node scripts/full-groups.mjs [--plan "<gate.sh --plan line>"] [--selection] [--burst] [--lockage] [--browser]
//   node scripts/full-groups.mjs --one <example | pair app | studio:part>   one of them alone
//     (.github/workflows/one.yml, T2450); anything else exits 2, so no other command can run.
// Without --plan: every app, Studio, the visual matrix. Prints two lines for $GITHUB_OUTPUT:
//   apps=<{"include":[{"group":"crm"},…]} or empty>   studio=<{"include":[{"part":…,"run":…}]} or empty>
// An empty value means no job of that kind (a matrix cannot be empty).
import { readdirSync } from "node:fs";
import { variants } from "./feature-pairs.mjs";
import { parsePlan } from "./gate-plan.mjs";

const alone = ["crm", "booking", "ultra"];
const AT_A_TIME = 3;

/** @param {string[]} examples @returns {string[]} one space-separated list per job */
export function groups(examples) {
  const rest = examples.filter((e) => !alone.includes(e)).toSorted();
  const out = alone.filter((e) => examples.includes(e));
  for (let i = 0; i < rest.length; i += AT_A_TIME) out.push(rest.slice(i, i + AT_A_TIME).join(" "));
  return out;
}

// Every browser test in scripts/, so that a new one is never left unrun (T3421). The release
// review's has its own part. One at a time: each starts a browser and most a Studio and a preview.
// A test left out says why at its own top; none is now (T4943).
/** @type {string[]} */
export const leftOut = [];
export const browserTests = readdirSync(new URL(".", import.meta.url))
  .filter(
    (f) =>
      /^[a-z0-9-]+-browser\.test\.mjs$/.test(f) &&
      f !== "release-review-browser.test.mjs" &&
      !leftOut.includes(f),
  )
  .toSorted();

// Studio's steps, one job each; the gate runs walk and release review together when the plan says
// studio=yes, and the visual matrix when it says visual=yes. The look walk joins them on GitHub only.
const STUDIO = {
  walk: "pnpm test:studio",
  "release-review": "pnpm test:release-review",
  // The look editors on their own app, applying a look and what a viewer sees of it, the welcome and
  // Smith's hint (T4791).
  look: "STUDIO_LOOK_APPLY=1 node scripts/test-studio-look.mjs",
  visual: "pnpm test:visual",
  // The picture, film and Photos steps: main and full-ci pull requests only (T1491).
  selection: "pnpm test:studio:selection",
  // Undo's wait for the preview under a burst of changes (T1870): main only.
  burst:
    'node scripts/studio-burst.mjs --rounds 10 --undo-slack 3000 --out "$RUNNER_TEMP/studio-burst"',
  // The browser tests of scripts/ and the plain first-look walk (T3421, T3187): main's daily and
  // hand-started runs only, not the run after a merge.
  "browser-tests": `node --test --test-concurrency=1 ${browserTests.map((f) => `scripts/${f}`).join(" ")}`,
  "first-look": "node scripts/first-look-browser.mjs",
  // The versions an app's install pulls in, against their release times (T2118): as the gate,
  // only when the adapter changed.
  lockage: "scripts/typecheck-app.sh --lock-only",
};

/**
 * @param {string} line gate.sh's plan line
 * @param {string[]} examples the folders of examples/
 * @param {{ selection?: boolean, burst?: boolean, lockage?: boolean, browser?: boolean }} extra
 */
export function matrices(line, examples, extra = {}) {
  const { apps, studio, visual } = parsePlan(line);
  const planned =
    apps === "all"
      ? examples
      : apps === "none"
        ? []
        : apps.split(" ").filter((a) => examples.includes(a));
  // These generated apps are independent of the example sample. Give each
  // its own runner on full runs, including full-ci with a sampled plan.
  const jobs = groups(planned);
  if (apps === "all" || extra.selection) jobs.push(...variants);
  const parts = [
    ...(studio ? ["walk", "release-review", "look"] : []),
    ...(visual ? ["visual"] : []),
    ...(extra.selection ? ["selection"] : []),
    ...(extra.burst ? ["burst"] : []),
    ...(extra.lockage ? ["lockage"] : []),
    ...(extra.browser ? ["browser-tests", "first-look"] : []),
  ];
  return {
    apps: jobs.length ? { include: jobs.map((group) => ({ group })) } : null,
    studio: parts.length ? { include: parts.map((part) => ({ part, run: STUDIO[part] })) } : null,
  };
}

/**
 * One example app or one Studio step, as its own matrices, or null when it is neither (T2450).
 * @param {string} selection "crm", a pair app of scripts/feature-pairs.mjs, or "studio:walk"
 * @param {string[]} examples the folders of examples/
 */
export function one(selection, examples) {
  if (selection.startsWith("studio:")) {
    const part = selection.slice("studio:".length);
    if (!Object.hasOwn(STUDIO, part)) return null;
    return { apps: null, studio: { include: [{ part, run: STUDIO[part] }] } };
  }
  // A plain folder name or a listed pair app: it reaches a shell (through env, quoted) on a hosted
  // runner.
  const known = variants.includes(selection) || examples.includes(selection);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(selection) || !known) return null;
  return { apps: { include: [{ group: selection }] }, studio: null };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--plan");
  const line = at >= 0 ? args[at + 1] : "apps=all studio=yes visual=yes why=main's full check";
  const examples = readdirSync(new URL("../examples/", import.meta.url), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const pick = args.indexOf("--one");
  const m =
    pick >= 0
      ? one(args[pick + 1] ?? "", examples)
      : matrices(line, examples, {
          selection: args.includes("--selection"),
          burst: args.includes("--burst"),
          lockage: args.includes("--lockage"),
          browser: args.includes("--browser"),
        });
  if (!m) {
    console.error(
      `full-groups: "${args[pick + 1] ?? ""}" is neither a folder of examples/, a pair app nor studio:<${Object.keys(STUDIO).join("|")}>`,
    );
    process.exit(2);
  }
  console.log(`apps=${m.apps ? JSON.stringify(m.apps) : ""}`);
  console.log(`studio=${m.studio ? JSON.stringify(m.studio) : ""}`);
}
