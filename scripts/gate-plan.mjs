// What a gate runs for a change, beyond gate.sh's own rules (its plan_today): the generated-code
// snapshot says which example apps the change reaches. gate.sh calls
//   node scripts/gate-plan.mjs [--check-snapshot] "<today's plan line>"
// and prints what comes back: "apps=<all|none|name…> studio=<yes|no> visual=<yes|no> why=<reason>".
// The rows below are numbered by priority: among 1 to 4 the widest wins, from 5 down what each
// part needs is added together. Main's scheduled full run covers what a narrowed plan leaves out.
//   GATE_CHANGED   the changed paths, one a line (gate.sh's changes)
//   GATE_BASE      the commit to compare with (default origin/main); the merge base is taken
//   GATE_HEAD      the commit that holds the change (default: the working copy, new files included)
//   GATE_ALL_APPS  1: every example app (the pull request's label all-apps)
//   GATE_FAILED_FILE  the apps that failed in this branch's last run, kept in a narrowed plan
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const SNAPSHOT = "packages/adapter-tanstack/src/__snapshots__/generate.test.ts.snap";
/** Row 5: so many examples with changed output are not all run, but these. */
const WIDE = 8;
const SAMPLE = 3;
const FIXED = "booking";

const DOCUMENT = /^(docs\/|[^/]*\.md$)/;
/** What no browser check reads (the site is built and checked in every gate). */
const UNREAD = /^(fixes\/|site\/|\.gitignore$|\.github\/[^/]*\.md$)/;
/** Row 1: what installs, builds or decides the gate itself. */
const FOUNDATION =
  /^(pnpm-[^/]*|biome\.json|scripts\/(embed|gate|gate-plan)\.(mjs|sh)|\.github\/(workflows|actions)\/.*)$|(^|\/)tsconfig[^/]*\.json$|^(?!examples\/)([^/]+\/)*package\.json$/;
/** Row 2: sensitive paths, matched as whole words of the path (also split at camelCase). */
const WORDS = new RegExp(
  "(^|[/._-])(auth|authn|authz|authentication|authorization|oauth|sign[-_]?in|log[-_]?in|sessions?|access|permissions?|roles?" +
    "|gateway|sandbox(es|ed|ing)?|docker[-_]?guard|mail|mails|mailer|send[-_]?e?mail|invites?|invitations?" +
    "|legal|terms|privacy|licen[cs]es?|dpa|migrations?|backups?|restores?|infra|tofu|secrets?|credentials?|gitleaks" +
    "|pre[-_]push|pre[-_]commit)([/._-]|$)",
  "i",
);
const SENSITIVE_PLACE =
  /\.tf(vars)?$|(^|\/)\.githooks\/|(^|\/)\.claude\/(hooks\/|settings)|(^|\/)\.github\/workflows\/|(^|\/)deploy\/host/;
export const sensitive = (path) =>
  WORDS.test(path) ||
  WORDS.test(path.replace(/([a-z0-9])([A-Z])/g, "$1-$2")) ||
  SENSITIVE_PLACE.test(path);
/** Row 3: helpers the apps' check and Studio's both use. */
const SHARED_HELPER = /^scripts\/(ports|patience|fake-model|gate-ports)\.mjs$/;
/** Row 4: the apps' check itself. */
const APPS_CHECK = /^scripts\/(test-apps[^/]*|upgrade-flow)\.mjs$/;
/** A test file vitest runs. */
const VITEST_FILE = /^(packages|apps)\/[^/]+\/src\/.*\.test\.ts$/;
/** The scripts' tests lint runs; any other (a browser's, an HTTP run's) is a check of its own. */
const LINT = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
  .scripts.lint.split(" ")
  .filter((word) => /^scripts\/.*\.test\.mjs$/.test(word));
const testFile = (path) => VITEST_FILE.test(path) || LINT.includes(path);
/** Row 8: with the test files, the snapshots vitest alone reads. */
const SNAPSHOTS = /^(packages|apps)\/[^/]+\/src\/(.*\/)?__snapshots__\//;
const unitOnly = (path) => testFile(path) || SNAPSHOTS.test(path);
/** Row 9: what only Studio's checks load. */
const STUDIO_SIDE =
  /^(apps\/studio\/|packages\/(look-editor|index)\/|packages\/cli\/src\/studio|scripts\/(test-studio|studio-|release-review|scenario-clock|test-visual|visual-|picture-picker-browser|preview-pages-checks|static-state-checks|theme-lab-checks|look-|[^/]*-look))/;
