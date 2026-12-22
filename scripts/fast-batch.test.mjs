// T4627: scripts/fast-lane.mjs from a pull request to a green batch, on a real Git remote and a stand-in for gh that
// keeps GitHub's side (runs, jobs, pull requests) in one file. merge-green.sh is a stand-in too: its own tests are beside it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { LANE_END } from "./fast-scope.mjs";

const LANE = new URL("fast-lane.mjs", import.meta.url).pathname;
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// jq itself reads the answers, as gh does.
const FAKE_GH = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { readFileSync, writeFileSync } = require("node:fs");
const file = process.env.WORLD, w = JSON.parse(readFileSync(file, "utf8")), a = process.argv.slice(2);
const at = (f) => a[a.indexOf(f) + 1];
const out = (v) => process.stdout.write(typeof v === "string" ? v + "\\n" : JSON.stringify(v) + "\\n");
if (w.down) { console.error("HTTP 502"); process.exit(1); }
if (a[0] === "workflow") {
  const members = a.find((x) => x.startsWith("members=")).slice(8), walk = a.includes("walk=true");
  if (!w.lost) {
    const sha = execFileSync("git", ["-C", w.origin, "rev-parse", w.lag ? "main~1" : "main"], { encoding: "utf8" }).trim();
    w.batches.unshift({ id: 900 + w.batches.length, sha, status: "in_progress", conclusion: null, attempt: 1, minutes: 0,
      title: "Fast batch: " + (members || "base check") + (walk ? " walk" : "") });
    writeFileSync(file, JSON.stringify(w));
  }
} else if (a[0] === "pr") out(w.prs[a[2]]);
else {
  const path = a.find((x) => x.startsWith("repos/")).slice("repos/smithable/smithable/".length);
  const when = (m) => new Date(Date.now() - m * 60000).toISOString();
  const run = (r) => [r.id, r.sha, r.status, r.conclusion, r.title, r.event ?? "workflow_dispatch", r.attempt ?? 1, when(r.minutes), when(Math.max(0, r.minutes - 7))];
  const shape = ([id, sha, status, conclusion, title, event, attempt, started, ended]) => ({ id, sha, status, conclusion, title, event, attempt, started, ended });
  let m;
  if (path.includes("variables/FAST_LANE")) out(w.since);
  else if (path.includes("fast-batch.yml/runs")) for (const r of w.batches) out(shape(run(r)));
  else if ((m = /runs\\/(\\d+)\\/jobs/.exec(path))) for (const j of Object.entries(w.runs.find((r) => r.id === Number(m[1])).jobs)) out(j);
  else if ((m = /head_sha=([0-9a-f]+)/.exec(path))) for (const r of w.runs.filter((x) => x.sha === m[1])) out(shape(run(r)));
  else if (path.includes("branch=main")) out(w.runs.filter((r) => r.event === "schedule").map((r) => shape(run(r))));
  else if (path.includes("created=")) for (const r of w.runs.filter((x) => x.title.startsWith("Fast lane: "))) out(JSON.stringify(r.sha));
  else if ((m = /pulls\\/(\\d+)\\/commits/.exec(path))) out(JSON.stringify("x\\n\\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>"));
  else { console.error("unexpected: " + a.join(" ")); process.exit(1); }
}
`;
const FAST = { scope: "success", fast: "success", "lint-build-units": "skipped", check: "success" };

function world() {
  const dir = mkdtempSync(join(tmpdir(), "fast-batch-"));
  made.push(dir);
  const sh = (cwd, ...a) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], {
      cwd,
      encoding: "utf8",
    }).trim();
  const origin = join(dir, "origin.git"),
    at = join(dir, "w"),
    file = join(dir, "world.json");
  sh(dir, "init", "-q", "--bare", "-b", "main", origin);
  sh(dir, "clone", "-q", origin, at);
  const git = (...a) => sh(at, ...a);
  git("checkout", "-q", "-B", "main");
  git("commit", "-q", "--allow-empty", "-m", "base");
  git("push", "-q", "origin", "main");
  mkdirSync(join(at, "scripts"));
  // Merges the pull request's branch, as GitHub would; MERGE_FAILS names one that is refused.
  writeFileSync(
    join(at, "scripts/merge-green.sh"),
    `#!/usr/bin/env bash
