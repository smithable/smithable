// T4627: who may take CI's fast lane, asked through the shell of ci.yml's own steps on real commits.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { activeSince, classify, LANE_END, MAX_FILES, MAX_LINES } from "./fast-scope.mjs";

const { parse } = createRequire(new URL("../packages/core/package.json", import.meta.url))("yaml");
const workflow = parse(
  readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"),
);
const scope = workflow.jobs.scope.steps.find((s) => s.id === "scope").run;
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const CARD = "apps/studio/src/builder/Card.tsx";
const CARD_TEST = "apps/studio/src/builder/card.test.tsx";
const BODY = "Tidies the card.\r\n\r\nFast lane: presentation\r\n";
const HOUR_AGO = new Date(Date.now() - 3_600_000).toISOString().replace(/\.\d+Z$/, "Z");
const OPEN = Date.now() < LANE_END - 60_000;

/** ci.yml's scope step on a pull request: `change` edits the branch, `main` moves main after it left. */
function scoped(change, { env = {}, main } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "fast-scope-"));
  made.push(dir);
  const git = (...a) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], {
      cwd: dir,
      encoding: "utf8",
    }).trim();
  const w = {
    dir,
    git,
    write(path, text) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    },
  };
  const commit = (m) => {
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", m);
  };
  git("init", "-q", "-b", "main");
  mkdirSync(join(dir, "scripts"));
  for (const f of [
    "fast-scope.mjs",
    "sensitive-read.mjs",
    "sensitive-paths.txt",
    "speech-paths.mjs",
  ])
    cpSync(new URL(f, import.meta.url), join(dir, "scripts", f));
  w.write(CARD, 'export const Card = () => <p className="a">Card</p>;\n');
  w.write(CARD_TEST, "// tests\n");
  w.write("apps/studio/src/seen.ts", 'export const seen = () => localStorage.getItem("seen");\n');
  w.write("docs/site/faq.md", "# Questions\n");
  w.write("packages/core/src/ir.ts", "export const a = 1;\n");
  commit("base");
  git("checkout", "-q", "-b", "pr");
  change(w);
  commit("change");
  const head = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  if (main) {
    main(w);
    commit("main moved");
  }
  git("merge", "-q", "--no-ff", "-m", "merge", "pr");
  for (const f of ["out", "summary"]) writeFileSync(join(dir, `../${f}-${head}`), "");
  const [out, summary] = ["out", "summary"].map((f) => join(dir, `../${f}-${head}`));
  made.push(out, summary);
  const run = spawnSync("bash", ["-e", "-c", scope], {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_OUTPUT: out,
      GITHUB_STEP_SUMMARY: summary,
      BASE: git("rev-parse", "HEAD^1"),
      FULL_CI: "false",
      LABELLED: "false",
      FORK: "false",
      FAST_LANE: HOUR_AGO,
      PR_HEAD: head,
      PR_BODY: BODY,
      ...env,
    },
  });
  assert.equal(run.status, 0, run.stderr);
  const said = Object.fromEntries(
    [...readFileSync(out, "utf8").matchAll(/^(\w+)=(\w*)$/gm)].map((m) => [m[1], m[2]]),
  );
  return { ...said, why: /Fast lane: .*/.exec(run.stderr)?.[0] ?? "" };
}
const tidy = (w) => {
  w.write(CARD, 'export const Card = () => <p className="b">Card</p>;\n');
  w.write(CARD_TEST, "// more tests\n");
};

/** The same small change with something more beside it. */
const also = (more) => (w) => {
  tidy(w);
  more(w);
};

test("a small Studio change with its test takes the lane, also when main has moved on", {
  skip: !OPEN,
}, () => {
  assert.equal(scoped(tidy).fast, "true");
  assert.equal(
    scoped(tidy, { main: (w) => w.write("packages/core/src/ir.ts", "export const a = 2;\n") }).fast,
    "true",
  );
  assert.equal(scoped((w) => w.write("docs/site/faq.md", "# Answers\n")).fast, "true");
});

test("off, asked for by nobody, labelled, a fork's or another head: the ordinary run", {
  skip: !OPEN,
}, () => {
  for (const env of [
    { FAST_LANE: "" },
    { FAST_LANE: "true" },
    { FAST_LANE: "2099-01-01T00:00:00Z" },
    { PR_BODY: "Tidies the card." },
    { PR_BODY: "Fast lane: anything" },
    { LABELLED: "true" },
    { FORK: "true" },
    { FULL_CI: "true" },
    { PR_HEAD: "0".repeat(40) },
  ]) {
    const got = scoped(tidy, { env });
    assert.equal(got.fast, "false", JSON.stringify(env));
    assert.equal(got.basics, "true");
  }
});