/** Where a change can alter the generated code, so the snapshot is asked. */
const OUTPUT_SOURCE = /^(packages|examples)\//;
/** Row 10's "+crm": its check also tests the engine's own commands. */
const COMMANDS = /^packages\/(cli|core)\/src\//;

/**
 * The files vitest has to run when the change is test files alone (lint runs the scripts' own);
 * undefined when it is anything more, and the gate then runs every unit test.
 */
export function testsAlone(changed) {
  const paths = changed.filter(Boolean);
  if (paths.length && paths.every(testFile)) return paths.filter((p) => VITEST_FILE.test(p));
}

export function parsePlan(line) {
  const m = /^apps=(.*?) studio=(yes|no) visual=(yes|no) why=(.*)$/.exec(line.trim());
  if (!m) throw new Error(`not a plan line: ${line}`);
  return { apps: m[1], studio: m[2] === "yes", visual: m[3] === "yes", why: m[4] };
}
export const planLine = ({ apps, studio, visual, why }) =>
  `apps=${apps} studio=${studio ? "yes" : "no"} visual=${visual ? "yes" : "no"} why=${why}`;

/** The test in generate.test.ts whose entry holds what an example's texts and look change. */
export const LOOKS = "the files its texts and look change are as reviewed";

/**
 * A snapshot's entries by example: its output from the spec alone, the generated package.json
 * among it, and what its texts and look change.
 */
export function snapshotParts(text) {
  const output = new Map();
  const looks = new Map();
  const packages = new Map();
  for (const block of text.split("\nexports[`").slice(1)) {
    const example = /^\.\.\/\.\.\/\.\.\/examples\/([^/]+)\//.exec(block)?.[1];
    if (!example) continue;
    const entry = block.trimEnd();
    if (entry.split("\n", 1)[0].includes(`> ${LOOKS} 1`)) {
      looks.set(example, entry);
      continue;
    }
    output.set(example, `${output.get(example) ?? ""}\n${entry}`);
    if (entry.split("\n", 1)[0].includes("> package.json 1`] =")) packages.set(example, entry);
  }
  if (!output.size) throw new Error("the snapshot holds no example");
  return { output, packages, looks };
}

/** The examples that are drawn: lowest SHA-256 of the change's patch id and the name first. */
export function sample(names, patchId, n = SAMPLE) {
  const key = (name) =>
    createHash("sha256")
      .update(patchId + name)
      .digest("hex");
  return names.toSorted((a, b) => (key(a) < key(b) ? -1 : 1)).slice(0, n);
}

/**
 * The plan. `facts` reads the repository, only when a row needs it:
 * snapshots() gives { base, head } as snapshotParts, patchId() the change's, failed() the apps
 * of the last failed run.
 */
