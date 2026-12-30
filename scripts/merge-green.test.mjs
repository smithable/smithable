import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test as nodeTest } from "node:test";
import { fileURLToPath } from "node:url";
import { mergedNumbers } from "./kit-size-merge.mjs";

// A case waits for the programs it starts, so the file runs its cases in four processes at once (T6015): this one starts
// them, each takes every fourth case, and what they print is shown. A local verify run already
// limits test-file concurrency, so run this file's cases in its own process there, as for named cases.
// Which part a process is stands in its arguments, never in its environment: `node --test` hands a file no arguments, so
// a lint run cannot take itself for a part and pass with a quarter of the cases.
const PARTS = 4;
const part = process.argv[2];
assert.ok(part === undefined || /^[0-3]$/.test(part), `no such part: ${part}`);
const byName = process.execArgv.some((arg) => /^--test-(name|skip)-pattern|^--test-only/.test(arg));
const whole = part === undefined && !byName && process.env.VERIFY_SCRIPT_TESTS !== "1";
let cases = 0;
const test = (...args) => {
  const mine = part === undefined || cases % PARTS === Number(part);
  cases++;
  if (!whole && mine) nodeTest(...args);
};
if (whole)
  nodeTest("merge-green's cases, in four processes", { concurrency: PARTS }, async (t) => {
    // Told of the runner above it, a part would report to that one; with colours its count could not be read.
    const { NODE_TEST_CONTEXT: _, FORCE_COLOR: __, ...env } = process.env;
    const file = fileURLToPath(import.meta.url);
    const ran = await Promise.all(
      Array.from(
        { length: PARTS },
        (_, n) =>
          new Promise((done) => {
            const child = spawn(process.execPath, ["--test-reporter=spec", file, String(n)], {
              env,
            });
            let out = "";
            for (const stream of [child.stdout, child.stderr])
              stream.setEncoding("utf8").on("data", (text) => (out += text));
            child.on("close", (code) => done({ n, code, out }));
          }),
      ),
    );
    for (const { out } of ran) t.diagnostic(`\n${out}`);
    for (const { n, code } of ran)
      assert.equal(code, 0, `part ${n + 1} of ${PARTS} failed: its cases are above`);
    // Every case ran, once: a part that found none, or fewer than its share, is no pass.
    const passed = ran.map(({ out }) => Number(/^ℹ pass (\d+)$/m.exec(out)?.[1] ?? 0));
    assert.equal(
      passed.reduce((sum, n) => sum + n, 0),
      cases,
    );
  });

/** A new folder under the system's temporary one, removed when the test that made it ends, failed or not. */
const made = [];
function scratchDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

// A stand-in for gh, replaying cloud #587 (2026-11-24): the pull request is behind, the branch
// update gives it a new head, `gh pr checks` lists the old head's green checks once more and then
// none, and the new head's check runs show only from the second time they are asked for. The
// script used to stop waiting on that one listing and refuse on the next ("did not start within
// an hour").
const fakeGh = `#!/usr/bin/env bash
d="$FAKE_GH"; a="$*"
echo "$a" >> "$d/calls"
# What happens after the script began to wait for the checks ("waiting") or merged ("merging").
after() { [ -n "$1" ] && [ -e "$d/$1" ]; }
landed() { after merging || { [ -n "$MERGED_ELSEWHERE" ] && after waiting; }; }
head() { after "$EMPTY_AFTER" && return 1; after "$PUSH_AFTER" && echo pushed && return; [ -e "$d/updated" ] && echo new || echo old; }
# The state of main (T5511), whole answers for main-state.mjs: $MAIN holds { mark, runs, jobs, built, own, changed }.
# Main is sound and has changed nothing unless a test says so: then the second argument is the answer (none: a 404),
# and no node starts. Eleven starts a run for answers that never differ were most of this file's time (T6015).
main() {
  if [ -z "$MAIN" ]; then
    [ -n "$2" ] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
    echo "$2"; return
  fi
  node -e 'const m=JSON.parse(process.env.MAIN);const v=eval(process.argv[1]);if(v===undefined){console.error("gh: Not Found (HTTP 404)");process.exit(1)}console.log(JSON.stringify(v))' "$1"
}
case "$a" in
  "api repos/o/r/actions/variables/MAIN_BROKEN") main 'm.mark&&{value:m.mark}' ;;
  "api repos/o/r/actions/workflows/ci.yml/runs?branch=main&per_page="*) main '({workflow_runs:m.runs??[]})' '{"workflow_runs":[]}' ;;
  # Main's last commit, which the runs of a test are of, and a workflow that a push to main does not start (T6697).
  "api repos/o/r/commits?sha=main&per_page=100") echo '[{"sha":"${"e".repeat(40)}","parents":[]}]' ;;
  "api -H Accept: application/vnd.github.raw repos/o/r/contents/.github/workflows/ci.yml?ref=main") printf 'on:\\n  pull_request:\\njobs:\\n' ;;
  "api --paginate --slurp repos/o/r/actions/runs/8005/jobs?per_page=100") main '[{jobs:[]},{jobs:m.jobs}]' ;;
  "api repos/o/r/actions/runs?head_sha="*"&per_page=100") echo '{"workflow_runs":[]}' ;;
  "api --paginate --slurp repos/o/r/pulls/587/files?per_page=100") main '[(m.own??["docs/a.md"]).map((filename)=>({filename}))]' '[[{"filename":"docs/a.md"}]]' ;;
  "api repos/o/r/compare/main...new"|"api repos/o/r/compare/main...old"|"api repos/o/r/compare/main...${"a".repeat(40)}") echo '{"merge_base_commit":{"sha":"${"f".repeat(40)}"}}' ;;
  "api repos/o/r/compare/"*"...main") main '({files:(m.changed??[]).map((filename)=>({filename}))})' '{"files":[]}' ;;
  *"--json state,isDraft,mergeable"*) echo "OPEN false MERGEABLE" ;;
  *"--required --json name,link"*) printf 'check\\t100\\n' ;;
  "api repos/o/r/actions/runs/100 --jq .workflow_id") echo 7 ;;
  # The head's runs, "id workflow conclusion jobs" a line, read as the query asks.
  "api repos/o/r/actions/runs?head_sha=new"*)
    w=$(sed -n 's/.*workflow_id == \\([0-9]*\\).*/\\1/p' <<<"$a"); awk -v w="$w" '$2 == w && $3 == "cancelled" { print $1 }' <<<"$RUNS" ;;
  "api repos/o/r/actions/runs/"*"/jobs"*)
    i=\${a#*runs/}; awk -v i="\${i%%/*}" '$1 == i { print $4 }' <<<"$RUNS" ;;
  *"--json mergeStateStatus"*) [ -e "$d/updated" ] && echo BLOCKED || echo BEHIND ;;
  *"--json headRefOid"*) head ;;
  # Whole answers, for full-run.mjs: $FULL holds { labels, events, runs, jobs }; none labelled unless a test says so.
  "api repos/o/r/pulls/587")
    if [ -z "$FULL" ]; then
      echo '{"head":{"sha":"'"$(head)"'","ref":"c/x","repo":{"full_name":"o/r"}},"number":587,"base":{"ref":"main"},"labels":[]}'
    else node -e 'const f=JSON.parse(process.env.FULL);console.log(JSON.stringify({head:{sha:process.argv[1],ref:"c/x",repo:{full_name:"o/r"}},number:587,base:{ref:"main"},labels:(!f.late||process.argv[2]?f.labels??[]:[]).map((name)=>({name}))}))' "$(head)" "$(if [ -n "$LABEL_AT_LOOK" ]; then [ "$(cat "$d/walk-looks" 2>/dev/null || echo 0)" -ge "$LABEL_AT_LOOK" ]; else after waiting; fi && echo late)"; fi ;;
  "api --paginate --slurp repos/o/r/issues/587/events?per_page=100") node -e 'console.log(JSON.stringify([JSON.parse(process.env.FULL).events]))' ;;
  "api --paginate --slurp repos/o/r/actions/runs?head_sha=new&per_page=100")
    if [ -n "$HOLD_FULL" ]; then
      echo $$ > "$d/watching"
      for _ in $(seq 300); do /bin/sleep 0.1; done
    fi
    n=$(cat "$d/looks" 2>/dev/null || echo 0); echo $((n + 1)) > "$d/looks"
    N=$n node -e 'const {runs}=JSON.parse(process.env.FULL);console.log(JSON.stringify([{workflow_runs:runs[Math.min(process.env.N,runs.length-1)]}]))' ;;
  "api --paginate --slurp repos/o/r/actions/runs/"*"/jobs?per_page=100")
    if [ -n "$WALK_RUNS" ]; then
      i=\${a#*runs/}; N=$(cat "$d/walk-looks") I="\${i%%/*}" node -e 'const l=JSON.parse(process.env.WALK_RUNS);console.log(JSON.stringify([{jobs:l[Math.min(process.env.N-1,l.length-1)].find((r)=>r.id==process.env.I).jobs}]))'
    else node -e 'const {jobs}=JSON.parse(process.env.FULL);console.log(JSON.stringify([{total_count:jobs.length,jobs}]))'; fi ;;
  "api repos/o/r/pulls/587 --jq "*.changed_files*)
    n=$(printf '%s\\n' "\${CHANGED:-docs/a.md}" | grep -c ''); echo "\${LISTED_HEAD:-$(head)} \${TOTAL:-1} \${FILES:-$n}" ;;
  "api repos/o/r/pulls/587 --jq "*)
    landed || exit 1
    [ -z "$MERGED_HEAD_UNREADABLE" ] || exit 1
    if [ -n "$MERGED_HEAD" ]; then echo "$MERGED_HEAD"
    else (unset EMPTY_AFTER; head); fi ;;

  # The lock is held here: the refresher's touch has to start before it is released (T1841).
  "pr update-branch"*)
    if [ -n "$WAIT_TOUCH" ]; then
      for _ in $(seq 1000); do [ -e "$d/started" ] && break; /bin/sleep 0.01; done
      [ -e "$d/started" ] || { echo "the refresher's touch did not start" >&2; exit 1; }
    fi
    touch "$d/updated" ;;
  "api repos/o/r/commits/new/check-runs -q .total_count")
    n=$(cat "$d/asked" 2>/dev/null || echo 0); echo $((n + 1)) > "$d/asked"
    [ "$n" = 0 ] || [ -n "$STATUS_ONLY" ] && echo 0 || echo 1 ;;
  "api repos/o/r/commits/new/status -q .total_count")
    [ -n "$STATUS_ONLY" ] && [ "$(cat "$d/asked")" != 1 ] && echo 1 || echo 0 ;;
  "api repos/o/r/commits/new --jq .commit"*) echo "\${MADE-noreply@github.com true}" ;;
  "api repos/o/r/commits/new --jq"*) echo "$PARENTS" ;;
  # Whether main holds the pull request's own head: from the start with $ON_MAIN, else once it is merged.
  "api repos/o/r/compare/main...old --jq .status"|"api repos/o/r/compare/main...new --jq .status")
    [ -z "$COMPARE_FAILS" ] || { echo "gh: HTTP 502" >&2; exit 1; }
    { [ -n "$ON_MAIN" ] || after merging; } && echo behind || echo diverged ;;
  "api repos/o/r/compare/main..."*) echo "\${COMPARE:-behind}" ;;
  "api repos/o/r/commits/old/"*) echo 1 ;;
  *"--watch"*)
    if [ -n "$HOLD_WATCH" ]; then
      echo $$ > "$d/watching"
      for _ in $(seq 300); do /bin/sleep 0.1; done
    fi
    [ -z "$ON_WATCH" ] || bash -c "$ON_WATCH"
    [ -z "$FAIL_WATCH" ] || exit 1 ;;
  "pr checks"*)
    [ -e "$d/listed" ] && exit 1
    touch "$d/listed"; printf 'check\\tpass\\t1m\\thttps://example.invalid\\n' ;;
  "run list"*) echo 1 ;;
  *"--json baseRefName,labels"*".baseRefName, .labels[].name"*) printf '%s\\n' "\${BASE_REF:-main}"; printf '%s\\n' "$LABELS" | tr ',' '\\n' ;;
  "workflow run"*) touch "$d/dispatched" ;;
  # Which run each check is of: asked last before the merge.
  *"--json statusCheckRollup"*detailsUrl*) [ -z "$ROLLUP_FAIL" ] || exit 1; [ -z "$LATER" ] || echo "$LATER" >> "$d/reads/o__r/new"; [ -z "$REPLACED" ] || echo "$REPLACED" > "$d/reads/o__r/new"; printf '%b' "\${RUNS_CHECKS:-1\\tcheck\\tSUCCESS\\n1\\tsite\\tSUCCESS\\n}" ;;
  *"--json statusCheckRollup"*) touch "$d/waiting"; printf 'check\\tCOMPLETED\\tSUCCESS\\n' ;;
  "api repos/o/r/actions/variables/WIDE_LANE --jq .value") [ -n "$WIDE_LANE" ] && echo "$WIDE_LANE" || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; } ;;
  *"--json state "*|*"--json state") landed && [ -z "$UNSAID" ] && echo MERGED || echo OPEN ;;
  *"--json headRefName,baseRefName"*) echo "false c/x main" ;;
  *"--json baseRefName -q"*) [ -z "$BASE_FAILS" ] || exit 1; echo main ;;
  *"--json headRefName -q"*) echo "\${HEAD_REF:-c/x}" ;;
  # The sensitive list (T2529): none on main unless the test gives one.
  "api repos/o/r/contents?ref=main --silent") [ -z "$HIDDEN" ] || exit 1 ;;
  "api -H "*"/contents/scripts/sensitive-paths.txt"*)
    [ -z "$HOLD_SENSITIVE" ] || { echo waiting > "$d/watching"; exec /bin/sleep 600; }
    [ -z "$LIST_FAILS" ] || { echo "$LIST_FAILS" >&2; exit 1; }
    [ ! -e "$d/waiting" ] || SENSITIVE=\${SENSITIVE_LATER:-$SENSITIVE}
    [ -n "$SENSITIVE" ] && printf '%s\\n' "$SENSITIVE" || { printf '{"status":"404"}'; echo "gh: Not Found (HTTP 404)" >&2; exit 1; } ;;
  "api --paginate repos/o/r/pulls/587/files -q .[] | .filename, "*)
    [ -z "$FILES_FAIL" ] || exit 1
    printf '%s\\n' "\${CHANGED:-docs/a.md}" $PREV ;;
  "api --paginate repos/o/r/pulls/587/files"*previous_filename*)
    printf '%s\\n' "\${CHANGED:-docs/a.md}" | sed 's/^/+/'; [ -z "$PREV" ] || echo "-$PREV" ;;
  "api --paginate repos/o/r/pulls/587/files"*) printf '%s\\n' "\${CHANGED:-docs/a.md}" ;;
  "api --paginate repos/o/r/pulls/587/commits"*) echo "$(head)"' base "x\\n\\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"' ;;
  "pr list"*) ;;
  # Whether the repository has browser walks (T4790): none unless the test is in a clone of it.
  "api repos/o/r/contents/scripts/walk-record.mjs") [ -n "$WALKS_FAIL" ] && echo "gh: HTTP 502" >&2 || echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
  # The branch's runs, one list a look: $WALK_RUNS holds [{ id, head_sha, path, status, jobs }] lists, a run
  # without a commit being on the head.
  "api --paginate --slurp repos/o/r/actions/runs?branch=c%2Fx&per_page=100")
    n=$(cat "$d/walk-looks" 2>/dev/null || echo 0); echo $((n + 1)) > "$d/walk-looks"
    N=$n node -e 'const l=JSON.parse(process.env.WALK_RUNS);console.log(JSON.stringify([{workflow_runs:l[Math.min(process.env.N,l.length-1)].map((r)=>({head_repository:{full_name:"o/r"},status:"completed",conclusion:r.status?null:"success",path:".github/workflows/one.yml",head_sha:"new",...r}))}]))' ;;
  *"--json autoMergeRequest"*) [ -n "$ARMED" ] && [ ! -e "$d/disarmed" ] && { [ "$ARMED" != late ] || [ -e "$d/looks" ]; } && echo true || echo false ;;
  "pr merge 587 --repo o/r --disable-auto") [ "$ARMED" != stuck ] || exit 1; [ "$ARMED" = stays ] || touch "$d/disarmed" ;;
  # The one merge the script asks for; GitHub refuses it while it blocks the pull request.
  "pr merge 587 --repo o/r --merge --match-head-commit new") [ ! -e "$d/lock" ] || touch "$d/locked"; [ -z "$BLOCKED" ] || exit 1; touch "$d/merging" ;;
  *) echo "fake gh: unexpected: $a" >&2; exit 1 ;;
esac
`;