set -e
[ "$1" != "$MERGE_FAILS" ] || exit 1
says=$(node "$LANE" admit "$1" "$(git rev-parse "origin/pr$1")"); [ "$says" = fast ]
git fetch -q origin && git checkout -q -B main origin/main
git -c user.name=t -c user.email=t@example.invalid merge -q --no-ff -m "Merge #$1" "origin/pr$1" && git push -q origin main
`,
  );
  writeFileSync(join(dir, "gh"), FAKE_GH);
  writeFileSync(join(dir, "sleep"), "#!/bin/sh\n");
  for (const f of [join(at, "scripts/merge-green.sh"), join(dir, "gh"), join(dir, "sleep")])
    chmodSync(f, 0o755);
  const reads = join(dir, "reads/smithable__smithable");
  mkdirSync(reads, { recursive: true });
  writeFileSync(join(dir, "reads/reader-families"), "opus p\nastra q\n@default p\n");
  const w = {
    origin,
    since: new Date(Date.now() - 3_600_000).toISOString().replace(/\.\d+Z/, "Z"),
    prs: {},
    batches: [],
    runs: [],
  };
  const save = () => writeFileSync(file, JSON.stringify(w));
  const load = () => Object.assign(w, JSON.parse(readFileSync(file, "utf8")));
  const push = (n, text = "x") => {
    git(
      "checkout",
      "-q",
      "-B",
      `pr${n}`,
      existsSync(join(at, ".git/refs/remotes/origin", `pr${n}`)) ? `origin/pr${n}` : "origin/main",
    );
    writeFileSync(join(at, `f${n}.txt`), text);
    git("add", `f${n}.txt`);
    git("commit", "-q", "-m", `pr ${n}`);
    git("push", "-q", "origin", `pr${n}`);
    const head = git("rev-parse", "HEAD");
    w.prs[n] = {
      number: n,
      state: "OPEN",
      isDraft: false,
      baseRefName: "main",
      headRefName: `opus-3/x${n}`,
      headRefOid: head,
      body: "Fast lane: navigation",
      labels: [],
    };
    return head;
  };
  const pr = (n) => {
    const head = push(n);
    w.runs.push({
      id: 100 + n,
      sha: head,
      title: `Fast lane: ${n}`,
      status: "completed",
      conclusion: "success",
      event: "pull_request",
      minutes: 20,
      jobs: FAST,
    });
    writeFileSync(
      join(reads, head),
      `smithable/smithable #${n} ${head} astra 2026-12-24T00:00:00Z verdict=approve class=navigation read\n`,
    );
    return head;
  };
  const main = () => sh(origin, "rev-parse", "main");
  const green = (minutes = 10) =>
    w.batches.unshift({
      id: 800 + w.batches.length,
      sha: main(),
      status: "completed",
      conclusion: "success",
      minutes,
      title: "Fast batch: base check",
    });
  const lane = (args, env = {}) => {
    save();
    const r = spawnSync("node", [LANE, ...args.map(String)], {
      cwd: at,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        WORLD: file,
        LANE,
        SMITHABLE_READS: join(dir, "reads"),
        FAST_LANE_FILE: join(dir, "batch.json"),
        ...env,
      },
    });
    load();
    return { ok: r.status === 0, said: (r.stdout + r.stderr).trim() };
  };
  return {
    w,
    git,
    pr,
    push,
    main,
    green,
    lane,
    open: () => existsSync(join(dir, "batch.json")),
    file: join(dir, "batch.json"),
  };
}
const it = (name, fn) => test(name, { skip: Date.now() >= LANE_END, concurrency: true }, fn);