export function plan(today, changed, facts) {
  const examples = facts.examples.toSorted();
  const every = new Set(examples);
  const now = parsePlan(today);
  const nowApps =
    now.apps === "all"
      ? every
      : new Set(now.apps === "none" ? [] : now.apps.split(" ").filter((a) => every.has(a)));
  const line = (apps, studio, visual, why) => {
    const list = examples.filter((e) => apps.has(e));
    const text = list.length === examples.length ? "all" : list.join(" ") || "none";
    return planLine({ apps: text, studio, visual, why });
  };

  const paths = changed.filter((p) => p && !DOCUMENT.test(p) && !UNREAD.test(p));
  // Nothing a check reads, or nothing at all (main's own run): as gate.sh has it.
  if (!paths.length) return today;
  const product = paths.filter((p) => !unitOnly(p));

  if (paths.some((p) => FOUNDATION.test(p)))
    return line(every, true, true, "row 1: dependencies, the workflow or the gate itself changed");

  let snapshots;
  if (paths.some((p) => OUTPUT_SOURCE.test(p))) {
    try {
      snapshots = facts.snapshots();
    } catch (error) {
      if (error.stale) throw error;
      return line(every, true, true, `every app: no snapshot to compare (${error.message})`);
    }
  }
  const unseen = snapshots && examples.find((e) => !snapshots.head.output.has(e));
  if (unseen) return line(every, true, true, `every app: the snapshot holds nothing of ${unseen}`);
  const differs = (a, b, name) => a.get(name) !== b.get(name);
  const reached = snapshots
    ? examples.filter((e) => differs(snapshots.base.output, snapshots.head.output, e))
    : [];
  if (
    snapshots &&
    examples.some(
      (e) =>
        snapshots.base.packages.has(e) &&
        differs(snapshots.base.packages, snapshots.head.packages, e),
    )
  )
    return line(every, true, true, "row 1b: a generated package.json changed");
  if (product.some((p) => SHARED_HELPER.test(p)))
    return line(every, true, now.visual, "row 3: a helper both browser checks use changed");

  // From here on the apps may be narrowed: those that failed last time stay in.
  const kept = () => facts.failed().filter((a) => every.has(a));
  const narrowed = (apps, studio, visual, why) => {
    const more = kept().filter((a) => !apps.has(a));
    return line(
      new Set([...apps, ...more]),
      studio,
      visual,
      more.length ? `${why}; failed last time: ${more.join(" ")}` : why,
    );
  };
  const asToday = (why) => narrowed(nowApps, now.studio, now.visual, `${why}: ${now.why}`);

  if (product.some(sensitive)) return asToday("row 2: a sensitive path");
  if (product.some((p) => APPS_CHECK.test(p))) return asToday("row 4: the apps' check");

  // Output that changed only with an example's texts and look never picks the row: it adds to it.
  const looked = snapshots
    ? examples.filter(
        (e) => !reached.includes(e) && differs(snapshots.base.looks, snapshots.head.looks, e),
      )
    : [];
  const withLooks = (planned) => {
    const { apps, studio, visual, why } = parsePlan(planned);
    if (apps === "all" || !looked.length) return planned;
    const chosen = new Set(apps === "none" ? [] : apps.split(" "));
    const left = looked.filter((e) => !chosen.has(e));
    const wide = reached.length + looked.length >= WIDE;
    const added = wide ? sample(left, facts.patchId()) : left;
    const said = `${looked.length} changed with their texts and look${wide ? ", sampled" : ""}: ${added.join(" ") || "none more"}`;
    return line(new Set([...chosen, ...added]), studio, visual, `${why}; ${said}`);
  };

  const own = new Set(
    product.map((p) => /^examples\/([^/]+)\//.exec(p)?.[1]).filter((e) => e && every.has(e)),
  );
  const withCommands = product.some((p) => COMMANDS.test(p));
  if (reached.length >= WIDE) {
    const apps = new Set([FIXED, ...own, ...(withCommands ? ["crm"] : []), ...kept()]);
    const drawn = sample(
      reached.filter((e) => !apps.has(e)),
      facts.patchId(),
    );
    const again = kept();
    return withLooks(
      line(
        new Set([...apps, ...drawn].filter((e) => every.has(e))),
        true,
        now.visual,
        `row 5: ${reached.length} examples' output changed; sampled ${drawn.join(" ") || "none"}${again.length ? `; failed last time: ${again.join(" ")}` : ""}`,
      ),
    );
  }
  if (reached.length) {
    const apps = new Set([...reached, ...own, ...(nowApps.has("crm") ? ["crm"] : [])]);
    return withLooks(
      narrowed(apps, now.studio, now.visual, `row 6: output changed: ${reached.join(" ")}`),
    );
  }
  if (!product.length)
    return withLooks(
      narrowed(
        new Set(),
        false,
        paths.every(testFile) ? false : now.visual,
        "row 8: only unit tests and snapshots",
      ),
    );
  if (product.every((p) => p.startsWith("examples/")))
    return withLooks(asToday("row 7: only examples"));
  if (product.every((p) => STUDIO_SIDE.test(p)))
    return withLooks(
      narrowed(new Set(), true, now.visual, "row 9: only Studio's side, output unchanged"),
    );
  if (product.every((p) => /^(apps\/studio|packages|examples|scripts)\//.test(p))) {
    const apps = new Set([...own, FIXED, ...(withCommands ? ["crm"] : [])]);
    return withLooks(
      narrowed(
        new Set([...apps].filter((e) => every.has(e))),
        true,
        now.visual,
        "row 10: engine source, output unchanged",
      ),
    );
  }
  return withLooks(asToday("row 11"));
}

const git = (args, options = {}) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
    ...options,
  });