// Only to end a run that hangs: a loaded machine must never reach it (T3050; 20 and 60 s were
// reached). The waits inside a run are on what they wait for, never on a count of turns.
const HANG = 300_000;
/** A stand-in for the script that says which reads still count (T4975): all, or none once $STALE_AFTER has happened. */
const readBase = (dir) => {
  const path = join(dir, "read-base");
  writeFileSync(
    path,
    `#!/usr/bin/env bash
echo "$*" >> "$FAKE_GH/standing"
if [ -n "$STALE_AFTER" ] && [ -e "$FAKE_GH/$STALE_AFTER" ]; then echo "the read reader1@x saw another change" >&2; exit 1; fi
[ -z "$EMPTY" ] || exit 0
[ -z "$LATE" ] || [ ! -e "$FAKE_GH/waiting" ] || echo "$LATE" >> "$SMITHABLE_READS/\${1//\\//__}/$3"
grep -v "\${LEFT_OUT:-^$}" "$SMITHABLE_READS/\${1//\\//__}/$3"
`,
  );
  chmodSync(path, 0o755);
  return path;
};
const fakeEnv = (dir) => {
  mkdirSync(join(dir, "reads"), { recursive: true });
  const families = join(dir, "reads", "reader-families");
  if (!existsSync(families))
    writeFileSync(families, "reader1 q\none q\ntwo q\nfable p\n@approver fable\n@default p\n");
  return {
    ...process.env,
    PATH: `${dir}:${process.env.PATH}`,
    FAKE_GH: dir,
    MERGE_LOCK: join(dir, "lock"),
    SMITHABLE_READS: join(dir, "reads"),
    SESSION: "test",
    // Never the machine's own recorder.
    RECORD_MERGE: join(dir, "none"),
    MERGE_TURN: join(dir, "none"),
    READ_BASE: readBase(dir),
  };
};
// The reader's record for o/r's head "old" (what read-record.sh leaves), as a merge needs one (T2231).
const withRead = (dir, head = "old") => {
  mkdirSync(join(dir, "reads", "o__r"), { recursive: true });
  writeFileSync(
    join(dir, "reads", "o__r", head),
    `o/r #587 ${head} reader1 2026-12-04T00:00:00Z verdict=none no findings\n`,
  );
  // The map of readers to model families lives beside the records (T2529).
  writeFileSync(
    join(dir, "reads", "reader-families"),
    "reader1 q\nfable p\n@approver fable\n@default p\n",
  );
};

function mergeGreen(env = {}) {
  const dir = scratchDir("merge-green-");
  writeFileSync(join(dir, "gh"), fakeGh);
  // The script's sleeps (and the lock's refresher) take no time here.
  writeFileSync(
    join(dir, "sleep"),
    '#!/usr/bin/env bash\necho "sleep $*" >> "$FAKE_GH/calls"\nexec /bin/sleep 0.01\n',
  );
  // $TRIES: how often a round tries to merge, in place of the script's 8. Each try starts many programs,
  // and eight rounds of them all took longer than HANG on a loaded machine (T5034).
  if (env.TRIES)
    writeFileSync(
      join(dir, "seq"),
      '#!/usr/bin/env bash\n[ "$*" != 8 ] || set -- "$TRIES"\nexec /usr/bin/seq "$@"\n',
    );
  for (const f of ["gh", "sleep", ...(env.TRIES ? ["seq"] : [])]) chmodSync(join(dir, f), 0o755);
  if (!env.NO_READ) for (const h of ["old", "new"]) withRead(dir, h);
  delete env.NO_READ;
  if (env.REVERT_LINE)
    writeFileSync(join(dir, "reads", "o__r", "new"), `${env.REVERT_LINE}\n`, { flag: "a" });
  if (env.NOT_RUN) return { dir };
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(dir), ...env },
  });
  return { run, dir };
}

test("a released temporary directory is never removed twice", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  const temp = join(dir, "temporary");
  mkdirSync(temp);
  writeFileSync(
    join(dir, "rm"),
    `#!/usr/bin/env bash
/bin/rm "$@" || exit
for path in "$@"; do
  case "$path" in "$TMPDIR"/smithable-merge-sensitive.*)
    mkdir -p "$path"; printf replacement > "$path/replacement"
    printf "%s\\n" "$path" >> "$FAKE_GH/releases";;
  esac
done
`,
  );
  chmodSync(join(dir, "rm"), 0o755);
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...fakeEnv(dir), TMPDIR: temp },
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const releases = readFileSync(join(dir, "releases"), "utf8").trim().split("\n");
  assert.equal(new Set(releases).size, releases.length, "a released directory was removed again");
  for (const path of releases)
    assert.equal(readFileSync(join(path, "replacement"), "utf8"), "replacement");
  assert.ok(
    readFileSync(join(dir, "calls"), "utf8").split("sensitive-paths.txt").length > 2,
    "repeated sensitive reads",
  );
});

test("an unexpected error during the sensitive check leaves no temporary files", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  const temp = join(dir, "temporary");
  mkdirSync(temp);
  writeFileSync(
    join(dir, "cut"),
    '#!/usr/bin/env bash\n[ "$1" != -c2- ] || exit 7\nexec /usr/bin/cut "$@"\n',
  );
  chmodSync(join(dir, "cut"), 0o755);
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(dir), SENSITIVE: "LICENSE", TMPDIR: temp },
  });
  assert.notEqual(run.status, 0, run.stdout + run.stderr);
  assert.deepEqual(readdirSync(temp), []);
});

test("merge-green waits for the new head's checks after updating the branch (cloud #587)", () => {
  const { run, dir } = mergeGreen();
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /Merged #587\./);
  assert.doesNotMatch(run.stdout, /did not start/);
  assert.equal(readFileSync(join(dir, "asked"), "utf8").trim(), "2");
  assert.ok(!existsSync(join(dir, "lock")));
  assert.ok(!existsSync(join(dir, "disarmed")), "a merged run disarms nothing");
});

// T4975: main can take in commits the head already holds, and the merge then brings in another change than was read.
test("a read that saw another change than the merge would bring in now does not count", () => {
  const all = mergeGreen();
  assert.match(
    readFileSync(join(all.dir, "standing"), "utf8"),
    /^o\/r 587 old\n(o\/r 587 new\n){2,}$/,
  );
  for (const [name, env, said] of [
    ["from the start", { STALE_AFTER: "calls" }, /head old: the read reader1@x saw another change/],
    [
      "since the checks",
      { STALE_AFTER: "waiting" },
      /head new: the read reader1@x saw another change/,
    ],
    [
      "its path put on the sensitive list meanwhile",
      { SENSITIVE_LATER: "docs/**" },
      /head new: .*sensitive/,
    ],
    [
      "its record replaced meanwhile",
      { SENSITIVE: "x/**", REPLACED: "o/r #587 new other 2026-12-05T00:00:00Z verdict=none" },
      /head new: its record of reads changed/,
    ],
    [
      "no such script",
      { READ_BASE: "/nonexistent/read-base" },
      /head old: .*(nonexistent|No such file)/,
    ],
    [
      "an empty answer",
      { EMPTY: "1" },
      /head old: which reads of it still count was answered with nothing/,
    ],
    [
      "a finding while it is asked",
      { LATE: "o/r #587 new late 2026-12-04T03:00:00Z verdict=high found late" },
      /head new: .*found late/s,
    ],
    [
      "a finding while the lane is asked, the last thing before the merge",
      { LATER: "o/r #587 new late 2026-12-24T00:00:00Z verdict=reject found later" },
      /head new: .*found later/s,
    ],
  ]) {
    const { run, dir } = mergeGreen(env);
    assert.equal(run.status, 1, name);
    assert.match(run.stdout, said, name);
    assert.ok(!existsSync(join(dir, "merging")), name);
  }
});

test("a sensitive-list check that says ok and then fails is no pass", () => {
  const f = mergeGreen({ NOT_RUN: "1" });
  writeFileSync(
    join(f.dir, "node"),
    `#!/bin/sh\ncase "$1" in */sensitive-read.mjs) echo ok; exit 1 ;; esac\nexec "${process.execPath}" "$@"\n`,
  );
  chmodSync(join(f.dir, "node"), 0o755);
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(f.dir), SENSITIVE: "docs/**" },
  });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /head old: ok/);
});

test("a sensitive list is missing only when GitHub says so, for a branch that is known", () => {
  for (const [env, said] of [
    [
      { LIST_FAILS: "gh: Server Error, request 7404:Not Found (HTTP 502)" },
      /the sensitive list could not be read: gh: Server Error/,
    ],
    [{ BASE_FAILS: "1" }, /the branch it goes into could not be read/],
    [{ HIDDEN: "1" }, /the sensitive list could not be read: gh: Not Found/],
  ]) {
    const { run, dir } = mergeGreen(env);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, said);
    assert.ok(!existsSync(join(dir, "merging")));
  }
});

test("a read left out approves no sensitive path and gives no word on the revert", () => {
  const sensitive = (env) => {
    const f = mergeGreen({ NOT_RUN: "1" });
    writeFileSync(
      join(f.dir, "reads", "reader-families"),
      "reader1 q\nfable p\nsonnet p\n@approver fable\n@default p\n",
    );
    for (const h of ["old", "new"])
      writeFileSync(
        join(f.dir, "reads", "o__r", h),
        `o/r #587 ${h} fable 2026-12-07T00:00:00Z verdict=approve\no/r #587 ${h} reader1 2026-12-07T00:00:00Z verdict=low x\n`,
      );
    return spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
      encoding: "utf8",
      timeout: HANG,
      env: { ...fakeEnv(f.dir), SENSITIVE: "docs/**", ...env },
    });
  };
  assert.equal(sensitive({}).status, 0);
  const left = sensitive({ LEFT_OUT: " fable " });
  assert.equal(left.status, 1);
  assert.match(left.stdout, /docs\/a\.md is on the sensitive list/);
  const short = {
    RUNS_CHECKS: "1\\tcheck\\tSUCCESS\\n",
    WIDE_LANE: "true",
    REVERT_LINE: WHOLE_LINE,
  };
  assert.equal(mergeGreen({ ...short }).run.status, 0);
  const word = mergeGreen({ ...short, LEFT_OUT: "revert=whole" }).run;
  assert.equal(word.status, 1);
  assert.match(word.stdout, /only the short checks have run/);
});