it("a batch of two merges, is checked on main as merged, and holds the lane until it is green", () => {
  const { w, pr, lane, main, open, green } = world();
  const heads = [pr(1), pr(2)];
  assert.match(lane(["state"]).said, /^needs-base/);
  assert.ok(lane(["base"]).ok);
  assert.match(lane(["batch", 1]).said, /pending/);
  Object.assign(w.batches[0], { status: "completed", conclusion: "success", minutes: 8 });
  assert.match(lane(["state"]).said, /^open/);
  const done = lane(["batch", 1, 2]);
  assert.ok(done.ok, done.said);
  assert.equal(w.batches[0].sha, main());
  assert.equal(w.batches[0].title, `Fast batch: #1@${heads[0]} #2@${heads[1]}`);
  assert.ok(!open());
  pr(3);
  assert.match(lane(["batch", 3]).said, /pending/, "one batch at a time");
  Object.assign(w.batches[0], { status: "completed", conclusion: "success", minutes: 7.5 });
  assert.match(lane(["state"]).said, /^open/);
  // An ordinary merge moves main on: its head has to be green itself before the next batch.
  w.batches[0].sha = "0".repeat(40);
  assert.match(lane(["state"]).said, /frozen|needs-base/);
  green(6);
  assert.match(lane(["state"]).said, /^open/);
});

it("a push after the read, a missing signature and a full-ci label keep a pull request out, and nothing merges", () => {
  const { w, pr, push, lane, main, green, open } = world();
  pr(1);
  green();
  const before = main();
  push(1, "pushed later");
  assert.match(lane(["batch", 1]).said, /ENOENT|none, not a finished fast one|no such file/);
  pr(2);
  w.prs[2].labels = [{ name: "full-ci" }];
  assert.match(lane(["batch", 2]).said, /labelled for the full check/);
  assert.match(lane(["batch", 1, 2, 3, 4]).said, /one to 3/);
  assert.equal(main(), before);
  assert.ok(!open());
});

it("a member that does not merge is left out, and what merged is still checked", () => {
  const { w, pr, lane, green } = world();
  const head = pr(1);
  pr(2);
  green();
  const got = lane(["batch", 1, 2], { MERGE_FAILS: "2" });
  assert.ok(got.ok, got.said);
  assert.match(got.said, /#2 did not merge/);
  assert.equal(w.batches[0].title, `Fast batch: #1@${head}`);
});

it("a lost dispatch, or one on an older main, leaves the lane shut", () => {
  for (const how of ["lost", "lag"]) {
    const { w, pr, lane, green, open } = world();
    pr(1);
    green();
    w[how] = true;
    const got = lane(["batch", 1]);
    assert.ok(!got.ok);
    assert.match(got.said, /no broad check holds them all/);
    assert.ok(open(), how);
    assert.doesNotMatch(lane(["state"]).said, /^open/);
  }
});

it("a fast merge outside any batch freezes the lane until main passes with it in", () => {
  const { pr, git, lane, green } = world();
  pr(1);
  git("checkout", "-q", "-B", "main", "origin/main");
  git("merge", "-q", "--no-ff", "-m", "by hand", "origin/pr1");
  git("push", "-q", "origin", "main");
  assert.match(lane(["state"]).said, /in no batch/);
  green(3);
  assert.match(lane(["state"]).said, /^open/);
});

it("a cancelled batch is healed by a base check, and GitHub not answering shuts the lane", () => {
  const { w, pr, lane, green } = world();
  pr(1);
  green(30);
  assert.ok(lane(["batch", 1]).ok);
  Object.assign(w.batches[0], { status: "completed", conclusion: "cancelled", minutes: 9 });
  assert.match(lane(["state"]).said, /^frozen: a broad check ended cancelled/);
  assert.ok(lane(["base"]).ok);
  Object.assign(w.batches[0], { status: "completed", conclusion: "success", minutes: 1 });
  assert.match(lane(["state"]).said, /^open/);
  w.down = true;
  assert.ok(!lane(["state"]).ok);
});

it("two batches opened at the same moment: the second finds the first's file and merges nothing", () => {
  const { pr, lane, green, main, file } = world();
  pr(1);
  green();
  const before = main();
  writeFileSync(file, JSON.stringify({ opened: new Date().toISOString(), members: [] }));
  assert.match(lane(["batch", 1]).said, /pending/);
  assert.equal(main(), before);
});
