#!/usr/bin/env bash
# Lint, build and unit tests, then the markers the pre-push hook reads (scripts/mark-verified.sh): the
# lint marker as soon as lint passes (the hook refuses without it), the test marker at the end (the hook
# asks for it on a branch with an open pull request). scripts/verify.sh --lint runs lint alone and writes its marker. Other
# arguments go to the unit tests (scripts/verify.sh --maxWorkers=4). The tests in
# scripts/slow-tests.txt are left out. A gate that exits 0 marks its tree too.
# The unit tests are those of the packages the change touches (packages/<name>/ and
# apps/<name>/, from the same changed list as changed_checks; a change only under scripts/, docs/ or
# the like selects none, scripts' own tests being part of lint); a list that cannot be made runs every
# package. GitHub's units job decides the rest (T2743). There is no full local run: pnpm test with no
# path is refused outside CI and a gate (scripts/test.mjs, T2744).
# --lint runs, when the change touches packages/core, the one test that compares the committed JSON
# Schemas with core's sources, without a build, and says "run pnpm schema" when it fails (T1957).
# --lint also runs, when the change touches apps/studio or examples and no gate runs or waits, the
# build (it has Studio's own type check) and, for examples, the tests that create from a starter
# (T1838): both failed first in CI.
# While a gate is in a browser step, lint and build run at low priority and Biome on two threads: a
# lint beside it timed the gate out (T1855).
# vitest is called directly: through "pnpm test --" it reads every option after the -- as nothing.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 1
before=$(scripts/mark-verified.sh --tree) || exit 1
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
# The files the change touches; a list that cannot be made (no origin/main) names the places every check looks at.
changed_files() {
  # NUL-delimited, so that a name Git would quote (an accent, a quote) is listed as it is.
  { git diff -z --no-renames --name-only origin/main...HEAD && git diff -z --no-renames --name-only HEAD &&
    git ls-files -z --others --exclude-standard; } | tr '\0' '\n'
}
changed_checks() {
  local changed idle=0 tests
  changed=$(changed_files) || changed=$'apps/studio/\nexamples/\npackages/core/'
  if grep -qE '^packages/core/' <<<"$changed"; then
    echo "verify: packages/core changed: the committed JSON Schemas are compared with its sources."
    if ! gently pnpm exec vitest run packages/core/src/schema.test.ts -t "committed schema file"; then
      echo "verify: if the failure above is the committed schema file, run pnpm schema and commit what it writes." >&2
      return 1
    fi
  fi
  grep -qE '^(apps/studio|examples)/' <<<"$changed" || return 0
  scripts/gate.sh --idle || idle=$?
  if [ "$idle" = 1 ]; then
    echo "verify: a gate runs or waits: the build and the starter tests are left to CI."
    return 0
  fi
  [ "$idle" = 0 ] || return 1
  echo "verify: apps/studio or examples changed: building."
  gently pnpm build || return 1
  grep -q '^examples/' <<<"$changed" || return 0
  mapfile -t tests < <(git grep -lE 'STARTERS|starters\.gen|create\(' -- 'packages/cli/src/*.test.ts')
  [ ${#tests[@]} -gt 0 ] || { echo "verify: no test that creates from a starter was found." >&2; return 1; }
  echo "verify: examples changed: the tests that create from starters."
  pnpm exec vitest run "${tests[@]}"
}
# T2821: the lint of a local run. Biome (about six cores over the whole tree) reads only the files changed against
# origin/main; the rest of package.json's lint line runs as it is. CI and `pnpm lint` itself keep the whole tree. When
# origin/main, its merge base or the lint line's shape cannot be read, the whole of `pnpm lint` runs, and one line says so.
lint() {
  local rest
  rest=$(node -p 'const l = require("./package.json").scripts.lint; l.startsWith("biome check . && ") ? l.slice(17) : ""' 2>/dev/null) || rest=
  if [ -z "$rest" ] || ! git rev-parse -q --verify origin/main > /dev/null 2>&1 || ! git merge-base origin/main HEAD > /dev/null 2>&1; then
    echo "verify: lint on the whole tree (origin/main, its merge base or the lint script could not be read)."
    gently pnpm lint
    return
  fi
  gently pnpm exec biome check --changed --since=origin/main --no-errors-on-unmatched && gently sh -c "$rest"
}
if [ "${1:-}" = --lint ]; then lint && current && changed_checks && exec scripts/mark-verified.sh --lint "$before"; exit 1; fi
# T2821: the unit run starts on a machine not busier than its cores (VERIFY_LOAD_WAIT seconds at most, 600; 0 turns it off; CI does not wait).
. "$(dirname "${BASH_SOURCE[0]}")/load-wait.sh"
wait_for_load verify "${VERIFY_LOAD_WAIT:-600}" VERIFY_LOAD_WAIT
# The unit run says so for as long as it goes, so that a heavy job's turn and gate.sh --idle see it (T2417).
home=${GATE_HOME:-/var/lib/smithable-gate}
[ -n "${GATE_HOME:-}" ] || [ -w "$home" ] || home=$HOME/repos
note=$home/.verify.$$
printf '%s\t%s\n' "${SESSION:-?}" "$PWD" > "$note" 2>/dev/null && trap 'rm -f "$note"' EXIT
# Beside a running or waiting gate, the units take two workers whatever was asked (T1522): a full
# suite beside a gate's browser phase slows both.
args=("$@")
asked=("${args[@]}") # what the caller asked for, before the slow tests' --exclude are added
filters=() skip_units=
if files=$(changed_files); then
  # A file every package's tests read (dependencies, the Vitest or TypeScript config) runs every package.
  # The root package.json counts only when what it installs or runs on changes, not its scripts (T2744).
  root_deps_changed() {
    { git show origin/main:package.json 2>/dev/null || true; } | node -e '
      const k = ["dependencies", "devDependencies", "pnpm", "packageManager", "engines"];
      let a = "";
      process.stdin.on("data", (d) => (a += d)).on("end", () => {
        try {
          const o = JSON.parse(a), n = JSON.parse(require("fs").readFileSync("package.json", "utf8"));
          process.exit(k.some((x) => !require("util").isDeepStrictEqual(o[x], n[x])) ? 0 : 1);
        } catch { process.exit(0); }
      });'
  }
  if grep -qE '^(pnpm-lock\.yaml|pnpm-workspace\.yaml|vitest\.config\.ts|tsconfig[^/]*\.json|scripts/(walk-guard\.mjs|slow-tests\.txt))$' <<<"$files" ||
    { grep -qx 'package\.json' <<<"$files" && root_deps_changed; }; then
    echo "verify: a shared file changed: every package's unit tests."
  else
  mapfile -t filters < <(sed -nE 's#^((packages|apps)/[^/]+)/.*#\1/src/#p' <<<"$files" | sort -u | while read -r d; do [ -d "$d" ] && echo "$d"; done)
  if [ ${#filters[@]} -gt 0 ]; then echo "verify: unit tests of the touched packages only: ${filters[*]}"
  else echo "verify: no package touched: no unit tests."; skip_units=1; fi
  fi
else
  echo "verify: the changed files cannot be listed: every package's unit tests."
fi
if ! scripts/gate.sh --idle; then
  given=("${args[@]}")
  args=()
  for a in "${given[@]}"; do [[ $a == --maxWorkers* ]] || args+=("$a"); done
  args+=(--maxWorkers=2)
  echo "verify: a gate runs or waits: the unit tests take two workers."
fi
# The slow tests (scripts/slow-tests.txt) are left out and named; CI's units job runs them (T1509).
while IFS= read -r line; do
  [[ -z $line || $line == \#* ]] && continue
  args+=(--exclude "${line%%  *}")
  echo "verify: left out (slow; CI runs it): ${line%%  *} - ${line#*  }"
done < scripts/slow-tests.txt
units() { [ -n "$skip_units" ] || pnpm exec vitest run "${args[@]}" "${filters[@]}"; }
if ! { lint && { ! current || scripts/mark-verified.sh --lint "$before" || :; } && gently pnpm build && units; }; then
  echo "verify: a step failed: no marker written." >&2
  exit 1
fi
# Only arguments known to leave the coverage alone (the = forms of workers and reporter, colour) keep the test marker: a name,
# file, shard, directory or project filter runs part of what the marker claims.
for a in "${asked[@]}"; do
  case $a in
    --maxWorkers=* | --minWorkers=* | --reporter=* | --silent | --no-color | --color) ;;
    *)
      echo "verify: the unit run was narrowed or changed by an argument ($a): no test marker written." >&2
      exit 0
      ;;
  esac
done
scripts/mark-verified.sh "$before"