// merge-green in the background, in a process group of its own; `then` runs once it watches the checks
// (or has ended). spawnSync's timeout ends only the wrapper, so the wrapper ends the group itself after
// `hang`, and has a minute left to say so on a loaded machine: a run that hangs is killed (status 137)
// and leaves nothing behind (T3197). It is named by its job, %1, which bash knows has ended: never by a
// number another process may have by then.
function inBackground(dir, then, env, hang = HANG) {
  const sh = `set -m
bash scripts/merge-green.sh 587 --repo o/r > "$FAKE_GH/out" 2>&1 & pid=$!
echo "group $pid"
ended() { [ -z "$(jobs -r)" ]; }
turn() { /bin/sleep 0.05; [ $SECONDS -lt ${hang / 1000} ] || kill -KILL %1 2>/dev/null; }
until [ -s "$FAKE_GH/watching" ] || ended; do turn; done
${then}
until ended; do turn; done
wait $pid; echo $?`;
  const run = spawnSync("bash", ["-c", sh], {
    encoding: "utf8",
    timeout: hang + 60_000,
    env: { ...fakeEnv(dir), ...env },
  });
  return {
    run,
    status: run.stdout.trim().split("\n").at(-1),
    group: Number(/^group (\d+)$/m.exec(run.stdout)?.[1]),
    out: readFileSync(join(dir, "out"), "utf8"),
  };
}

test("success, refusal and a signal leave no temporary files", () => {
  for (const [label, env] of [
    ["success", {}],
    ["refusal", { LIST_FAILS: "unavailable" }],
  ]) {
    const temp = scratchDir("smithable-merge-test-temp-");
    const { run } = mergeGreen({ ...env, TMPDIR: temp });
    assert.equal(run.status, label === "success" ? 0 : 1, run.stdout + run.stderr);
    assert.deepEqual(readdirSync(temp), [], label);
  }
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  const temp = join(dir, "temporary");
  mkdirSync(temp);
  const stopped = inBackground(dir, "kill -TERM -- -$pid", { HOLD_SENSITIVE: "1", TMPDIR: temp });
  assert.equal(stopped.status, "130", stopped.out + stopped.run.stderr);
  assert.deepEqual(readdirSync(temp), []);
});

test("a merge-green that hangs before it watches is ended with its whole group (T3197)", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  writeFileSync(join(dir, "gh"), "#!/usr/bin/env bash\n/bin/sleep 600\n");
  const { run, status, group } = inBackground(dir, ":", {}, 4_000);
  assert.equal(status, "137", run.stdout + run.stderr);
  assert.ok(group > 1);
  // Its children are killed with it, and gone once init has taken them in.
  const left = () => spawnSync("bash", ["-c", `kill -0 -- -${group}`]).status === 0;
  for (let i = 0; i < 200 && left(); i++) spawnSync("/bin/sleep", ["0.05"]);
  assert.ok(!left());
});

function assertStopped(dir, { run, status, out }) {
  const observed = {
    status,
    merging: existsSync(join(dir, "merging")),
    lock: existsSync(join(dir, "lock")),
  };
  assert.deepEqual(
    observed,
    { status: "130", merging: false, lock: false },
    `${JSON.stringify(observed)}\n${out}${run.stderr}`,
  );
}

test("a bad TERM exit reports both cleanup outcomes even when cleanup succeeded", () => {
  const dir = scratchDir("term-");
  const result = { status: "2", out: "trap failed\n", run: { stderr: "unexpected EOF" } };
  assert.throws(
    () => assertStopped(dir, result),
    /"status":"2","merging":false,"lock":false.*\ntrap failed\nunexpected EOF/,
  );
});

// Stopped as a plain `kill PID` stops it, while it watches the checks, or as a task stop does (the
// whole process group): nothing is armed or merged and the lock is gone (cloud #625).
for (const [how, target] of [
  ["kill of the script alone", "$pid"],
  ["kill of its process group", "-- -$pid"],
]) {
  test(`a stopped merge-green leaves no merge behind: ${how}`, () => {
    const { dir } = mergeGreen({ NOT_RUN: "1" });
    assertStopped(dir, inBackground(dir, `kill -TERM ${target}`, { HOLD_WATCH: "1" }));
    assert.doesNotMatch(readFileSync(join(dir, "calls"), "utf8"), /--auto/);
  });
}

// The lock's refresher may have a touch on its way when the lock is released (T1710). Here its
// touch starts before the merge and runs only once the lock is gone; each side waits on the other.
test("a touch still on its way when the lock is released does not bring it back", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  const late = `#!/usr/bin/env bash
case "$*" in
  *"/lock")
    : > "$FAKE_GH/started"
    for _ in $(seq 1000); do [ -e "$FAKE_GH/lock" ] || break; /bin/sleep 0.01; done
    /usr/bin/touch "$@"
    : > "$FAKE_GH/done" ;;
  *) exec /usr/bin/touch "$@" ;;
esac
`;
  writeFileSync(join(dir, "touch"), late);
  // Nothing stops the touch: it outlives the refresher.
  writeFileSync(join(dir, "pkill"), "#!/usr/bin/env bash\nexit 0\n");
  for (const f of ["touch", "pkill"]) chmodSync(join(dir, f), 0o755);
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(dir), WAIT_TOUCH: "1" },
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  spawnSync("bash", [
    "-c",
    'for _ in $(seq 1000); do [ -e "$0" ] && break; /bin/sleep 0.01; done',
    join(dir, "done"),
  ]);
  assert.ok(existsSync(join(dir, "done")), run.stdout);
  assert.ok(!existsSync(join(dir, "lock")), run.stdout);
});