/** The change as two commits-or-trees: the merge base, and the head or the working copy's tree. */
export function changeEnds(env, cwd) {
  const head = env.GATE_HEAD || undefined;
  const base = git(["merge-base", env.GATE_BASE || "origin/main", head ?? "HEAD"], { cwd }).trim();
  // mark-verified.sh's tree: tracked and new files, as a commit of it all would have.
  const markVerified = fileURLToPath(new URL("mark-verified.sh", import.meta.url));
  const tree =
    head ?? execFileSync("bash", [markVerified, "--tree"], { cwd, encoding: "utf8" }).trim();
  return { base, tree };
}

/**
 * The same id for the same change, uncommitted or committed, here or in CI: one diff, between the
 * merge base's tree and the change's, whatever git's own settings say.
 */
export function patchId({ base, tree }, cwd) {
  const diff = git(
    [
      "-c",
      "core.quotePath=true",
      "diff-tree",
      "-r",
      "-p",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      "--full-index",
      "--diff-algorithm=myers",
      "-U3",
      base,
      tree,
    ],
    { cwd },
  );
  return git(["patch-id", "--stable"], { cwd, input: diff }).split(" ")[0];
}

function repositoryFacts(env, cwd, checkSnapshot) {
  let ends;
  const change = () => {
    ends ??= changeEnds(env, cwd);
    return ends;
  };
  return {
    examples: readdirSync(join(cwd, "examples"), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name),
    snapshots() {
      const { base, tree } = change();
      // The snapshot says what the output is only once its test has passed on these files: a gate
      // runs it among its units before the apps, and scripts/verify.sh writes this record only when
      // it ran it (a change that touched the snapshot, or VERIFY_SNAPSHOT=1); --plan runs nothing.
      if (checkSnapshot && !env.GATE_HEAD) {
        const verified = join(
          git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd }).trim(),
          "verified",
          tree,
        );
        if (!existsSync(verified))
          throw Object.assign(
            new Error(
              "the generated-code snapshot's test has not passed on these files, so the snapshot may be stale and the plan wrong: run VERIFY_SNAPSHOT=1 scripts/verify.sh (or the gate), then --plan again",
            ),
            { stale: true },
          );
      }
      const at = (rev) => snapshotParts(git(["show", `${rev}:${SNAPSHOT}`], { cwd }));
      return { base: at(base), head: at(tree) };
    },
    patchId: () => patchId(change(), cwd),
    failed() {
      const file = env.GATE_FAILED_FILE;
      if (!file || !existsSync(file)) return [];
      // A run of one part of an example (name:part) brings the whole example back.
      const names = readFileSync(file, "utf8").split(/\s+/).filter(Boolean);
      return [...new Set(names.map((n) => n.split(":")[0]))];
    },
  };
}

function main(argv, env, cwd) {
  const checkSnapshot = argv[0] === "--check-snapshot";
  const today = argv.at(-1);
  parsePlan(today);
  const changed = (env.GATE_CHANGED ?? "").split("\n");
  const line = plan(today, changed, repositoryFacts(env, cwd, checkSnapshot));
  if (env.GATE_ALL_APPS !== "1") return line;
  // Every app, and whatever else the change itself asks for.
  const planned = parsePlan(line);
  return planLine({
    ...planned,
    apps: "all",
    why: `every app asked for (all-apps): ${planned.why}`,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Exit 0 and the files for vitest (a deleted one left out), or exit 1: every test is run.
  if (process.argv[2] === "--tests-alone") {
    const files = testsAlone((process.env.GATE_CHANGED ?? "").split("\n"));
    if (!files) process.exit(1);
    for (const file of files) if (existsSync(file)) console.log(file);
    process.exit(0);
  }
  try {
    console.log(main(process.argv.slice(2), process.env, process.cwd()));
  } catch (error) {
    console.error(`gate-plan: ${error.message}`);
    process.exit(error.stale ? 3 : 1);
  }
}