test("mixed changes, renames across the line, links and state all fall back", {
  skip: !OPEN,
}, () => {
  const cases = {
    "a core file beside it": also((w) =>
      w.write("packages/core/src/ir.ts", "export const a = 3;\n"),
    ),
    "a rename out of core": (w) => {
      tidy(w);
      w.git("mv", "packages/core/src/ir.ts", "apps/studio/src/builder/ir.ts");
    },
    "a link": also((w) =>
      execFileSync("ln", ["-s", "/etc/passwd", join(w.dir, "apps/studio/src/builder/link.ts")]),
    ),
    "an executable": also((w) => chmodSync(join(w.dir, CARD), 0o755)),
    "no test": (w) => w.write(CARD, "export const Card = () => null;\n"),
    "only a deleted test": (w) => {
      w.write(CARD, "export const Card = () => null;\n");
      rmSync(join(w.dir, CARD_TEST));
    },
    "a file that keeps state": also((w) =>
      w.write("apps/studio/src/seen.ts", 'export const seen = () => localStorage.getItem("s");\n'),
    ),
    "state taken out": also((w) =>
      w.write("apps/studio/src/seen.ts", "export const seen = () => null;\n"),
    ),
    "a call to the service": also((w) =>
      w.write(CARD, 'import { api } from "../api";\nexport const Card = () => api.undo();\n'),
    ),
    "its own rules": also((w) => w.write("scripts/fast-scope.mjs", 'console.log("true");\n')),
    "the workflow": also((w) => w.write(".github/workflows/ci.yml", "jobs: {}\n")),
    "the scanner's ignore file": also((w) => w.write(".gitleaksignore", "x\n")),
    "a sensitive screen": also((w) =>
      w.write("apps/studio/src/builder/who-can.ts", "export {};\n"),
    ),
  };
  for (const [name, change] of Object.entries(cases)) {
    const got = scoped(change);
    assert.equal(got.fast, "false", name);
    assert.match(got.why, /^Fast lane: false \(/, name);
  }
});

test("without main's copy of the rules nothing is fast", { skip: !OPEN }, () => {
  const got = scoped(tidy, { main: (w) => rmSync(join(w.dir, "scripts/sensitive-paths.txt")) });
  assert.equal(got.fast, "false");
});

test("the limits, and lines that reach beyond the page", () => {
  const file = (path, lines) => ({
    path,
    oldMode: "100644",
    mode: "100644",
    before: "",
    after: "",
    lines,
  });
  const go = (files) => classify({ files, sensitive: [], body: BODY }).fast;
  const t = file(CARD_TEST, ["a"]);
  assert.equal(go([t, file(CARD, ["a"])]), true);
  assert.equal(go([t, file(CARD, Array(MAX_LINES).fill("a"))]), false);
  assert.equal(
    go(Array.from({ length: MAX_FILES + 1 }, (_, i) => file(`docs/site/${i}.md`, ["a"]))),
    false,
  );
  assert.equal(go([]), false);
  for (const l of [
    'window.open("x")',
    "background: url(x)",
    'import x from "left-pad";',
    "<a href=https://x.example>",
    "el.innerHTML = x",
    "const k = 1; // gitleaks:allow",
  ])
    assert.equal(go([t, file(CARD, [l])]), false, l);
});

test("the lane is on from its switching on to its end, for nothing but a time", () => {
  const at = Date.parse("2026-12-23T10:00:00Z");
  assert.equal(activeSince("2026-12-23T09:00:00Z", at), Date.parse("2026-12-23T09:00:00Z"));
  for (const v of [undefined, "", "true", "2026-12-23", "2026-12-23T11:00:00Z"])
    assert.ok(Number.isNaN(activeSince(v, at)), v);
  assert.ok(Number.isNaN(activeSince("2026-12-23T09:00:00Z", LANE_END)));
});

const verdict = workflow.jobs.check.steps[0].run;
function check(env) {
  return spawnSync("bash", ["-e", "-c", verdict], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GITHUB_STEP_SUMMARY: "/dev/null",
      FORK: "false",
      ENGINE: "true",
      STUDIO: "true",
      ...env,
    },
  });
}

test("the required status is green on a finished fast job alone, and says what it covers", () => {
  const fast = { FAST: "true", SMOKE_RESULT: "skipped" };
  const ok = check({
    ...fast,
    FAST_RESULT: "success",
    RESULTS: "success skipped success skipped skipped",
  });
  assert.equal(ok.status, 0, ok.stdout);
  assert.match(ok.stdout, /covers the fast lane's checks alone/);
  for (const r of ["failure", "cancelled", "skipped", ""])
    assert.notEqual(
      check({ ...fast, FAST_RESULT: r, RESULTS: `success skipped ${r} skipped skipped` }).status,
      0,
      r,
    );
  // The ordinary run is as it was: Studio's smoke is still required, and nothing is said of the lane.
  const broad = { FAST: "false", FAST_RESULT: "skipped" };
  const whole = check({
    ...broad,
    SMOKE_RESULT: "success",
    RESULTS: "success success skipped success skipped",
  });
  assert.equal(whole.status, 0);
  assert.doesNotMatch(whole.stdout, /fast lane/);
  assert.notEqual(
    check({ ...broad, SMOKE_RESULT: "skipped", RESULTS: "success success skipped skipped skipped" })
      .status,
    0,
  );
});