test("a failed check merges nothing", () => {
  const { run, dir } = mergeGreen({ FAIL_WATCH: "1" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /a check failed/);
  assert.ok(!existsSync(join(dir, "merging")));
});

// T4837: a head on which only the wide lane's short checks ran.
const WHOLE_LINE = "o/r #587 new reader1 2026-12-04T00:01:00Z revert=whole";
test("in the wide lane a reader of that head has to say that a revert takes it all back (T4845)", () => {
  const RUNS_CHECKS = "1\\tcheck\\tSUCCESS\\n1\\tafter-merge\\tSUCCESS\\n1\\tsite\\tSKIPPED\\n";
  const merges = (REVERT_LINE, more = {}) => {
    const { run, dir } = mergeGreen({ RUNS_CHECKS, WIDE_LANE: "true", REVERT_LINE, ...more });
    const merged = existsSync(join(dir, "merging"));
    assert.equal(run.status === 0, merged, run.stdout + run.stderr);
    if (!merged)
      assert.match(
        run.stdout,
        /^Not merging #587: only the short checks have run on it, and no reader/m,
      );
    return merged;
  };
  assert.equal(merges(WHOLE_LINE), true);
  for (const line of [
    "",
    WHOLE_LINE.replace(" new ", " old "), // carried from the head before
    WHOLE_LINE.replace("reader1", "reader2"), // somebody who recorded no verdict
    WHOLE_LINE.replace("reader1", "weighed"),
    WHOLE_LINE.replace("reader1", "merge-green"),
    WHOLE_LINE.replace("o/r", "o/other"),
    `${WHOLE_LINE} except the notes`,
    WHOLE_LINE.replace("revert=whole", "revert=partly"),
    `${WHOLE_LINE.replace("revert=whole", "verdict=none")} revert=whole`,
  ])
    assert.equal(merges(line), false, line);
  // With more than the short checks behind it nothing is asked.
  const site = RUNS_CHECKS.replace("SKIPPED", "SUCCESS");
  assert.equal(merges("", { RUNS_CHECKS: site }), true);
});

test("a head of the wide lane merges only while the lane is on", () => {
  const ran = (run, jobs) =>
    Object.entries(jobs)
      .map(([name, result]) => `${run}\\t${name}\\t${result}\\n`)
      .join("");
  const SHORT = ran(1, { check: "SUCCESS", "after-merge": "SUCCESS", site: "SKIPPED" });
  const WHOLE = { check: "SUCCESS", "after-merge": "SKIPPED", site: "SUCCESS" };
  const merges = (env) => {
    const { run, dir } = mergeGreen(env);
    const merged = existsSync(join(dir, "merging"));
    assert.equal(run.status === 0, merged, run.stdout + run.stderr);
    if (!merged) assert.match(run.stdout, /Not merging #587: /);
    return merged ? "merged" : run.stdout;
  };
  assert.equal(
    merges({ RUNS_CHECKS: SHORT, WIDE_LANE: "true", REVERT_LINE: WHOLE_LINE }),
    "merged",
  );
  const closed = /the wide lane is closed/;
  for (const WIDE_LANE of ["", "false"])
    assert.match(merges({ RUNS_CHECKS: SHORT, WIDE_LANE }), closed);
  // A whole run of the same head, and one from before the site was a job: the variable says nothing.
  assert.equal(merges({ RUNS_CHECKS: SHORT + ran(2, WHOLE) }), "merged");
  assert.equal(merges({ RUNS_CHECKS: ran(1, WHOLE) }), "merged");
  const OLD = { check: "SUCCESS", "lint-build-units": "SUCCESS" };
  assert.equal(merges({ RUNS_CHECKS: ran(1, OLD) }), "merged");
  // The site of another run, whose own check failed or was cancelled, does not make the short one whole.
  for (const check of ["FAILURE", "CANCELLED"])
    assert.match(merges({ RUNS_CHECKS: SHORT + ran(2, { ...WHOLE, check }) }), closed);
  // What GitHub does not list proves nothing: the lane's job, the site or the run missing.
  for (const jobs of [ran(1, { check: "SUCCESS" }), ran("-", WHOLE), ran(1, { site: "SUCCESS" })])
    assert.match(merges({ RUNS_CHECKS: jobs }), closed);
  assert.match(merges({ ROLLUP_FAIL: "1" }), /its checks could not be read/);
});

// T4643: a head with an older green check, then full-ci. Each look at the runs gives the next of `runs`.
const T = (minute) => `2026-12-22T09:${String(minute).padStart(2, "0")}:00Z`;
const ciRun = (id, minute, conclusion) => ({
  id,
  path: ".github/workflows/ci.yml",
  event: "pull_request",
  head_sha: "new",
  created_at: T(minute),
  pull_requests: [{ number: 587 }],
  status: conclusion ? "completed" : "in_progress",
  conclusion: conclusion ?? null,
});
const full = (runs, full = "success", more = {}) =>
  JSON.stringify({
    ...more,
    labels: ["full-ci"],
    events: [{ event: "labeled", label: { name: "full-ci" }, created_at: T(20) }],
    runs,
    jobs: [
      { name: "check", conclusion: "success" },
      {
        name: "full-plan",
        conclusion: "success",
        steps: [{ name: "Plan the full check: full-ci" }],
      },
      { name: "full-result", conclusion: full },
    ],
  });

test("full-ci on a head with an older green check: nothing is merged until the ordered run is green (T4643)", () => {
  const old = ciRun(1, 10, "success");
  const { run, dir } = mergeGreen({
    FULL: full([[old], [old, ciRun(2, 21)], [old, ciRun(2, 21)], [old, ciRun(2, 21, "success")]]),
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /Merged #587\./);
  const calls = readFileSync(join(dir, "calls"), "utf8");
  assert.doesNotMatch(calls, /--auto/);
  // Four looks until it was green, before the checks were waited for; one more just before the merge.
  const looks = (part) => part.split("--slurp repos/o/r/actions/runs?head_sha=new&per").length - 1;
  const waits = calls.indexOf("statusCheckRollup");
  assert.equal(looks(calls.slice(0, waits)), 4);
  assert.equal(looks(calls.slice(waits, calls.indexOf("--match-head-commit"))), 1);
});

test("full-ci added while the checks are waited for: the run it orders is waited for too (T4643)", () => {
  const old = ciRun(1, 10, "success");
  const runs = [[old], [old, ciRun(2, 21)], [old, ciRun(2, 21, "success")]];
  const { run, dir } = mergeGreen({ FULL: full(runs, "success", { late: true }) });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /no run has started since full-ci was added/);
  assert.equal(readFileSync(join(dir, "looks"), "utf8").trim(), "3");
  // And refused when that run fails.
  const red = mergeGreen({
    FULL: full([[old, ciRun(2, 21, "failure")]], "success", { late: true }),
  });
  assert.equal(red.run.status, 1, red.run.stdout + red.run.stderr);
  assert.ok(!existsSync(join(red.dir, "merging")));
});

// Every wait, look at a check or a run, and change of the branch the script makes.
const WAITS =
  /^sleep |update-branch|mergeStateStatus|check-runs|\/status |actions\/runs|run list|statusCheckRollup|pr checks/m;

test("an auto-merge found armed is taken off before anything is waited for, or the merge is refused (T4643)", () => {
  const old = ciRun(1, 10, "success");
  const pending = [old, ciRun(2, 21)];
  const { run, dir } = mergeGreen({
    ARMED: "1",
    FULL: full([pending, pending, [old, ciRun(2, 21, "success")]]),
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const calls = readFileSync(join(dir, "calls"), "utf8");
  const off = calls.indexOf("--disable-auto");
  assert.ok(off > 0 && off < calls.search(WAITS), calls);
  // One that cannot be taken off, with the ordered run still going: refused before the first wait.
  for (const ARMED of ["stuck", "stays"]) {
    const stuck = mergeGreen({ ARMED, FULL: full([pending]) });
    assert.equal(stuck.run.status, 1, stuck.run.stdout + stuck.run.stderr);
    assert.match(stuck.run.stdout, /could not be disarmed/);
    assert.doesNotMatch(readFileSync(join(stuck.dir, "calls"), "utf8"), WAITS);
  }
});

test("stopped while the ordered full run is going, it leaves no auto-merge armed (T4643)", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  const stopped = inBackground(dir, "kill -TERM -- -$pid", {
    ARMED: "1",
    HOLD_FULL: "1",
    FULL: full([[ciRun(1, 10, "success"), ciRun(2, 21)]]),
  });
  assertStopped(dir, stopped);
  assert.ok(existsSync(join(dir, "watching")), "it was stopped in the wait for the full run");
  const calls = readFileSync(join(dir, "calls"), "utf8");
  assert.ok(calls.indexOf("--disable-auto") < calls.search(WAITS), calls);
});

test("an auto-merge armed while the ordered full run is going is taken off at the next look (T4643)", () => {
  const old = ciRun(1, 10, "success");
  const { run, dir } = mergeGreen({
    ARMED: "late",
    FULL: full([
      [old, ciRun(2, 21)],
      [old, ciRun(2, 21)],
      [old, ciRun(2, 21, "success")],
    ]),
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const calls = readFileSync(join(dir, "calls"), "utf8");
  assert.ok(calls.indexOf("--disable-auto") < calls.indexOf("statusCheckRollup"), calls);
});

test("an ordered full run that fails, never starts or makes no full check is refused (T4643)", () => {
  const old = ciRun(1, 10, "success");
  for (const [state, why] of [
    [full([[old, ciRun(2, 21, "failure")]]), /full run 2 ended failure/],
    [full([[old]]), /no run has started since full-ci was added/],
    [full([[old, ciRun(2, 21, "success")]], "skipped"), /did not make the full check/],
    ["not json", /could not be read/],
  ]) {
    const { run, dir } = mergeGreen({ FULL: state });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout + run.stderr, why);
    assert.doesNotMatch(readFileSync(join(dir, "calls"), "utf8"), /--auto|--match-head-commit/);
  }
});

test("a head whose only checks are commit statuses has checks", () => {
  const { run } = mergeGreen({ STATUS_ONLY: "1" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /Merged #587\./);
});

test("no merge passes the checks by: a failed check never reaches --admin, a green one is merged by a plain merge (T2118)", () => {
  const failed = mergeGreen({ FAIL_WATCH: "1" });
  assert.equal(failed.run.status, 1, failed.run.stdout + failed.run.stderr);
  const failedCalls = readFileSync(join(failed.dir, "calls"), "utf8").split("\n");
  assert.equal(failedCalls.filter((l) => /--admin/.test(l)).length, 0);
  // A plain merge would land the pull request.
  assert.equal(
    failedCalls.filter((l) => l.startsWith("pr merge") && !/--disable-auto/.test(l)).length,
    0,
  );
  const green = mergeGreen();
  assert.equal(green.run.status, 0, green.run.stdout + green.run.stderr);
  const calls = readFileSync(join(green.dir, "calls"), "utf8");
  assert.doesNotMatch(calls, /--admin|--auto/);
  assert.match(calls, /--merge --match-head-commit new/);
});

// merge_generated alone, on a real repository: main changed a generated file, and the branch
// changed it too ("clash"), changed only its own file ("clean"), changed a file main changed too
// ("beyond"), or has a push the origin rejects ("rejected"). #1369 (2026-11-24): a finished rebase
// was taken for unfinished, and a rebase needed a force push.
function mergeMain(mode) {
  const dir = scratchDir("merge-main-");
  const fn = readFileSync("scripts/merge-green.sh", "utf8").match(
    /^merge_generated\(\) \{[\s\S]*?^\}$/m,
  )[0];
  writeFileSync(join(dir, "gh"), "#!/usr/bin/env bash\necho c/x\n");
  // The build regenerates the embedded file, only from main's side (3).
  writeFileSync(
    join(dir, "pnpm"),
    '#!/usr/bin/env bash\nf=packages/cli/src/starters.gen.ts\n[ "$1" = build ] && grep -qx 3 $f && echo built > $f\nexit 0\n',
  );
  for (const f of ["gh", "pnpm"]) chmodSync(join(dir, f), 0o755);
  const gen = mode !== "clean" && mode !== "beyond";
  const sh = `set -e
git init -q --bare -b main origin.git
git clone -q origin.git w 2>/dev/null; cd w
git config user.email t@example.invalid; git config user.name t
mkdir -p packages/cli/src
echo 1 > packages/cli/src/starters.gen.ts; echo a > notes.md
git add -A; git commit -q -m base; git push -q origin HEAD:main
git checkout -q -b c/x
${gen ? "echo 2 > packages/cli/src/starters.gen.ts" : ""}
echo branch > ${mode === "beyond" ? "notes.md" : "own.md"}
git add -A; git commit -q -m branch ${mode === "signed" ? '-m "Co-Authored-By: A Person 2 <p@example.invalid>\nCo-Authored-By: Claude Opus 5.5 <t@example.invalid>\nTask: T12"' : ""}
${mode === "signed" ? "git checkout -q main; echo m > m.md; git add -A; git commit -q -m m; git push -q origin main; git checkout -q c/x; git merge -q --no-edit main" : ""}
git push -q origin c/x
git checkout -q main
echo 3 > packages/cli/src/starters.gen.ts; echo main > notes.md
git add -A; git commit -q -m main; git push -q origin main
git checkout -q c/x
${mode === "rejected" ? "printf '#!/bin/sh\\nexit 1\\n' > ../origin.git/hooks/pre-receive; chmod +x ../origin.git/hooks/pre-receive" : ""}
before=$(git rev-parse HEAD)
set +e
pr=1; repo=()
${fn}
merge_generated; echo "status $?"
echo "parents $(git rev-list --parents -n1 HEAD | wc -w)"
echo "back $([ "$(git rev-parse HEAD)" = "$before" ] && echo yes || echo no)"
echo "pushed $([ "$(git rev-parse HEAD)" = "$(git rev-parse origin/c/x)" ] && echo yes || echo no)"
echo "file $(cat packages/cli/src/starters.gen.ts)"
echo "clean $([ -z "$(git status --porcelain)" ] && [ ! -e .git/MERGE_HEAD ] && echo yes || echo no)"
git log -1 --format=%B`;
  // $0 is the script the function comes from: it finds commit-model.sh beside it.
  return spawnSync("bash", ["-c", sh, join(process.cwd(), "scripts", "merge-green.sh")], {
    cwd: dir,
    encoding: "utf8",
    timeout: HANG,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
}

function expectLines(run, lines) {
  for (const line of lines) {
    assert.match(run.stdout, new RegExp(`^${line}$`, "m"), run.stdout + run.stderr);
  }
}

test("a clash in generated files alone is resolved by merging main in, pushed without force (#1369)", () => {
  const run = mergeMain("clash");
  assert.match(run.stdout, /main merged in and pushed/);
  expectLines(run, ["status 0", "parents 3", "back no", "pushed yes", "file built", "clean yes"]);
  assert.match(run.stdout, /Co-Authored-By: Claude/);
});

test("the merge is signed as the branch's last own commit, also when its head is a merge of main (T3449)", () => {
  const run = mergeMain("signed");
  expectLines(run, ["status 0", "pushed yes", "Task: T12"]);
  assert.match(run.stdout, /^Co-Authored-By: Claude Opus 5\.5 </m);
  assert.doesNotMatch(run.stdout, /A Person/, "the model, not the person named before it");
});

test("a branch that merges main cleanly still gets its merge commit and refreshed files", () => {
  expectLines(mergeMain("clean"), [
    "status 0",
    "parents 3",
    "pushed yes",
    "file built",
    "clean yes",
  ]);
});

test("a clash beyond the generated files leaves the branch as it was", () => {
  const run = mergeMain("beyond");
  assert.match(run.stdout, /a conflict beyond the generated files: notes\.md/);
  expectLines(run, ["status 1", "back yes", "pushed yes", "clean yes"]);
});

test("a rejected push puts the branch back where it was", () => {
  const run = mergeMain("rejected");
  assert.match(run.stdout, /the push of the merge failed/);
  expectLines(run, ["status 1", "back yes", "pushed yes", "file 2", "clean yes"]);
});

test("a split snapshot conflict refreshes the joined files and requires CI and a new read", () => {
  const dir = scratchDir("merge-split-snapshots-");
  const source = readFileSync("scripts/merge-green.sh", "utf8");
  const wrapper = source.match(/^ {2}if \[ "\$merge_state" = DIRTY \]; then[\s\S]*?^ {2}fi$/m)[0];
  const merge = source.match(/^merge_generated\(\) \{[\s\S]*?^\}$/m)[0];
  const snapshots = "packages/adapter-tanstack/src/__snapshots__/generated";
  writeFileSync(join(dir, "gh"), "#!/usr/bin/env bash\necho c/x\n");
  writeFileSync(
    join(dir, "pnpm"),
    `#!/usr/bin/env bash
set -e
if [ "$1" = build ]; then exit 0; fi
echo "$*" >> ../ran
[ "$*" = "exec vitest run packages/adapter-tanstack/src/generate.test.ts -u" ]
cat left.ts right.ts > ${snapshots}/src/kit/ActionButton.tsx.snap
cat right.ts left.ts > ${snapshots}/src/kit/ActivityLog.tsx.snap
cat right.ts > ${snapshots}/src/kit/New.tsx.snap
rm -- ${snapshots}/src/kit/Old.tsx.snap
`,
  );
  for (const name of ["gh", "pnpm"]) chmodSync(join(dir, name), 0o755);
  const sh = `set -e
git init -q --bare -b main origin.git
git clone -q origin.git w 2>/dev/null; cd w
git config user.email t@example.invalid; git config user.name t
snap=${snapshots}/src/kit
mkdir -p "$snap"
printf 'left before\\n' > left.ts
printf 'right before\\n' > right.ts
cat left.ts right.ts > "$snap/ActionButton.tsx.snap"
cat right.ts left.ts > "$snap/ActivityLog.tsx.snap"
cp left.ts "$snap/Old.tsx.snap"
git add -A; git commit -qm base; git push -q origin main
git checkout -qb c/x
printf 'left changed\\n' > left.ts
cat left.ts right.ts > "$snap/ActionButton.tsx.snap"
cat right.ts left.ts > "$snap/ActivityLog.tsx.snap"
git add -A; git commit -qm branch; git push -q origin c/x
git checkout -q main
printf 'right changed\\n' > right.ts
cat left.ts right.ts > "$snap/ActionButton.tsx.snap"
cat right.ts left.ts > "$snap/ActivityLog.tsx.snap"
git add -A; git commit -qm main; git push -q origin main
git checkout -q c/x
merge_state=DIRTY; want=; pr=1; repo=()
busy_holder() { return 1; }
take_lock() { :; }
landed_unsaid() { :; }
head_sha() { git rev-parse HEAD; }
drop_lock() { :; }
carry_read() { echo "old read carried"; }
refuse() { echo "$*"; exit 72; }
${merge}
set +e
(
  ${wrapper}
)
echo "status $?"
echo "clean $([ -z "$(git status --porcelain)" ] && echo yes || echo no)"
echo "pushed $([ "$(git rev-parse HEAD)" = "$(git rev-parse origin/c/x)" ] && echo yes || echo no)"
git diff --name-status HEAD^1 HEAD
cat "$snap/ActionButton.tsx.snap"
cat ../ran`;
  const run = spawnSync("bash", ["-c", sh, join(process.cwd(), "scripts", "merge-green.sh")], {
    cwd: dir,
    encoding: "utf8",
    timeout: HANG,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  expectLines(run, ["status 72", "clean yes", "pushed yes", "left changed", "right changed"]);
  assert.match(run.stdout, /Get an independent read and green checks on that head/);
  assert.doesNotMatch(run.stdout, /old read carried/);
  assert.match(run.stdout, /^A\t.*\/New\.tsx\.snap$/m);
  assert.match(run.stdout, /^D\t.*\/Old\.tsx\.snap$/m);
  assert.equal(run.stdout.match(/^exec vitest run .*generate\.test\.ts -u$/gm)?.length, 1);
});

// The kit's size numbers beside a snapshot (T5778): both sides made Form.tsx longer and gave it a new number, each
// changed another number too, and the branch has a new file. "beside" also clashes in the test's own code.
function mergeSizes(mode) {
  const dir = scratchDir("merge-sizes-");
  const fn = readFileSync("scripts/merge-green.sh", "utf8").match(
    /^merge_generated\(\) \{[\s\S]*?^\}$/m,
  )[0];
  writeFileSync(join(dir, "gh"), "#!/usr/bin/env bash\necho c/x\n");
  // The build embeds the kit, and a file of it that stands elsewhere, as Studio's Chat.tsx does.
  writeFileSync(
    join(dir, "embed.mjs"),
    `import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const at = "packages/adapter-tanstack/", kit = at + "templates/src/kit/";
const all = readdirSync(kit).map((f) => ["src/kit/" + f, readFileSync(kit + f, "utf8")]);
all.push(["src/kit/Chat.tsx", "1\\n2\\n3\\n4\\n"]);
writeFileSync(at + "src/templates.gen.ts", "export const TEMPLATES: Record<string, string> = " + JSON.stringify(Object.fromEntries(all)) + ";\\n");
`,
  );
  writeFileSync(
    join(dir, "pnpm"),
    '#!/usr/bin/env bash\necho "$@" >> ../ran\n[ "$1" != build ] || node ../embed.mjs\n',
  );
  for (const f of ["gh", "pnpm"]) chmodSync(join(dir, f), 0o755);
  const sizes = (numbers, end) =>
    `import x from "x";\n\nconst LINES: Record<string, number> = {\n${Object.entries(numbers)
      .map(([part, most]) => `  "${part}": ${most},\n`)
      .join("")}};\n\n// ${end}\n`;
  const base = {
    "Card.tsx": 5,
    "Chat.tsx": 4,
    "Form.tsx": 6,
    "Gone.tsx": 1,
    "Table.tsx": 9,
    "a.ts": 2,
  };
  const side = (name, numbers, end) => writeFileSync(join(dir, name), sizes(numbers, end));
  const both = mode === "beside";
  side("base.ts", base, "end");
  const { "Table.tsx": table, "a.ts": a, ...first } = base;
  const own = {
    ...first,
    "Card.tsx": 7,
    "Form.tsx": 8,
    "New.tsx": 3,
    "Table.tsx": table,
    "a.ts": a,
  };
  side("own.ts", own, both ? "own" : "end");
  const { "Gone.tsx": _, ...left } = base;
  side("main.ts", { ...left, "Form.tsx": 7, "Table.tsx": 11 }, both ? "main" : "end");
  const sh = `set -e
git init -q --bare -b main origin.git
git clone -q origin.git w 2>/dev/null; cd w
git config user.email t@example.invalid; git config user.name t
p=packages/adapter-tanstack; k=$p/templates/src/kit; mkdir -p $p/src/__snapshots__ $k
size=$p/src/kit-size.test.ts; snap=$p/src/__snapshots__/generate.test.ts.snap
cp ../base.ts $size; echo 1 > $snap
seq 6 > $k/Form.tsx; seq 5 > $k/Card.tsx; seq 9 > $k/Table.tsx; seq 1 > $k/Gone.tsx; seq 2 > $k/a.ts
node ../embed.mjs; git add -A; git commit -q -m base; git push -q origin HEAD:main
git checkout -q -b c/x
cp ../own.ts $size; echo 2 > $snap
(echo own1; echo own2; seq 6) > $k/Form.tsx; seq 7 > $k/Card.tsx; seq 3 > $k/New.tsx
node ../embed.mjs; git add -A; git commit -q -m branch; git push -q origin c/x
git checkout -q main
cp ../main.ts $size; echo 3 > $snap
(seq 6; echo main) > $k/Form.tsx; seq 11 > $k/Table.tsx; git rm -q $k/Gone.tsx
node ../embed.mjs; git add -A; git commit -q -m main; git push -q origin main
git checkout -q c/x
before=$(git rev-parse HEAD)
set +e
pr=1; repo=()
${fn}
merge_generated; echo "status $?"
echo "back $([ "$(git rev-parse HEAD)" = "$before" ] && echo yes || echo no)"
echo "pushed $([ "$(git rev-parse HEAD)" = "$(git rev-parse origin/c/x)" ] && echo yes || echo no)"
echo "clean $([ -z "$(git status --porcelain)" ] && [ ! -e .git/MERGE_HEAD ] && echo yes || echo no)"
echo "snapshot $(cat $snap)"; echo "form $(wc -l < $k/Form.tsx)"; cat $size; cat ../ran 2>/dev/null`;
  return spawnSync("bash", ["-c", sh, join(process.cwd(), "scripts", "merge-green.sh")], {
    cwd: dir,
    encoding: "utf8",
    timeout: HANG,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
}

test("a clash in the kit's size numbers is resolved from the merged files (T5778)", () => {
  const run = mergeSizes("numbers");
  expectLines(run, ["status 0", "back no", "pushed yes", "clean yes", "snapshot 3", "form 9"]);
  const block = /const LINES[^\n]*\n([\s\S]*?)\};/.exec(run.stdout)?.[1];
  assert.equal(
    block,
    ["Card.tsx: 7", "Chat.tsx: 4", "Form.tsx: 9", "New.tsx: 3", "Table.tsx: 11", "a.ts: 2"]
      .map((l) => `  "${l.replace(": ", '": ')},\n`)
      .join(""),
    run.stdout + run.stderr,
  );
  assert.match(
    run.stdout,
    /exec vitest run packages\/adapter-tanstack\/src\/kit-size\.test\.ts -u/,
  );
});

test("a clash beside the numbers leaves the branch as it was", () => {
  const run = mergeSizes("beside");
  assert.match(run.stdout, /the kit's size numbers: /);
  expectLines(run, ["status 1", "back yes", "pushed yes", "clean yes"]);
});

test("a number is one side's own, or the merged file's length where both changed it or it is outgrown", () => {
  const sides = (...all) => all.map((side) => new Map(Object.entries(side)));
  const lines = (of) => (part) => of[part];
  const said = (all, of) => Object.fromEntries(mergedNumbers(sides(...all), lines(of)));
  // Lowered by the branch alone; the room a number leaves is kept.
  assert.deepEqual(said([{ a: 9 }, { a: 7 }, { a: 9 }], { a: 6 }), { a: 7 });
  // Both made it 12, each with lines of its own.
  assert.deepEqual(said([{ a: 9 }, { a: 12 }, { a: 12 }], { a: 15 }), { a: 15 });
  // Neither changed the number, and the two together are longer.
  assert.deepEqual(said([{ a: 9 }, { a: 9 }, { a: 9 }], { a: 10 }), { a: 10 });
  assert.deepEqual(said([{ a: 9 }, { a: 9 }, {}], {}), {});
});

function mergeKitRows(...sides) {
  const dir = scratchDir("merge-kit-rows-");
  const file = join(dir, "kit-size.test.ts");
  const working = "the unresolved working copy\n";
  writeFileSync(file, working);
  const sources = Object.fromEntries(
    ["a.ts", "b.ts", "c.ts", "d.ts"].map((part) => [`src/kit/${part}`, "line\n"]),
  );
  writeFileSync(
    join(dir, "templates.gen.ts"),
    `export const TEMPLATES = ${JSON.stringify(sources)};\n`,
  );
  execFileSync("git", ["init", "-q"], { cwd: dir });
  const objects = sides.map((rows) =>
    execFileSync("git", ["hash-object", "-w", "--stdin"], {
      cwd: dir,
      encoding: "utf8",
      input: `const LINES: Record<string, number> = {\n${rows.join("\n")}\n};\n`,
    }).trim(),
  );
  const helper = fileURLToPath(new URL("./kit-size-merge.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [helper, file, ...objects], {
    cwd: dir,
    encoding: "utf8",
    timeout: HANG,
  });
  return { run, text: readFileSync(file, "utf8"), working };
}

test("the kit-size helper merges numbers and inline comments independently", () => {
  const base = [
    '  "a.ts": 10, // base a',
    '  "b.ts": 10, // base b',
    '  "c.ts": 10, // too old',
    '  "d.ts": 10,',
  ];
  const { run, text } = mergeKitRows(
    base,
    [
      '  "a.ts": 12, // base a',
      '  "b.ts": 10, /* from branch */',
      '  "c.ts": 10,',
      '  "d.ts": 10, // from both',
    ],
    [
      '  "a.ts": 10, // from main',
      '  "b.ts": 15, // base b',
      '  "c.ts": 11, // too old',
      '  "d.ts": 10, // from both',
    ],
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(
    text,
    'const LINES: Record<string, number> = {\n  "a.ts": 12, // from main\n  "b.ts": 15, /* from branch */\n  "c.ts": 11,\n  "d.ts": 10, // from both\n};\n',
  );
});

test("the kit-size helper leaves its file alone on conflicting comment edits", () => {
  const { run, text, working } = mergeKitRows(
    ['  "a.ts": 10, // base'],
    ['  "a.ts": 12, // from branch'],
    ['  "a.ts": 13, // from main'],
  );
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /conflicting comments on a\.ts/);
  assert.equal(text, working);
});

test("the kit-size helper leaves its file alone on malformed or duplicate rows", () => {
  const valid = ['  "a.ts": 10, // a comment'];
  for (const [invalid, diagnostic] of [
    [['  "a.ts": 12 // missing comma'], /a line that is no number/],
    [['  "a.ts": 12, /* comment */ invalid /* a second comment */'], /a line that is no number/],
    [[...valid, '  "a.ts": 12, // duplicate'], /more than one number for a\.ts/],
  ]) {
    const { run, text, working } = mergeKitRows(valid, invalid, valid);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, diagnostic);
    assert.equal(text, working);
  }
});

// Only a merge git makes by itself holds nobody's work. GitHub signs the merges of its conflict editor too, so the
// commit's maker and signature are not asked (T3443).
test("a merge of main is plain only when git alone gets the same files", () => {
  const dir = scratchDir("plain-merge-");
  const fn = readFileSync("scripts/merge-green.sh", "utf8").match(
    /^plain_merge\(\) \{[\s\S]*?^\}$/m,
  )[0];
  const sh = `set -e
git init -q --bare -b main origin.git
git clone -q origin.git w 2>/dev/null; cd w
git config user.email t@example.invalid; git config user.name t
save() { git add -A; git commit -q -m "$1"; }
echo a > both.md; save base; git push -q origin HEAD:main
git checkout -q -b clean; echo b > own.md; save own
git checkout -q -b clash; echo branch > both.md; save clash
git checkout -q -b other main; echo o > other.md; save other
git checkout -q main; echo main > both.md; echo m > main.md; save main; git push -q origin main
${fn}
say() { plain_merge "$(git rev-parse HEAD)" "$(git log -1 --format=%P | tr ' ' ,)" && echo "$1 plain" || echo "$1 work"; }
git checkout -q clean; git merge -q --no-edit main; git push -q origin clean; say untouched
git checkout -q -b edited; echo slipped > own.md; git add -A; git commit -q --amend --no-edit; git push -q origin edited; say edited
git checkout -q clash; git merge -q main >/dev/null || true; echo resolved > both.md; save resolved; git push -q origin clash; say resolved
git checkout -q -b foreign clean; git merge -q --no-edit other; git push -q origin foreign; say foreign
git checkout -q other; git push -q origin other; say single`;
  const run = spawnSync("bash", ["-c", sh], {
    cwd: dir,
    encoding: "utf8",
    timeout: HANG,
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  expectLines(run, [
    "untouched plain",
    "edited work",
    "resolved work",
    "foreign work",
    "single work",
  ]);
});

test("a merged pull request labelled release-fix starts main's full check once; an unlabelled one starts nothing (T2132)", () => {
  const labelled = mergeGreen({ LABELS: "release-fix,full-ci" });
  assert.equal(labelled.run.status, 0, labelled.run.stdout + labelled.run.stderr);
  assert.match(labelled.run.stdout, /Started main's full check/);
  const calls = readFileSync(join(labelled.dir, "calls"), "utf8")
    .split("\n")
    .filter((l) => l.startsWith("workflow run"));
  assert.deepEqual(calls, ["workflow run ci.yml --repo o/r --ref main"]);
  const plain = mergeGreen({ LABELS: "full-ci" });
  assert.equal(plain.run.status, 0, plain.run.stdout + plain.run.stderr);
  assert.ok(!existsSync(join(plain.dir, "dispatched")));
  const spaced = mergeGreen({ LABELS: "defer release-fix,full-ci" });
  assert.equal(spaced.run.status, 0, spaced.run.stdout + spaced.run.stderr);
  assert.ok(
    !existsSync(join(spaced.dir, "dispatched")),
    "a label that only contains the words is no release-fix",
  );
  const other = mergeGreen({ LABELS: "release-fix", BASE_REF: "other" });
  assert.equal(other.run.status, 0, other.run.stdout + other.run.stderr);
  assert.match(other.run.stdout, /not main: no full check started/);
  assert.ok(!existsSync(join(other.dir, "dispatched")));
});

test("an ordinary change is refused when only its advisor read it, even with no sensitive list", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1", NO_READ: "1" });
  mkdirSync(join(dir, "reads", "o__r"), { recursive: true });
  writeFileSync(join(dir, "reads", "reader-families"), "sonnet p\nopus p\nsol q\n@default p\n");
  for (const head of ["old", "new"])
    writeFileSync(
      join(dir, "reads", "o__r", head),
      `o/r #587 ${head} opus 2026-12-07T00:00:00Z verdict=approve\n`,
    );
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(dir), HEAD_REF: "sonnet-opus-4/x" },
  });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /every read of it is by a model/);
  assert.ok(!existsSync(join(dir, "merging")));
});

// T2231: no merge without a recorded read of the exact head, and no override; a head this script makes itself inherits the read.
test("a sensitive path needs a fable approve or two other families' approving reads (T2529)", () => {
  const sens = { SENSITIVE: "LICENSE\nscripts/*.sh", CHANGED: "a.md\nscripts/gate.sh" };
  // One read is enough elsewhere, not here: the path that matched is named.
  const one = mergeGreen(sens);
  assert.notEqual(one.run.status, 0);
  assert.match(one.run.stdout + one.run.stderr, /scripts\/gate\.sh is on the sensitive list/);
  assert.ok(!existsSync(join(one.dir, "merging")), "nothing is merged");
  // A fable approve on the head carries it.
  const f = mergeGreen({ ...sens, NO_READ: 1, NOT_RUN: 1 });
  mkdirSync(join(f.dir, "reads", "o__r"), { recursive: true });
  writeFileSync(
    join(f.dir, "reads", "reader-families"),
    "fable p\nsonnet p\n@approver fable\n@default p\n",
  );
  for (const h of ["old", "new"])
    writeFileSync(
      join(f.dir, "reads", "o__r", h),
      `o/r #587 ${h} fable 2026-12-07T00:00:00Z verdict=approve\n`,
      { flag: "a" },
    );
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(f.dir), ...sens },
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  // The branch reaches the check: on its own session's branch that approve does not count.
  writeFileSync(
    join(f.dir, "reads", "reader-families"),
    "fable p\nsonnet p\nrx q\n@approver rx fable\n@default p\n",
  );
  const own = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(f.dir), ...sens, HEAD_REF: "fable-1/x" },
  });
  assert.equal(own.status, 1, own.stdout + own.stderr);
  assert.match(own.stdout + own.stderr, /every read of it is by a model/);
  // A rename out of a listed path shows its old name too, and that counts.
  const moved = mergeGreen({ SENSITIVE: "LICENSE", CHANGED: "docs/x.md", PREV: "LICENSE" });
  assert.notEqual(moved.run.status, 0);
  assert.match(moved.run.stdout + moved.run.stderr, /LICENSE is on the sensitive list/);
  // A check that prints nothing (it did not run) is no pass.
  const mute = mergeGreen({ SENSITIVE: "LICENSE", CHANGED: "a.md", NO_READ: 1, NOT_RUN: 1 });
  mkdirSync(join(mute.dir, "reads", "o__r"), { recursive: true });
  writeFileSync(join(mute.dir, "node"), "#!/usr/bin/env bash\nexit 0\n");
  chmodSync(join(mute.dir, "node"), 0o755);
  writeFileSync(
    join(mute.dir, "reads", "reader-families"),
    "fable p\nsonnet p\n@approver fable\n@default p\n",
  );
  for (const h of ["old", "new"])
    writeFileSync(
      join(mute.dir, "reads", "o__r", h),
      `o/r #587 ${h} fable 2026-12-07T00:00:00Z verdict=approve\n`,
    );
  const silent = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(mute.dir), SENSITIVE: "LICENSE", CHANGED: "a.md" },
  });
  // A refusal, not a run cut off by the hang guard (which gives no status at all).
  assert.equal(silent.error, undefined);
  assert.equal(silent.status, 1, silent.stdout + silent.stderr);
  assert.match(silent.stdout + silent.stderr, /printed nothing/);
  // A change off the list is as before.
  assert.equal(mergeGreen({ SENSITIVE: "LICENSE", CHANGED: "a.md" }).run.status, 0);
  // GitHub lists at most 250 commits and 3000 files, for the head it has then: any difference refuses (T3443).
  for (const env of [{ TOTAL: "251" }, { FILES: "3001" }, { LISTED_HEAD: "pushed" }]) {
    const cut = mergeGreen({ SENSITIVE: "LICENSE", CHANGED: "a.md", ...env });
    assert.equal(cut.run.status, 1, JSON.stringify(env));
    assert.match(cut.run.stdout + cut.run.stderr, /could not all be listed for head/);
  }
});

test("a pull request with no recorded read of its head is refused, and nothing is merged (T2231)", () => {
  const { run, dir } = mergeGreen({ NO_READ: "1" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, /no second reviewer has read head old/);
  assert.match(run.stdout + run.stderr, /read-record\.sh/);
  assert.ok(!existsSync(join(dir, "merging")));
});

test("a deferred review cannot arm or fall through to an ordinary merge", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  for (const flags of [
    ["--repo", "o/r", "--deferred-review", "DR1"],
    ["--deferred-review", "DR1", "--repo", "o/r"],
  ]) {
    const run = spawnSync("bash", ["scripts/merge-green.sh", "587", ...flags], {
      encoding: "utf8",
      timeout: HANG,
      env: fakeEnv(dir),
    });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /deferred review requires an enforced base commit/);
    assert.equal(existsSync(join(dir, "calls")), false);
    assert.equal(existsSync(join(dir, "lock")), false);
  }
});

test("a head merge-green did not see read is refused: the update of the branch brings a new head that needs its own read (T2231)", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1", NO_READ: "1" });
  withRead(dir, "old");
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: fakeEnv(dir),
  });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, /no second reviewer has read head new/);
  assert.ok(!existsSync(join(dir, "merging")));
});

