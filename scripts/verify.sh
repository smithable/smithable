#!/usr/bin/env bash
# Lint, the build and the tests of the test files the change itself touched, then the markers
# (scripts/mark-verified.sh): the lint marker as soon as lint passes (the pre-push hook refuses without
# it), the other at the end. The hook no longer asks for that one (T3223); the gate's plan reads it
# before it trusts the generated-code snapshot (scripts/gate-plan.mjs), so it is written only when that
# snapshot's test ran here, or the change is outside packages/ and examples/, where the plan does not
# ask. VERIFY_SNAPSHOT=1 adds that one test. scripts/verify.sh --lint runs lint alone and writes its marker. Other
# arguments go to the unit tests (scripts/verify.sh --maxWorkers=4). The tests in
# scripts/slow-tests.txt are left out. A gate that exits 0 marks its tree too.
# The unit tests are the test files the change touched (src/**/*.test.ts under packages/<name>/ and
# apps/<name>/, from the same changed list as changed_checks), the test beside a snapshot it touched,
# the example-spec snapshots for a changed example spec, and the generated-code snapshot test for
# a change to the kit templates. A change that selects no
# test runs none (a change to the scripts has their own tests in lint), and so does a list
# that cannot be made, which gets no end marker either. No package's whole tests run here (Johan, 2026-12-13, T3223): GitHub's units job
# runs every test and decides the pull request. There is no full local run: pnpm test with no
# path is refused outside CI and a gate (scripts/test.mjs, T2744).
# --lint runs, when the change touches packages/core, the one test that compares the committed JSON
# Schemas with core's sources, without a build, and says "run pnpm schema" when it fails (T1957). While
# Studio's walk runs no test may start (scripts/walk-guard.mjs): CI's units job has that test then (T3647).
# --lint also runs, when the change touches apps/studio or examples and no gate runs or waits, the
# build (it has Studio's own type check, T1838: it failed first in CI). For a changed example spec
# it also runs core's spec snapshots. It leaves the starter creation tests to CI (T5220).
# While a gate is in a browser step, lint and build run at low priority and Biome on two threads: a
# lint beside it timed the gate out (T1855).
# At most two lint runs at a time on the machine, over all worktrees (T5033: eight at once took 20 minutes
# each): a run holds one of two places during ordinary lint, the others wait in turn and
# say who holds them. A place is a file lock, so a stopped run frees it. VERIFY_LINT_PLACES sets the number
# (0: no queue); CI has none.
# The script tests share one local place and run two files at a time at low priority.
# vitest is called directly: through "pnpm test --" it reads every option after the -- as nothing.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 1
# T4195: what the run needs is looked at first, and a miss is one line that names the fix. The Node major is the one
# CI uses (.node-version): a test failed on Node 24 that passes on 26 (T4085). node_modules is this worktree's own:
# Biome is in it, and it is no link to another checkout's, which pnpm tries to install into (T4127, T4130). The two
# ways to have one without a long wait are named in the refusal; pnpm is told not to refresh a copied installation.
want=
[ ! -f .node-version ] || want=$(tr -d 'v \n' < .node-version | cut -d. -f1)
major() { "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null; }
have=$(major node)
# A worker's shell has another Node first (T5981): the newest fnm one of the wanted major goes first
# on PATH, for this run alone.
if [ -n "$want" ] && [ "$have" != "$want" ]; then
  fnm=${FNM_DIR:-${XDG_DATA_HOME:-${HOME:-}/.local/share}/fnm}
  # Newest first; one half installed or broken is passed over.
  while IFS= read -r found; do
    [ -x "$found/node" ] && [ "$(major "$found/node")" = "$want" ] || continue
    echo "verify: this shell runs Node ${have:-none}: using Node $want from $found for this run."
    PATH="$found:$PATH" have=$want
    export PATH
    break
  done < <(printf '%s\n' "$fnm"/node-versions/v"$want".*/installation/bin | sort -rV)
fi
if [ -n "$want" ] && [ "$have" != "$want" ]; then
  echo "verify: this shell runs Node ${have:-none}, CI and .node-version say $want: put Node $want first on PATH (\"fnm use\" in this worktree, or \"fnm exec --using=$want scripts/verify.sh\"), then run verify again." >&2
  exit 1
fi
if [ -L node_modules ] || [ ! -x node_modules/.bin/biome ]; then
  echo "verify: this worktree has no node_modules of its own (missing, or a link to another checkout's). Either run \"pnpm install --frozen-lockfile\" here once, or copy a prepared checkout's with scripts/prepare-worktree-deps.sh <that checkout> (docs/development.md, Setup); then run verify again." >&2
  exit 1
fi
# pnpm does not refresh the installation before a run: verify installs nothing (a copied installation would be broken by it).
export PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false
# The gates' own check (scripts/gate.sh --idle) also counts a unit run; this script asks about gates alone.
export GATE_IDLE_GATES_ONLY=1
# A committed generated file that no longer matches its sources gets no marker: the push guard then
# refuses, and the build's own rewrite cannot hide it. The full run goes on past it, so that the
# build rewrites the file, and ends without markers (the tree changed).
current() { node scripts/embed.mjs --check; }
# The gate names its step beside its lock (scripts/gate.sh); a name left by a stopped gate has no
# lock held and does not count.
gently() {
  local home=${GATE_HOME:-/var/lib/smithable-gate} step=
  [ -n "${GATE_HOME:-}" ] || [ -w "$home" ] || home=$HOME/repos
  read -r step 2>/dev/null < "$home/.gate-lock.step" || :
  if [[ $step =~ ^(apps|studio|release-review|visual)$ ]] && ! flock -n "$home/.gate-lock" true 2>/dev/null; then
    echo "verify: a gate is in its browser step ($step): $* runs at low priority."
    BIOME_THREADS=2 nice -n 19 "$@"
  else
    "$@"
  fi
}
script_tests() (
  local dir=${GATE_HOME:-/var/lib/smithable-gate} lock rc
  if [ -z "${CI:-}" ] && command -v flock >/dev/null; then
    [ -n "${GATE_HOME:-}" ] || [ -w "$dir" ] || dir=$HOME/repos
    lock=$dir/.lint-script-tests
    # A missing or unwritable gate folder means there is no shared queue on this machine.
    if { exec 9>>"$lock"; } 2>/dev/null; then
      flock -n -E 75 9 2>/dev/null
      rc=$?
      if [ "$rc" = 75 ]; then
        echo "verify: waiting for script tests, held by: $(cat "$lock" 2>/dev/null)"
        flock 9 2>/dev/null
        rc=$?
      fi
      if [ "$rc" != 0 ] ||
        ! { printf '%s in %s (pid %s, since %s)\n' "${SESSION:-?}" "$PWD" "$BASHPID" "$(date +%H:%M)" > "$lock"; } 2>/dev/null; then
        exec 9>&-
      fi
    fi
  fi
  # A waiting subprocess can outlive a killed verify. Do not start its tests in that case.
  kill -0 "$$" 2>/dev/null || exit 1
  # The runner owns the lock until it exits. Killing the outer verify process cannot let another
  # runner in while these tests are still running.
  export VERIFY_SCRIPT_TESTS=1
  exec nice -n 19 sh -c "exec node --test --test-concurrency=2 $1"
)
# The files the change touches; a list that cannot be made (no origin/main) names the places every check looks at.
# NUL-delimited, so that a name Git would quote (an accent, a quote) is listed as it is.
changed_files_z() {
  git diff -z --no-renames --name-only origin/main...HEAD && git diff -z --no-renames --name-only HEAD &&
    git ls-files -z --others --exclude-standard
}
changed_files() { changed_files_z | tr '\0' '\n'; }
# 78 is the guard's word for a walk; a guard that cannot be asked is no walk.
walk_runs() {
  local rc=0
  node --input-type=module -e 'import { walkRunning } from "./scripts/walk-guard.mjs"; if (walkRunning()) process.exit(78);' 2>/dev/null || rc=$?
  [ "$rc" = 78 ]
}
example_spec_pattern='^examples/[^/]+/smithable\.yml$'
example_specs=packages/core/src/spec.test.ts
changed_checks() {
  local changed idle=0
  changed=$(changed_files) || changed=$'apps/studio/\nexamples/\npackages/core/'
  if grep -qE '^packages/core/' <<<"$changed" && walk_runs; then
    echo "verify: Studio's walk runs, and no test starts beside it: comparing the committed JSON Schemas with packages/core is left to CI."
  elif grep -qE '^packages/core/' <<<"$changed"; then
    echo "verify: packages/core changed: the committed JSON Schemas are compared with its sources."
    if ! gently pnpm exec vitest run packages/core/src/schema.test.ts -t "committed schema file"; then
      echo "verify: if the failure above is the committed schema file, run pnpm schema and commit what it writes." >&2
      return 1
    fi
  fi
  grep -qE '^(apps/studio|examples)/' <<<"$changed" || return 0
  # A walk outside the gate's queue is none of the gate's: asked for itself.
  if walk_runs; then
    echo "verify: Studio's walk runs: the build and the starter tests are left to CI."
    return 0
  fi
  scripts/gate.sh --idle || idle=$?
  if [ "$idle" = 1 ]; then
    echo "verify: a gate runs or waits: the build and the starter tests are left to CI."
    return 0
  fi
  [ "$idle" = 0 ] || return 1
  echo "verify: apps/studio or examples changed: building."
  gently pnpm build || return 1
  if grep -qE "$example_spec_pattern" <<<"$changed"; then
    gently pnpm exec vitest run "$example_specs" || return 1
  fi
  grep -q '^examples/' <<<"$changed" || return 0
  echo "verify: examples changed: the tests that create from a starter are left to CI's units job:" \
    $(git grep -lE 'STARTERS|starters\.gen|create\(' -- 'packages/cli/src/*.test.ts')
}
# T2821: the lint of a local run. Biome (about six cores over the whole tree) reads only the files changed against
# origin/main; the rest of package.json's lint line runs as it is. CI and `pnpm lint` itself keep the whole tree. When
# origin/main, its merge base or the lint line's shape cannot be read, the whole of `pnpm lint` runs, and one line says so.
# The changed files are named to Biome, from the merge base to the working copy with its new files: the marker is for
# that tree, and Biome's own --changed reads the commits only, so work not yet committed went unread (T3226).
lint_test_args=
lint() {
  local lint_command rest= base list changed outside driving name status=0
  local tests='^(.+) && node --test ([^&|;]+)$'
  lint_command=$(node -p 'require("./package.json").scripts.lint || ""' 2>/dev/null) || lint_command=
  if [[ $lint_command == "biome check . && "* ]]; then rest=${lint_command:17}; fi
  base=$(git merge-base origin/main HEAD 2>/dev/null) || base=
  list=$(mktemp) || return 1
  # A list Git could not make in full is no list: the whole tree is read then, never a part of the change.
  if [ -z "$rest" ] || [ -z "$base" ] ||
    ! { git diff -z --name-only --no-renames --diff-filter=d "$base" && git ls-files -z --others --exclude-standard; } > "$list" 2>/dev/null; then
    rm -f "$list"
    echo "verify: lint on the whole tree (origin/main, its merge base, the changed files or the lint script could not be read)."
    if [[ $lint_command =~ $tests ]]; then
      lint_test_args=${BASH_REMATCH[2]}
      gently pnpm exec sh -c "${BASH_REMATCH[1]}"
    else
      gently pnpm lint
    fi
    return
  fi
  # T5674: the scripts' own tests (the lint line's last part, node --test) take far longer than the rest of lint,
  # so a change to no script, workflow, hook or package file leaves them all to CI. Deleted files count.
  # T5033, T5676: the three slowest drive none of Studio's walks, their studio-*-checks.mjs or the fixtures; a
  # change to those alone runs the rest. A list that cannot be made runs all of them.
  outside='^scripts/(fixtures/.*|test-studio(-look)?\.mjs|test-public-look\.mjs|studio-[a-z-]+-checks\.mjs)$'
  driving='^(scripts|\.github|\.githooks)/|^(package\.json|pnpm-lock\.yaml|packages/core/src/schema\.test\.ts)$'
  if changed=$(changed_files); then
    if ! grep -E "$driving" <<<"$changed" >/dev/null && [[ $rest =~ $tests ]]; then
      rest=${BASH_REMATCH[1]}
      echo "verify: the change touches no script, workflow, hook or package file: the scripts' own tests are left to CI."
    elif ! grep -vE "$outside" <<<"$changed" | grep -E "$driving" >/dev/null; then
      for name in merge-green pre-push verify; do
        rest=${rest/" scripts/$name.test.mjs"/}
      done
      echo "verify: the change touches nothing that the tests of merge-green, the push hook and verify drive: they are left to CI."
    fi
  fi
  # Let xargs size each call to the system's argument limit. The prefix also keeps a
  # filename beginning with a dash from becoming an option.
  if [ -s "$list" ]; then
    sed -z 's#^#./#' "$list" |
      gently xargs -0 pnpm exec biome check --files-ignore-unknown=true --no-errors-on-unmatched ||
      status=$?
  fi
  rm -f "$list"
  [ "$status" -eq 0 ] || return "$status"
  if [[ $rest =~ $tests ]]; then
    lint_test_args=${BASH_REMATCH[2]}
    gently sh -c "${BASH_REMATCH[1]}"
  else
    gently sh -c "$rest"
  fi
}
run_lint() {
  lint 7>&- || return 1
  exec 7>&-
  unset VERIFY_PLACE_HELD
  [ -z "$lint_test_args" ] || script_tests "$lint_test_args"
}
# The places are files beside the gate's lock. Descriptor 7 holds the place and 8 the turn; the work is
# run with 7 closed (7>&-), so that a child left behind by a stopped run does not keep the place.
take_place() {
  local n=${VERIFY_LINT_PLACES:-2} poll=${VERIFY_LINT_POLL:-5} dir=${GATE_HOME:-/var/lib/smithable-gate} i got said=
  [ -z "${CI:-}${VERIFY_PLACE_HELD:-}" ] && [[ $n =~ ^[1-9][0-9]*$ ]] && command -v flock >/dev/null || return 0
  [ -n "${GATE_HOME:-}" ] || [ -w "$dir" ] || dir=$HOME/repos
  # A folder that cannot be written is no queue, never a refusal.
  { exec 8>>"$dir/.lint-turn"; } 2>/dev/null || return 0
  waiting() {
    [ -z "$said" ] || return 0
    said=1
    echo "verify: waiting for one of the $n lint places, held by: $(cat "$dir"/.lint-place.* 2>/dev/null | paste -sd ';' -)"
  }
  # A lock that fails for any other reason than being held (75) is no queue either, never an endless wait.
  flock -n 8 || { waiting; flock 8 || { exec 8>&-; return 0; }; }
  while :; do
    for ((i = 1; i <= n; i++)); do
      { exec 7>>"$dir/.lint-place.$i"; } 2>/dev/null || { exec 8>&-; return 0; }
      flock -n -E 75 7
      got=$?
      [ "$got" = 0 ] || [ "$got" = 75 ] || { exec 7>&- 8>&-; return 0; }
      if [ "$got" = 0 ]; then
        printf '%s in %s (pid %s, since %s)\n' "${SESSION:-?}" "$PWD" "$$" "$(date +%H:%M)" > "$dir/.lint-place.$i"
        exec 8>&-
        export VERIFY_PLACE_HELD=1
        return 0
      fi
      exec 7>&-
    done
    waiting
    sleep "$poll" 8>&-
  done
}
if [ "${1:-}" = --lint ]; then
  take_place
  # The tree is read after the wait: an edit made while waiting is part of what is linted.
  before=$(scripts/mark-verified.sh --tree) || exit 1
  run_lint && current && changed_checks && scripts/mark-verified.sh --lint "$before" && exit 0
  exit 1
fi
# T2821: the unit run starts on a machine not busier than its cores (VERIFY_LOAD_WAIT seconds at most, 600; 0 turns it off; CI does not wait).
. "$(dirname "${BASH_SOURCE[0]}")/load-wait.sh"
wait_for_load verify "${VERIFY_LOAD_WAIT:-600}" VERIFY_LOAD_WAIT
# Ask before taking a lint place so the worker limit reflects any active gate.
gates_idle=0
scripts/gate.sh --idle || gates_idle=$?
# Before the unit run's note: a run that waits for a lint place is no unit run yet.
take_place
before=$(scripts/mark-verified.sh --tree) || exit 1
# The unit run says so for as long as it goes, so that a heavy job's turn and gate.sh --idle see it (T2417).
home=${GATE_HOME:-/var/lib/smithable-gate}
[ -n "${GATE_HOME:-}" ] || [ -w "$home" ] || home=$HOME/repos
note=$home/.verify.$$
printf '%s\t%s\n' "${SESSION:-?}" "$PWD" > "$note" 2>/dev/null && trap 'rm -f "$note"' EXIT
# Beside a running or waiting gate, the units take two workers whatever was asked (T1522): a full
# suite beside a gate's browser phase slows both.
args=("$@")
asked=("${args[@]}") # what the caller asked for, before the slow tests' --exclude are added
filters=() skip_units= proof= templates_changed= files_unlisted=
# The generated-code snapshot's test (scripts/gate-plan.mjs SNAPSHOT): the gate's plan trusts the snapshot on its word.
snapshot_test=packages/adapter-tanstack/src/generate.test.ts
# Whether a test is on the slow list: its path is the line up to the two spaces, whole.
slow() { awk -v f="$1" 'BEGIN { s = 1 } { i = index($0, "  "); if ((i ? substr($0, 1, i - 1) : $0) == f) s = 0 } END { exit s }' scripts/slow-tests.txt; }
# The test files the change touched, and the test beside a snapshot it touched. One that is gone, or on
# the slow list, is left out. NUL-delimited to the end: a name with a newline in it is one name.
list=$(mktemp) || exit 1
if changed_files_z > "$list" 2>/dev/null; then
  mapfile -d '' -t filters < <(sed -z -nE 's#^((packages|apps)/[^/]+/src/(.*/)?)__snapshots__/([^/]+\.test\.ts)\.snap$#\1\4#p; /^(packages|apps)\/[^/]+\/src\/.*\.test\.ts$/p' "$list" | sort -zu |
    while IFS= read -r -d '' f; do [ -f "$f" ] && ! slow "$f" && printf '%s\0' "$f"; done)
  if grep -zqE '^packages/adapter-tanstack/(templates/|src/__snapshots__/generated/)' "$list"; then
    templates_changed=1
    echo "verify: kit templates or snapshots changed: running the generated-code snapshot test."
  fi
  if [ -n "${VERIFY_SNAPSHOT:-}$templates_changed" ] && ! printf '%s\0' "${filters[@]}" | grep -zqxF -- "$snapshot_test"; then filters+=("$snapshot_test"); fi
  if grep -zqE "$example_spec_pattern" "$list" &&
    ! printf '%s\0' "${filters[@]}" | grep -zqxF -- "$example_specs"; then
    filters+=("$example_specs")
  fi
  # The end marker's claim: the snapshot's test ran, or the plan does not ask (nothing under packages/ or examples/).
  if printf '%s\0' "${filters[@]}" | grep -zqxF -- "$snapshot_test" || ! grep -zqE '^(packages|examples)/' "$list"; then proof=1; fi
  if [ ${#filters[@]} -gt 0 ]; then echo "verify: the test files the change touched: ${filters[*]}"
  else echo "verify: no test file of the change to run: no unit tests (GitHub's units job runs every test)."; skip_units=1; fi
else
  echo "verify: the changed files cannot be listed: no unit tests and no end marker (GitHub's units job runs every test)."
  skip_units=1
  files_unlisted=1
fi
rm -f "$list"
# A workers setting is read only joined to its value with =, and a `--` is refused: apart, a value
# could be taken for a test filter or take one, and after `--` vitest reads neither the limit nor the
# touched files as options or filters (T3219). The limit put in goes first.
unset_workers=()
for a in "${args[@]}"; do
  case $a in
    --maxWorkers=* | --max-workers=*) ;;
    --maxWorkers | --max-workers | --)
      echo "verify: give a workers setting as --maxWorkers=N, and no \`--\` ($a): nothing ran." >&2
      exit 2
      ;;
    *) unset_workers+=("$a") ;;
  esac