test("green and still blocked, it names the required check's cancelled runs and one to run again, and merges nothing (T3657)", () => {
  const blocked = (...runs) =>
    mergeGreen({ BLOCKED: "1", TRIES: "1", RUNS: ["100 7 success 3", ...runs].join("\n") });
  const said = ({ run }) => run.stdout + run.stderr;
  // Another workflow's cancelled run (8) comes first in the list and is never named.
  const mixed = blocked("90 8 cancelled 1", "101 7 cancelled 2", "102 7 cancelled 1");
  assert.equal(mixed.run.status, 1, said(mixed));
  assert.match(said(mixed), /required check "check": 101 102\n/);
  assert.match(said(mixed), /gh run rerun 101 --repo o\/r\)/);
  assert.doesNotMatch(said(mixed), /\b90\b/);
  assert.ok(!existsSync(join(mixed.dir, "merging")));
  assert.doesNotMatch(readFileSync(join(mixed.dir, "calls"), "utf8"), /--admin/);
  // One cancelled before it made a job is the one to run again.
  assert.match(
    said(blocked("101 7 cancelled 2", "102 7 cancelled 0")),
    /gh run rerun 102 --repo o\/r\)/,
  );
  // Only another workflow's was cancelled, or none: it goes round again, as before.
  for (const runs of [["90 8 cancelled 1"], []]) {
    const round = blocked(...runs);
    assert.match(said(round), /still not merged after eight rounds/);
    // One try a round: eight tries are eight rounds.
    const calls = readFileSync(join(round.dir, "calls"), "utf8");
    assert.equal(calls.match(/pr merge 587 .*--match-head-commit new/g)?.length, 8);
  }
  // Cancelled runs alone stop nothing.
  assert.equal(mergeGreen({ RUNS: "101 7 cancelled 0" }).run.status, 0);
});

test("the merge is asked for the read head only (T2231)", () => {
  const { run, dir } = mergeGreen();
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(
    readFileSync(join(dir, "calls"), "utf8"),
    /pr merge .*--merge --match-head-commit new/,
  );
});

// T4845: with --head the named commit is merged or nothing; the branch is never updated for it.
const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
function mergeNamed(env = {}, { args = ["--head", SHA], state = "BLOCKED", moved = "false" } = {}) {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  // The head is the named one until `moved` holds; the rest answers for it as for "new".
  const gh = fakeGh
    .replace(
      /^head\(\) .*$/m,
      () => `head() { if ${moved}; then echo ${OTHER}; else echo ${SHA}; fi; }`,
    )
    .replace('[ -e "$d/updated" ] && echo BLOCKED || echo BEHIND', () => `echo ${state}`)
    .replaceAll("commits/new", `commits/${SHA}`)
    .replace("--match-head-commit new", `--match-head-commit ${SHA}`);
  writeFileSync(join(dir, "gh"), gh);
  for (const head of [SHA, OTHER]) withRead(dir, head);
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r", ...args], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(dir), ...env },
  });
  const calls = existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "";
  const refused = run.stdout.split("\n").filter((line) => line.startsWith("Not merging #587: "));
  return { run, calls, refused };
}
const touched = /--match-head-commit|update-branch|--auto /;

test("--head: the named commit is merged once its checks pass (T4845)", () => {
  const { run, calls } = mergeNamed();
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^Merged #587\.$/m);
  assert.match(calls, new RegExp(`--merge --match-head-commit ${SHA}`));
  assert.doesNotMatch(calls, /update-branch|--auto /);
});

test("--head: another head at the start is refused, though it was read (T4845)", () => {
  const { run, calls, refused } = mergeNamed({}, { moved: "true" });
  assert.equal(run.status, 1);
  assert.deepEqual(refused, [
    `Not merging #587: its head is ${OTHER}, not the ${SHA} this merge was asked for.`,
  ]);
  assert.doesNotMatch(calls, touched);
  assert.doesNotMatch(calls, /--watch/);
});

test("--head: plain documents too are asked about before their scan and merge (T4845)", () => {
  const src = readFileSync("scripts/merge-green.sh", "utf8");
  const plain = src.indexOf('[ -z "$want" ] || asked_head "$(head_sha)"\nif plain_docs; then');
  assert.ok(plain > 0);
  // And the head that is scanned and merged, looked up by plain_docs itself.
  assert.ok(
    src.startsWith(
      '  asked_head "$head"\n',
      src.indexOf("\n", src.indexOf("if plain_docs; then")) + 1,
    ),
  );
});

test("--head: a push while the checks are waited for merges nothing (T4845)", () => {
  // Seen while they run, and seen first when the script comes back to merge.
  for (const [moved, env] of [
    ['[ -e "$d/waiting" ]', {}],
    ['[ -e "$d/watched" ]', { ON_WATCH: 'touch "$FAKE_GH/watched"' }],
  ]) {
    const { run, calls, refused } = mergeNamed(env, { moved });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.equal(refused.length, 1, run.stdout);
    assert.match(refused[0], new RegExp(`the head moved from ${SHA} to ${OTHER} while waiting`));
    assert.doesNotMatch(calls, touched);
  }
});

test("--head: a branch behind main or in conflict is refused, never brought up to date (T4845)", () => {
  for (const [state, why] of [
    ["BEHIND", /it is behind main/],
    ["DIRTY", /it has conflicts/],
  ]) {
    const { run, calls, refused } = mergeNamed({}, { state });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.equal(refused.length, 1);
    assert.match(refused[0], why);
    assert.doesNotMatch(calls, touched);
  }
});

test("--head: a half name is no name (T4845)", () => {
  for (const args of [
    ["--head"],
    ["--head", SHA.slice(0, 9)],
    ["--head", "main"],
    ["--head", SHA, "--head", OTHER],
  ]) {
    const { run, calls } = mergeNamed({}, { args });
    assert.deepEqual([run.status, calls], [2, ""], args.join(" "));
    assert.match(run.stderr, /--head <full sha>/);
  }
});

test("a push while the checks run is refused (T2231)", () => {
  const { run, dir } = mergeGreen({ PUSH_AFTER: "waiting", HOLD_WATCH: "1" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, /the head moved from new to pushed while waiting/);
  assert.ok(!existsSync(join(dir, "merging")));
});

test("the read is asked for after the plain-documents path, which needs none (T2231)", () => {
  const src = readFileSync("scripts/merge-green.sh", "utf8");
  const loop = src.indexOf("for attempt in");
  assert.ok(src.indexOf("if plain_docs; then") < loop);
  assert.ok(loop < src.indexOf("  need_read\n", loop));
  assert.ok(src.indexOf("  need_read\n", loop) < src.indexOf("--merge --match-head-commit", loop));
  // After the branch is updated, the new head is asked about again before anything is merged.
  assert.ok(src.indexOf("    need_read\n  fi") < src.indexOf("--merge --match-head-commit", loop));
});

// T2240: the read of the head before the branch update carries to the head GitHub made only for a merge of main.
const realGit = spawnSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
const withGit = (dir) => {
  // The heads are no real commits: git answers for plain_merge, whose own test runs on a real repository.
  writeFileSync(
    join(dir, "git"),
    `#!/usr/bin/env bash
case "$*" in
  "fetch -q origin refs/heads/main:"*" new"|"merge-base --is-ancestor abc123 "*) exit 0 ;;
  "merge-tree --write-tree old abc123") echo tree ;;
  "rev-parse new^{tree}") echo "\${TREE:-tree}" ;;
  *) exec ${realGit} "$@" ;;
esac
`,
  );
  chmodSync(join(dir, "git"), 0o755);
};
const onlyOld = (env) => {
  const { dir } = mergeGreen({ NOT_RUN: "1", NO_READ: "1" });
  withRead(dir, "old");
  withGit(dir);
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(dir), ...env },
  });
  return { run, dir };
};