done
if [ "$gates_idle" != 0 ]; then
  args=(--maxWorkers=2 "${unset_workers[@]}")
  echo "verify: a gate runs or waits: the unit tests take two workers."
# No unit run takes every core on its own either: four workers unless asked otherwise (T3219).
elif [ ${#unset_workers[@]} -eq ${#args[@]} ]; then
  args=(--maxWorkers=4 "${args[@]}")
fi
# The slow tests (scripts/slow-tests.txt) are left out and named; CI's units job runs them (T1509).
while IFS= read -r line; do
  [[ -z $line || $line == \#* ]] && continue
  args+=(--exclude "${line%%  *}")
  echo "verify: left out (slow; CI runs it): ${line%%  *} - ${line#*  }"
done < scripts/slow-tests.txt
units() {
  if [ -n "$skip_units" ] || pnpm exec vitest run "${args[@]}" "${filters[@]}"; then return 0; fi
  if [ -n "$templates_changed" ]; then
    echo "verify: if the generated-code snapshot is stale, run pnpm exec vitest run $snapshot_test -u and commit the updated snapshot." >&2
  fi
  return 1
}
# The place is given back once lint is done: the build and the units do not hold it.
linted() {
  run_lint && { ! current || scripts/mark-verified.sh --lint "$before" || :; }
}
if ! { linted && gently pnpm build && units; }; then
  echo "verify: a step failed: no marker written." >&2
  exit 1
fi
[ -z "$files_unlisted" ] || exit 0
# Only arguments known to leave the coverage alone (the = forms of workers and reporter, colour) keep the end marker: a name,
# file, shard, directory or project filter runs part of what the marker claims.
for a in "${asked[@]}"; do
  case $a in
    --maxWorkers=* | --max-workers=* | --minWorkers=* | --reporter=* | --silent | --no-color | --color) ;;
    *)
      echo "verify: the unit run was narrowed or changed by an argument ($a): no end marker written." >&2
      exit 0
      ;;
  esac
done
if [ -z "$proof" ]; then
  echo "verify: lint's marker is written, the end marker is not: the generated-code snapshot's test did not run here, and scripts/gate.sh --plan reads that marker before it trusts the snapshot (VERIFY_SNAPSHOT=1 scripts/verify.sh runs it)."
  exit 0
fi
scripts/mark-verified.sh "$before"