test("a read carries across the update of the branch when the new head merges main into the read head (T2240)", () => {
  const { run, dir } = onlyOld({ PARENTS: "old abc123", COMPARE: "behind" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(
    readFileSync(join(dir, "calls"), "utf8"),
    /pr merge .*--merge --match-head-commit new/,
  );
  assert.match(readFileSync(join(dir, "reads", "o__r", "new"), "utf8"), /carried from old/);
});

test("a read does not carry when the new head is not a merge of the read head with main (T2240)", () => {
  for (const env of [
    { PARENTS: "other abc123", COMPARE: "behind" },
    { PARENTS: "old abc123", COMPARE: "ahead" },
    { PARENTS: "old", COMPARE: "behind" },
    { PARENTS: "old abc123 def456", COMPARE: "behind" },
    { PARENTS: "", COMPARE: "behind" },
    // A parent list binds no tree: a head GitHub did not make and sign is no carried read.
    { PARENTS: "old abc123", COMPARE: "behind", MADE: "someone@example.invalid false" },
    { PARENTS: "old abc123", COMPARE: "behind", MADE: "noreply@github.com false" },
    // GitHub's conflict editor signs its merges too: a file git would not have made is somebody's work (T3449).
    { PARENTS: "old abc123", COMPARE: "behind", TREE: "edited" },
  ]) {
    const { run, dir } = onlyOld(env);
    assert.equal(run.status, 1, JSON.stringify(env) + run.stdout + run.stderr);
    assert.match(run.stdout + run.stderr, /no second reviewer has read head new/);
    assert.ok(!existsSync(join(dir, "merging")));
  }
});

test("three failed head lookups in a row while waiting refuse (T2240)", () => {
  const { run, dir } = mergeGreen({ EMPTY_AFTER: "waiting", HOLD_WATCH: "1" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, /could not be looked up three times/);
  assert.ok(!existsSync(join(dir, "merging")));
});

test("a pull request merged with a head pushed after the read is reported as such, never as a clean merge (T2240)", () => {
  const { run } = mergeGreen({ PUSH_AFTER: "waiting", MERGED_ELSEWHERE: "1" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(
    run.stdout + run.stderr,
    /merged with head pushed, which nobody read|it is merged, but with head pushed/,
  );
  assert.doesNotMatch(run.stdout, /^Merged #587/m);
});

test("a merge succeeds when the branch head disappears but the pull record has the read head (T3052)", () => {
  const { run, dir } = mergeGreen({ EMPTY_AFTER: "merging", MERGED_HEAD: "new" });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^Merged #587\./m);
  assert.ok(!existsSync(join(dir, "disarmed")));
});

test("a merged pull request whose head cannot be looked up is not reported as merged (T2240)", () => {
  const { run } = mergeGreen({ EMPTY_AFTER: "merging", MERGED_HEAD_UNREADABLE: "1" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.doesNotMatch(run.stdout, /^Merged #587/m);
});

// T2372: the read says what it found.
const found = (lines) => {
  const { dir } = mergeGreen({ NOT_RUN: "1", NO_READ: "1" });
  mkdirSync(join(dir, "reads", "o__r"), { recursive: true });
  for (const head of ["old", "new"])
    writeFileSync(
      join(dir, "reads", "o__r", head),
      lines.map((l) => `o/r #587 ${head} ${l}\n`).join(""),
    );
  const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: fakeEnv(dir),
  });
  return {
    run,
    calls: existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "",
  };
};
const medium = "one 2026-12-04T00:00:00Z verdict=medium loses the draft";
const clean = "two 2026-12-04T01:00:00Z verdict=approve";
const weighed = "weighed 2026-12-04T02:00:00Z one@2026-12-04T00:00:00Z saved first";

for (const [how, lines, says] of [
  ["a read with no verdict", ["one 2026-12-04T00:00:00Z"], /records a verdict/],
  [
    "an open medium, though a later read approves",
    [medium, clean],
    /open finding, read one@2026-12-04T00:00:00Z: .*loses the draft/,
  ],
  ["a high", ["one 2026-12-04T00:00:00Z verdict=high drops rows"], /drops rows/],
  ["a rejection", ["one 2026-12-04T00:00:00Z verdict=reject not safe"], /not safe/],
  [
    "a weighed line for another read",
    [medium, "weighed 2026-12-04T02:00:00Z two@2026-12-04T00:00:00Z x"],
    /loses the draft/,
  ],
]) {
  test(`a head is refused, and nothing merged, with ${how} (T2372)`, () => {
    const { run, calls } = found(lines);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, says);
    assert.doesNotMatch(calls, /--match-head-commit/);
  });
}

for (const [how, lines] of [
  ["a low", ["one 2026-12-04T00:00:00Z verdict=low a nit"]],
  ["a medium weighed by name", [medium, weighed]],
]) {
  test(`a head is merged with ${how} (T2372)`, () => {
    const { run, calls } = found(lines);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(calls, /--merge --match-head-commit/);
  });
}

test("a carried read keeps its findings and its weighed lines (T2372)", () => {
  for (const [lines, status] of [
    [[medium, weighed], 0],
    [["one 2026-12-04T00:00:00Z verdict=none"], 0],
  ]) {
    const { dir } = mergeGreen({ NOT_RUN: "1", NO_READ: "1" });
    mkdirSync(join(dir, "reads", "o__r"), { recursive: true });
    writeFileSync(
      join(dir, "reads", "o__r", "old"),
      lines.map((l) => `o/r #587 old ${l}\n`).join(""),
    );
    withGit(dir);
    const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
      encoding: "utf8",
      timeout: HANG,
      env: { ...fakeEnv(dir), PARENTS: "old abc123", COMPARE: "behind" },
    });
    assert.equal(run.status, status, run.stdout + run.stderr);
    const carried = readFileSync(join(dir, "reads", "o__r", "new"), "utf8");
    for (const line of lines) assert.ok(carried.includes(line), carried);
  }
});

test("a finding recorded while the merge waits refuses it (T2372)", () => {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  const adds = ["old", "new"]
    .map(
      (h) =>
        `echo "o/r #587 ${h} late 2026-12-04T03:00:00Z verdict=high found late" >> "$FAKE_GH/reads/o__r/${h}"`,
    )
    .join("; ");
  const { status, out } = inBackground(dir, adds, { HOLD_WATCH: "1", FAIL_WATCH: "1" });
  assert.equal(status, "1", out);
  assert.match(out, /found late/);
  assert.ok(!existsSync(join(dir, "merging")), out);
});

test("a read without a verdict counts only when older than verdict-since (T2372)", () => {
  for (const [since, status] of [
    ["2027-01-01T00:00:00Z", 0],
    ["2026-01-01T00:00:00Z", 1],
  ]) {
    const { dir } = mergeGreen({ NOT_RUN: "1", NO_READ: "1" });
    mkdirSync(join(dir, "reads", "o__r"), { recursive: true });
    writeFileSync(join(dir, "reads", "verdict-since"), `${since}\n`);
    for (const head of ["old", "new"])
      writeFileSync(
        join(dir, "reads", "o__r", head),
        `o/r #587 ${head} one 2026-12-04T00:00:00Z\n`,
      );
    const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
      encoding: "utf8",
      timeout: HANG,
      env: fakeEnv(dir),
    });
    assert.equal(run.status, status, run.stdout + run.stderr);
  }
});

test("a change without the turn on the shared files is refused, and with it all else is asked as before (T5984)", async () => {
  const go = async (body, env = {}) => {
    const { dir } = mergeGreen({ NOT_RUN: "1" });
    writeFileSync(join(dir, "turn"), `#!/usr/bin/env bash\necho "$*" >> "${dir}/turns"\n${body}\n`);
    chmodSync(join(dir, "turn"), 0o755);
    const run = spawn("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
      timeout: HANG,
      env: { ...fakeEnv(dir), MERGE_TURN: join(dir, "turn"), ...env },
    });
    let said = "";
    run.stdout.on("data", (text) => {
      said += text;
    });
    const [status] = await once(run, "close");
    assert.match(readFileSync(join(dir, "turns"), "utf8"), /^turn may o\/r 587\n/);
    return { status, said, calls: readFileSync(join(dir, "calls"), "utf8") };
  };
  const main = { own: ["src/a.ts"], changed: ["src/a.ts"] };
  const [waits, silent, free, moved] = await Promise.all([
    go('echo "it does not have the turn: #5 has it"; exit 75'),
    go("exit 1"),
    go("exit 0"),
    go("exit 0", { MAIN: JSON.stringify(main) }),
  ]);
  assert.equal(waits.status, 1);
  assert.match(waits.said, /^Not merging #587: it does not have the turn: #5 has it\.$/m);
  assert.doesNotMatch(waits.calls, /--match-head-commit/);
  assert.equal(silent.status, 1);
  assert.match(silent.said, /^Not merging #587: whether it has the turn .* could not be asked\.$/m);
  assert.equal(free.status, 0, free.said);
  // The turn opens nothing that main's own state closes.
  assert.equal(moved.status, 1);
  assert.match(moved.said, /^Not merging #587: both sides changed src\/a\.ts/m);
});

test("a head main already holds is merged, whatever GitHub calls it: no round more, no push (T4864)", () => {
  const go = (env) => {
    const { dir } = mergeGreen({ NOT_RUN: "1" });
    writeFileSync(join(dir, "record"), `#!/usr/bin/env bash\necho "$*" >> "${dir}/recorded"\n`);
    chmodSync(join(dir, "record"), 0o755);
    const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
      encoding: "utf8",
      timeout: HANG,
      env: { ...fakeEnv(dir), RECORD_MERGE: join(dir, "record"), UNSAID: "1", ...env },
    });
    const recorded = join(dir, "recorded");
    return {
      status: run.status,
      said: run.stdout + run.stderr,
      calls: readFileSync(join(dir, "calls"), "utf8"),
      recorded: existsSync(recorded) ? readFileSync(recorded, "utf8") : "",
      lock: existsSync(join(dir, "lock")),
    };
  };
  // Merged by this run, and GitHub answers "open" from then on.
  const after = go({});
  assert.equal(after.status, 0, after.said);
  assert.match(after.said, /Merged #587: main holds its head new, though GitHub does not/);
  assert.doesNotMatch(after.said, /going round again/);
  assert.equal(after.recorded, "o/r 587\n");
  // On main before the branch would be updated: the branch is left as it is.
  const before = go({ ON_MAIN: "1" });
  assert.equal(before.status, 0, before.said);
  assert.match(before.said, /main holds its head old/);
  assert.doesNotMatch(before.calls, /update-branch|--match-head-commit/);
  assert.equal(before.recorded, "o/r 587\n");
  assert.ok(!before.lock);
  // While the base branch cannot be asked, the branch is not changed.
  const unasked = go({ COMPARE_FAILS: "1" });
  assert.equal(unasked.status, 1, unasked.said);
  assert.match(unasked.said, /so the branch is not changed/);
  assert.doesNotMatch(unasked.calls, /update-branch|--match-head-commit/);
});

// landed_unsaid alone: a line each for what it said and did, and "goes on" when it leaves the rest to the round.
function landedUnsaid({ compare, head = "echo read", merged = "false", how = "" }) {
  const fn = readFileSync("scripts/merge-green.sh", "utf8").match(
    /^landed_unsaid\(\) \{[\s\S]*?^\}$/m,
  )[0];
  const sh = `set -euo pipefail
pr=1 nwo=o/r repo=() read_head=read
sleep() { :; }
gh() { case "$*" in *baseRefName*) echo main ;; *compare/main...read*) ${compare} ;; *) exit 9 ;; esac; }
head_sha() { ${head}; }
merged() { ${merged}; }
done_merged() { echo "done_merged"; exit 0; }
after_merge() { echo "after_merge"; }
refuse() { echo "refused: $1"; exit 1; }
${fn}
landed_unsaid ${how}
echo "goes on"`;
  const run = spawnSync("bash", ["-c", sh], { encoding: "utf8", timeout: HANG });
  return `${run.status} ${run.stdout.trim().replaceAll("\n", " | ")}${run.stderr}`;
}
test("only the read head, on the base branch and still the pull request's, counts as merged (T4864)", () => {
  for (const compare of ["echo behind", "echo identical"]) {
    assert.match(
      landedUnsaid({ compare }),
      /^0 Merged #1: main holds its head read.* \| after_merge$/,
    );
    assert.equal(landedUnsaid({ compare, merged: "true" }), "0 done_merged");
    // A push since, a lookup that fails and one that answers nothing: no success, and nothing done.
    for (const [head, now] of [
      ["echo pushed", "pushed"],
      ["return 1", "\\(unknown\\)"],
      [":", "\\(unknown\\)"],
    ])
      assert.match(
        landedUnsaid({ compare, head }),
        new RegExp(`^1 refused: [^|]*is now ${now}[^|]*$`),
      );
  }
  for (const compare of ["echo ahead", "echo diverged"])
    for (const how of ["", "or-refuse"]) assert.equal(landedUnsaid({ compare, how }), "0 goes on");
  // No answer, or one it does not know: the branch is not changed.
  for (const compare of ["return 1", ":", "echo other"]) {
    assert.equal(landedUnsaid({ compare }), "0 goes on");
    assert.match(landedUnsaid({ compare, how: "or-refuse" }), /^1 refused: [^|]*not changed[^|]*$/);
  }
});

test("a merge is recorded on its tasks once, a failure to record never fails it (T3449)", () => {
  const script = (dir, body) => {
    writeFileSync(
      join(dir, "record"),
      `#!/usr/bin/env bash\necho "$*" >> "${dir}/recorded"\n${body}\n`,
    );
    chmodSync(join(dir, "record"), 0o755);
  };
  for (const [body, says] of [
    ["echo kept", /kept/],
    ["echo no such task >&2; exit 1", /the merge is not recorded on its task/],
    // One that ignores TERM is ended all the same.
    ["trap '' TERM; while :; do /bin/sleep 0.2; done", /the merge is not recorded on its task/],
  ]) {
    const { dir } = mergeGreen({ NOT_RUN: "1" });
    script(dir, body);
    const run = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
      encoding: "utf8",
      timeout: HANG,
      env: { ...fakeEnv(dir), RECORD_MERGE: join(dir, "record"), RECORD_MERGE_SECONDS: "3" },
    });
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.match(run.stdout, /Merged #587\./);
    assert.match(run.stdout, says);
    assert.equal(readFileSync(join(dir, "recorded"), "utf8"), "o/r 587\n");
  }
  // One that was not merged is not recorded.
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  script(dir, "echo kept");
  const failed = spawnSync("bash", ["scripts/merge-green.sh", "587", "--repo", "o/r"], {
    encoding: "utf8",
    timeout: HANG,
    env: { ...fakeEnv(dir), RECORD_MERGE: join(dir, "record"), FAIL_WATCH: "1" },
  });
  assert.equal(failed.status, 1);
  assert.ok(!existsSync(join(dir, "recorded")));
});

const LOCK = "pnpm-lock.yaml";
const STACK = "packages/adapter-tanstack/src/stack.ts";
// The whole script in a real clone, where the pull request's head is the branch "new" and main moves by `main`, a
// shell line run on it: before the script starts, or with `late` while the checks are waited for. `mine` is what the
// branch changes, and what the stand-in says it does.
function dependencies({
  main = ":",
  mine = `echo mine >> ${STACK}`,
  late = false,
  merged = false,
  lose = false,
  cwd = ".",
  origin = "o/r.git",
  env = {},
}) {
  const { dir } = mergeGreen({ NOT_RUN: "1" });
  const move = `cd "$FAKE_GH/m" && ${main} && git add -A && git commit -q --allow-empty -m moved && git push -q origin main`;
  const setup = `set -e
cd "$FAKE_GH"
git init -q --bare -b main ${origin}
git clone -q ${origin} m 2>/dev/null
cd m; git config user.email t@example.invalid; git config user.name t
mkdir -p ${dirname(STACK)}; echo 1 > ${LOCK}; echo 1 > ${STACK}; echo 1 > notes.md
git add -A; git commit -q -m base; git push -q origin HEAD:main
cd ..; git clone -q ${origin} w; cd w; git config user.email t@example.invalid; git config user.name t
git checkout -q -b new; ${mine}; git add -A; git commit -q -m branch
git diff --name-only --no-renames origin/main new > ../changed
${late ? "" : `(${move})`}
${merged ? "git fetch -q; git merge -q --no-edit origin/main" : ""}
git push -q origin new
${lose ? `f=objects/$(sed 's#^..#&/#' ../blob); rm -f .git/$f ../${origin}/$f` : ""}`;
  const quiet = { ...fakeEnv(dir), GIT_CONFIG_GLOBAL: "/dev/null" };
  const made = spawnSync("bash", ["-c", setup], { encoding: "utf8", env: quiet });
  assert.equal(made.status, 0, made.stdout + made.stderr);
  const run = spawnSync(
    "bash",
    [join(process.cwd(), "scripts/merge-green.sh"), "587", "--repo", "o/r"],
    {
      cwd: join(dir, "w", cwd),
      encoding: "utf8",
      timeout: HANG,
      env: {
        ...quiet,
        CHANGED: readFileSync(join(dir, "changed"), "utf8").trim(),
        ...(late ? { ON_WATCH: move } : {}),
        ...env,
      },
    },
  );
  const has = (name) => existsSync(join(dir, name));
  assert.ok(!has("lock"), "the lock is let go");
  return { run, landed: has("merging"), waited: has("waiting"), locked: has("locked") };
}

for (const [how, options, moved] of [
  ["both changed the lockfile", { main: `echo 2 > ${LOCK}`, mine: `echo mine >> ${LOCK}` }, LOCK],
  ["one changed the pins and main the lockfile", { main: `echo 2 > ${LOCK}` }, LOCK],
  ["run from a folder of the clone", { main: `echo 2 > ${LOCK}`, cwd: "packages" }, LOCK],
  [
    "it renamed the pins away",
    {
      main: `echo 2 > ${STACK}`,
      mine: `git mv ${STACK} packages/x.ts`,
      env: { CHANGED: "packages/x.ts", PREV: STACK },
    },
    STACK,
  ],
  ["main removed the lockfile", { main: `rm ${LOCK}` }, LOCK],
]) {
  test(`a change of the dependencies is refused when main's changed since the branch had it: ${how} (T4712)`, () => {
    const { run, landed, waited } = dependencies(options);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.ok(run.stdout.includes(`main has changed ${moved} since`), run.stdout + run.stderr);
    assert.match(run.stdout, /merge main into the branch, let CI run again/);
    assert.ok(!landed);
    assert.ok(!waited, "refused before the checks are waited for");
  });
}

test("a change of main's dependencies while the checks are waited for is refused too (T4712)", () => {
  const { run, landed, waited } = dependencies({ main: `echo 2 > ${LOCK}`, late: true });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /main has changed pnpm-lock\.yaml since/);
  assert.ok(waited && !landed);
});

for (const [how, options, dependent] of [
  ["main changed other files", { main: "echo 2 > notes.md" }, true],
  ["main is merged in", { main: `echo 2 > ${LOCK}`, merged: true }, true],
  [
    "neither file is changed",
    { main: `echo 2 > ${LOCK}`, mine: `mkdir x; echo 1 > x/${LOCK}` },
    false,
  ],
]) {
  test(`the dependencies hold no merge back when ${how} (T4712)`, () => {
    const { run, landed, locked } = dependencies(options);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.ok(landed);
    // Of two such merges the second looks at main after the first; any other merge takes no lock.
    assert.equal(locked, dependent);
  });
}

// A pull request that changes a step of the apps' walk, and the branch's runs as GitHub lists them.
const walk = (runs, more = {}) =>
  dependencies({
    mine: `mkdir scripts; echo 'import "./flow.mjs";' > scripts/test-apps.mjs; echo 1 > scripts/flow.mjs`,
    ...more,
    env: { WALK_RUNS: JSON.stringify(runs), ...more.env },
  });
const job = (name, conclusion, status = "completed") => ({
  name,
  status,
  conclusion,
  completed_at: conclusion && T(10),
});

test("a changed walk is merged once it has passed on GitHub with that content (T4790)", () => {
  const passed = { id: 5, jobs: [job("plan", "success"), job("one app crm", "success")] };
  const { run, landed } = walk([[passed]]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /scripts\/flow\.mjs passed "one app crm" \(run 5\)/);
  assert.ok(landed);
  // One that is going is waited for.
  const going = { id: 5, status: "in_progress", jobs: [job("one app crm", null, "in_progress")] };
  const waited = walk([[going], [going], [passed]]);
  assert.equal(waited.run.status, 0, waited.run.stdout + waited.run.stderr);
  assert.match(waited.run.stdout, /run 5 is in_progress/);
  assert.ok(waited.landed);
});

test("a walk's run that fails while the checks are waited for refuses the merge (T4790)", () => {
  const passed = { id: 5, jobs: [job("one app crm", "success")] };
  const failed = { id: 6, jobs: [{ ...job("one app crm", "failure"), completed_at: T(20) }] };
  const { run, landed, waited } = walk([[passed], [failed, passed]]);
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /"one app crm" failed with it \(run 6\)/);
  assert.ok(waited && !landed);
});

test("a full run asked for while the walk is waited for, last of all, is asked about too (T4790)", () => {
  const passed = { id: 5, jobs: [job("one app crm", "success")] };
  const going = { id: 6, status: "in_progress", jobs: [] };
  const env = {
    FULL: full([[ciRun(2, 21, "failure")]], "success", { late: true }),
    LABEL_AT_LOOK: "3",
  };
  const { run, landed, waited } = walk([[passed], [going, passed], [passed]], { env });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /run 6 is in_progress/);
  assert.match(run.stdout, /its full run 2 ended failure/);
  assert.ok(waited && !landed);
});

test("a walk that fails while a change of the dependencies waits for the merge lock refuses it (T4790)", () => {
  const passed = { id: 5, jobs: [job("one app crm", "success")] };
  const failed = { id: 6, jobs: [{ ...job("one app crm", "failure"), completed_at: T(20) }] };
  // Another merge holds the lock until this one has said that it waits for it.
  const held = `echo another > "$FAKE_GH/lock"; (until grep -q '^sleep 10' "$FAKE_GH/calls"; do /bin/sleep 0.05; done; rm "$FAKE_GH/lock") > /dev/null 2>&1 &`;
  const { run, landed } = walk([[passed], [passed], [failed, passed]], {
    mine: `mkdir scripts; echo 1 > scripts/test-apps.mjs; echo mine >> ${LOCK}`,
    env: { ON_WATCH: held },
  });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /Waiting for the merge lock, held by another/);
  assert.match(run.stdout, /"one app crm" failed with it \(run 6\)/);
  assert.ok(!landed);
});

test("a merge lock let go just as its holder is read is taken at the next try (T4790)", () => {
  // The holder lets go between the try for the lock and the look at who has it.
  const gone = `echo another > "$FAKE_GH/lock"; printf '%s\\n' '#!/usr/bin/env bash' 'for a; do [ "$a" != "$FAKE_GH/lock" ] || { rm -f "$a"; echo let go >> "$FAKE_GH/calls"; }; done' 'exec /bin/sed "$@"' > "$FAKE_GH/sed"; chmod +x "$FAKE_GH/sed"`;
  const { run, landed } = dependencies({ main: "echo 2 > notes.md", env: { ON_WATCH: gone } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /Waiting for the merge lock/);
  assert.ok(landed);
});

test("a changed walk is seen from a folder of the clone too (T4790)", () => {
  const { run, landed } = walk([[]], { cwd: "packages" });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /scripts\/flow\.mjs: no run has passed with it/);
  assert.ok(!landed);
  const passed = { id: 5, jobs: [job("one app crm", "success")] };
  assert.ok(walk([[passed]], { cwd: "packages" }).landed);
});

test("a walk whose files Git cannot read is not merged (T4790)", () => {
  // The step's content is taken out of the clone: the walk's list of files cannot be made.
  const mine = `mkdir scripts; echo 'import "./flow.mjs";' > scripts/test-apps.mjs; echo 1 > scripts/flow.mjs; b=$(git hash-object scripts/test-apps.mjs); echo "$b" > ../blob`;
  const { run, landed } = walk([[]], { mine, lose: true });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /could not be read: .*git show new:scripts\/test-apps\.mjs/);
  assert.ok(!landed);
});

for (const [how, runs, more] of [
  ["no run was made", [[]]],
  ["its run failed", [[{ id: 5, jobs: [job("one app crm", "failure")] }]]],
  [
    "the run tested other content",
    [[{ id: 5, head_sha: "origin/main", jobs: [job("one app crm", "success")] }]],
  ],
  ["another walk passed", [[{ id: 5, jobs: [job("one studio walk", "success")] }]]],
  ["GitHub's answer cannot be read", [[{ id: 5, jobs: null }]], { said: /could not be read/ }],
]) {
  test(`a changed walk is not merged when ${how} (T4790)`, () => {
    const { run, landed, waited } = walk(runs);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stdout, /changes a browser walk that has not passed/);
    assert.match(run.stdout, more?.said ?? /scripts\/ci-one\.sh <example/);
    assert.ok(!landed);
    assert.ok(!waited, "refused before the checks are waited for");
  });
}

test("a changed walk that a commit excuses is merged, with no question to GitHub (T4790)", () => {
  const mine = `mkdir scripts; echo 1 > scripts/test-studio.mjs; git add -A; git commit -q -m walk -m 'Walk-not-run: it needs a microphone'; echo 2 > notes.md`;
  const { run, landed } = walk([[]], { mine });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.ok(landed);
});

test("a trailer holds beside an older pass noted here, also when a run fails later (T4790)", () => {
  const noted = `mkdir -p .git/verified/walk; printf 'Studio\\t2026-01-01T00:00:00.000Z\\tscripts/test-studio.mjs\\tstudio:walk\\n' > .git/verified/walk/$(git hash-object scripts/test-studio.mjs)`;
  const step = "mkdir scripts; echo 1 > scripts/test-studio.mjs";
  const red = { id: 5, jobs: [job("one studio walk", "failure")] };
  const refused = walk([[red]], { mine: `${step}; ${noted}` });
  assert.equal(refused.run.status, 1, refused.run.stdout + refused.run.stderr);
  assert.match(refused.run.stdout, /"one studio walk" failed with it/);
  const excused = `${step}; ${noted}; git add -A; git commit -q -m walk -m 'Walk-not-run: it needs a microphone'; echo 2 > notes.md`;
  const { run, landed } = walk([[red]], { mine: excused });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.ok(landed);
});

test("a walk that only names a changed helper in a comment has not run it (T4790)", () => {
  const mine = `mkdir scripts; echo 'import "./flow.mjs";' > scripts/test-studio.mjs; echo '// import "./flow.mjs";' > scripts/test-studio-look.mjs; echo 1 > scripts/flow.mjs; git add -A; git commit -q -m walks -m 'Walk-not-run: both entries as they were'; echo 2 > scripts/flow.mjs`;
  const by = (name) => walk([[{ id: 5, jobs: [job(name, "success")] }]], { mine });
  const look = by("one studio look");
  assert.equal(look.run.status, 1, look.run.stdout + look.run.stderr);
  assert.match(look.run.stdout, /scripts\/flow\.mjs: no run has passed with it; run studio:walk/);
  assert.ok(!look.landed);
  assert.ok(by("one studio walk").landed);
});

test("outside a clone, a repository with walks or one that cannot be asked is refused (T4790)", () => {
  const { run, dir } = mergeGreen({ WALKS_FAIL: "1" });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /could not be read: gh: HTTP 502/);
  assert.ok(!existsSync(join(dir, "merging")));
});

test("what cannot be read of the dependencies refuses (T4712)", () => {
  const files = dependencies({ env: { FILES_FAIL: "1" } });
  assert.match(files.run.stdout, /files could not be listed/);
  // Outside a clone of the repository there is no history to look in.
  const { run, dir } = mergeGreen({ CHANGED: LOCK });
  // A fork's clone: its main says nothing of the repository's.
  const fork = dependencies({ origin: "fork/r.git" });
  assert.match(fork.run.stdout, /could not be read\. Run this in a clone of o\/r/);
  assert.ok(!fork.landed);
  assert.match(run.stdout, /could not be read\. Run this in a clone of o\/r/);
  for (const landed of [files.landed, existsSync(join(dir, "merging"))]) assert.ok(!landed);
});

test("while main is broken only the mend merges, and a file main has changed since brings main in first (T5511)", () => {
  const merge = (main) => {
    const { run, dir } = mergeGreen({ MAIN: JSON.stringify(main) });
    const calls = readFileSync(join(dir, "calls"), "utf8");
    return {
      said: run.stdout + run.stderr,
      status: run.status,
      asked: calls.includes("--match-head-commit"),
      held: existsSync(join(dir, "reads", "held.log"))
        ? readFileSync(join(dir, "reads", "held.log"), "utf8")
        : "",
    };
  };
  const red = {
    runs: [{ id: 8005, event: "push", head_sha: "e".repeat(40) }],
    jobs: [{ name: "build", conclusion: "failure" }],
  };
  for (const [main, why] of [
    [{ mark: "mend #12: no build" }, /Not merging #587: main is marked as broken/],
    [red, /Not merging #587: main is red: build failed in run 8005/],
    [
      { own: ["a.ts", "b.ts"], changed: ["b.ts"] },
      /Not merging #587: both sides changed b\.ts: main has since fffffffff/,
    ],
  ]) {
    const { said, status, asked, held } = merge(main);
    assert.match(said, why);
    assert.deepEqual([status, asked], [1, false]);
    // One line for each, to be counted later.
    assert.match(
      held,
      /^\d{4}-\d\d-\d\dT[\d:]+Z o\/r#587 test (both sides changed b\.ts:|main is) .*\n$/,
    );
  }
  assert.match(merge({ ...red, mark: "mend #587: no build" }).said, /Merged #587\./);
});
