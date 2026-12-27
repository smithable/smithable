#!/usr/bin/env bash
# One gate at a time on this machine, for every session: runs `pnpm check` from the current
# worktree when its turn comes. Two gates at once saturate the eight cores (smoke tests time
# out) and push memory until Claude Code stops background work.
#   usage (from a worktree): SESSION=<name> TEST_APPS_PORT=… TEST_STUDIO_PORT=… scripts/gate.sh
#          scripts/gate.sh --queue     who is running and who waits, in order
#          scripts/gate.sh --idle      exit 0 when no gate runs or waits and no unit run (scripts/verify.sh) goes, else 1 (for a wait loop)
#          scripts/gate.sh --plan      what a gate would run here
# Any other argument exits 2 at once, without a ticket: a copy too old to know a flag must not
# read it as "run a gate" (T1520).
# Each session has its own ports (its brief says which).
#
# Turns go round the sessions: the session that has had the fewest turns since the queue was
# last empty goes first, then by arrival. So queueing five gates does not hold the others up,
# and does not get a session through sooner either: a gate tests the worktree as it is when its
# turn comes, so several small changes in one worktree cost one gate, not one each. CI's runner
# (SESSION=ci), whose check can hold a release, takes the next turn after the running gate, but
# never twice in a row while a session waits (T2007); since T2449 no job of the workflow runs
# on the machine's runner (docs/ci.md), so that rule and GATE_BASICS_DONE below wait for a run
# that is put back there. A worktree behind main orders the queue
# without that rule, and two gates could each wait for the other: a lock left free for ten
# seconds sends the new rule back to the plain order.
#
# When too many are ahead, it does not wait: it exits 75 and says to let CI run the full check
# instead (the pull request's `full-ci` label; the examples run there as parallel jobs, about six
# minutes, with no queue). "Too many" is more than GATE_AHEAD_MAX gates ahead, the running one
# counted: 1 by default, so with two or more ahead, which is about twenty minutes of waiting.
# Busy alone is not enough (Johan, 2026-10-05). GATE_AHEAD_MAX=99 waits whatever the queue.
#
# GitHub's full check stands for this gate in every case (Johan, 2026-12-13): the pull request's
# full-ci label runs the same plan, apps and Studio's check on GitHub's runners, each step by the
# script this gate runs (T2449; the table in docs/development.md), and its Studio walk decides
# the check (T2637 is fixed). Read that check on the exact head that is merged. A change to
# generated apps' database migrations, sign-in, sessions or access rules carries all-apps too, so
# that every example app runs. A gate here is for when GitHub cannot run (GATE_ALL_APPS=1 for
# what all-apps runs); the pre-push lint and build stay.
#
# The gate runs what the change needs (plan below; Johan, 2026-10-22: speed first): lint, build,
# the units and the site always (a change of test files alone, without GATE_ALL_APPS=1: those
# tests and no site); the example apps and Studio's check by what changed, every app
# unless the change is only Studio's web app, only examples or only the adapter's page patterns;
# the visual matrix (pnpm test:visual, fourteen cases in a browser, three to four minutes) only
# when the kit's templates, the adapter's page patterns or themes, the look editor or the visual
# check itself changed. With nothing changed (CI's run on main) everything runs.
# From those rules scripts/gate-plan.mjs narrows by what the generated code says (the example
# apps whose output changed, a sample when most did); its rows and GATE_* inputs are there.
# CI's full job sets GATE_BASICS_DONE=1 when the hosted job of the same run passed: it has
# linted and run the units on the same commit, so the gate builds and goes on (the site only for
# Studio's check, which reads it). Read only with SESSION=ci; no session's gate skips them.
# "scripts/gate.sh --plan" prints the plan without a ticket or the lock. The exit status is the
# check's, or 75 (too many ahead) or 76 (one of its ports is taken, scripts/gate-ports.mjs). The
# lock is released when the gate ends, however it ends. Just after a boot it first waits for the
# clean-up of /tmp to end.
set -u
# Everything below is one block, so bash has read the whole file before it runs any of it: a
# copy that is replaced while gates run from it (it happened, and six gates died of a syntax
# error) cannot change under them. Replace a copy with mv all the same, never by writing over it.
{
case "$#:${1:-}" in
  0: | 1:--queue | 1:--idle | 1:--plan) ;;
  *) echo "gate.sh: unknown arguments ($*): no gate started. It takes none, or one of --queue, --idle, --plan." >&2; exit 2 ;;
esac
# Night hours, 23:30–07:00 in Mariehamn (Johan, 2026-10-12: a quieter machine at night): a gate
# started then runs itself again, once, on at most four cores at the lowest priority (systemd-run,
# else nice). Only while the file $home/night-cap exists (Johan, 2026-10-18: off for now, since a
# capped gate beside any other load ran out of its one-minute waits; `touch` the file to have the
# quiet nights again, remove it to stop). The runner's own service (SESSION=ci) is capped by its
# timer instead (smithable-runner-cap.timer, enabled and disabled with systemctl). GATE_CLOCK
# (HHMM) stands for the time, for a test.
if [ "${1:-}" != "--queue" ] && [ "${1:-}" != "--idle" ] && [ "${SESSION:-}" != "ci" ] && [ -z "${GATE_NIGHT_CAPPED:-}" ] && [ -e "${GATE_HOME:-/var/lib/smithable-gate}/night-cap" ]; then
  now=$((10#${GATE_CLOCK:-$(TZ=Europe/Mariehamn date +%H%M)}))
  if [ "$now" -ge 2330 ] || [ "$now" -lt 700 ]; then
    export GATE_NIGHT_CAPPED=1
    echo "gate.sh: night hours (23:30–07:00 Mariehamn): this gate runs capped, on four cores at low priority."
    if command -v systemd-run >/dev/null 2>&1 && systemd-run --user --scope --quiet true >/dev/null 2>&1; then
      exec systemd-run --user --scope --quiet -p CPUQuota=400% -p CPUWeight=10 nice -n 19 "$0" "$@"
    fi
    exec nice -n 19 "$0" "$@"
  fi
fi
# The queue is shared by every user who runs gates on the machine: the sessions, and the runner,
# which runs as a user of its own (docs/ci.md). /var/lib/smithable-gate when it is there (a group
# both users are in, setgid), else ~/repos as before. Its files are made group-writable, so each
# user may take the lock, write the note of who runs, and drop the other's finished tickets.
home=${GATE_HOME:-/var/lib/smithable-gate}
[ -n "${GATE_HOME:-}" ] || [ -w "$home" ] || home=$HOME/repos
lock=$home/.gate-lock
queue=$home/.gate-queue
turns=$home/.gate-turns   # the sessions served since the queue was last empty, one a line
session=${SESSION:-?}
umask_was=$(umask)
umask 002
mkdir -p "$queue"
touch "$turns" "$lock"
mkdir -p "$home/.gate-failed"
# The sessions and CI's runner are different users of one group.
chmod g+ws "$home/.gate-failed" 2>/dev/null || true
# Folders the tests, the apps' checks and the lab left under /tmp: dropped once a day old, so a
# machine that runs gates all day does not fill up (the tests now remove their own as they end).
# One that a process still uses is left (scripts/sweep-tmp.sh).
"$(dirname "${BASH_SOURCE[0]}")/sweep-tmp.sh" >/dev/null 2>&1 || true

# The waiting gates in the order of their turns: "<ticket> <session> <worktree>" a line. A
# ticket is "<arrival>.<pid>" and holds "session<TAB>worktree"; one whose process is gone is dropped.
waiting() {
  local t pid who where
  for t in "$queue"/*; do
    [ -e "$t" ] || continue
    pid=${t##*.}
    # Another user's gate is alive too: kill -0 is refused for it, but /proc has it.
    kill -0 "$pid" 2>/dev/null || [ -d "/proc/$pid" ] || { rm -f "$t"; continue; }
    IFS=$'\t' read -r who where < "$t" || continue
    printf '%s\t%s\t%s\n' "${t##*/}" "$who" "$where"
  done | sort -n |
    awk -F'\t' -v served="$(tr '\n' '\t' < "$turns")" -v plain="${plain:-}" '
      BEGIN { m = split(served, had, "\t"); for (i = 1; i <= m; i++) if (had[i] != "") { n[had[i]]++; last = had[i] } }
      { rank = ++n[$2] }
      !plain && $2 == "ci" && last == "ci" { rank += 1000 }
      !plain && $2 == "ci" && last != "ci" && !first++ { rank = 0 }
      { print rank "\t" $0 }' |
    sort -s -n -k1,1 | cut -f2-
}

# Whether a gate holds the lock now. The note of who runs is not proof: a gate that was stopped
# from outside leaves it behind, and it then counted as one ahead for everyone.
running() {
  # The notes go while the probe still holds the lock: a gate that starts now keeps its own.
  if (exec 8>>"$lock"; flock -n 8 && rm -f "$lock.who" "$lock.step"); then
    return 1
  fi
}

# The unit runs now going (scripts/verify.sh keeps a note "$home/.verify.<pid>" while it runs): one line
# "<session><TAB><worktree>" each. A note whose run is gone is dropped (T2417).
# GATE_VERIFY_PROC names a fixture directory for the tests.
verifying() {
  local t pid who where
  for t in "$home"/.verify.*; do
    [ -e "$t" ] || continue
    pid=${t##*.}
    if [[ $pid =~ ^[0-9]+$ ]] && tr '\0' ' ' 2>/dev/null < "${GATE_VERIFY_PROC:-/proc}/$pid/cmdline" | grep -q 'verify\.sh'; then
      IFS=$'\t' read -r who where < "$t" || continue
      printf '%s\t%s\n' "$who" "$where"
    else
      rm -f "$t" 2>/dev/null
    fi
  done
}

# What the change touches, against main: committed on the branch, uncommitted, and new files
# (GATE_CHANGED, newline-separated, stands in for a test of the plan).
changes() {
  if [ -n "${GATE_CHANGED:-}" ]; then printf '%s\n' "$GATE_CHANGED"; return; fi
  local base tracked untracked
  # Half a list could plan too little: when the branch's own changes cannot be read, say nothing,
  # which plans everything.
  base=$(git merge-base HEAD origin/main 2>/dev/null) || return 0
  tracked=$(git diff --name-only --no-renames "$base" 2>/dev/null) || return 0
  untracked=$(git ls-files --others --exclude-standard 2>/dev/null) || return 0
  printf '%s\n' "$tracked" "$untracked" | sed '/^$/d' | sort -u
}

# Which suites a change needs (Johan, 2026-10-22: speed first, nothing tested for nothing). Lint,
# build, the units and the site always run; this says which example apps and whether Studio's
# check, and whether the visual matrix: "apps=<all|none|name…> studio=<yes|no> visual=<yes|no>
# why=<reason>". Everything, unless the change is only Studio's web app (its checks never load
# it), only examples (those examples; Studio's check too when the CRM, its starter, is among
# them), or only the adapter's page patterns (the examples whose spec has a page of that kind,
# and the CRM for Studio). The visual matrix runs when what it looks at changed: the kit's
# templates, the adapter's page patterns and themes, the look editor, or its own scripts; and
# when nothing changed. Plain documents decide nothing.
plan_today() {
  local changed=$1 rest apps studio visual kinds k list
  rest=$(printf '%s\n' "$changed" | grep -vE '^(docs/|[^/]*\.md$|$)' || true)
  visual=no
  if [ -z "$rest" ] || printf '%s\n' "$rest" | grep -qE '^(packages/adapter-tanstack/(templates/|src/pages/|src/themes\.ts$)|packages/look-editor/|scripts/(test-visual|visual-[a-z]+-checks)\.mjs$)'; then
    visual=yes
  fi
  if [ -z "$rest" ]; then echo "apps=all studio=yes visual=yes why=a gate asked for, nothing but documents changed"; return; fi
  if ! printf '%s\n' "$rest" | grep -qvE '^(apps/studio/|scripts/test-studio\.mjs$)'; then
    echo "apps=none studio=yes visual=$visual why=only Studio's web app changed"; return
  fi
  if ! printf '%s\n' "$rest" | grep -qvE '^scripts/test-apps[^/]*\.mjs$'; then
    echo "apps=all studio=no visual=$visual why=only the example apps' check changed"; return
  fi
  if ! printf '%s\n' "$rest" | grep -qvE '^examples/[^/]+/'; then
    apps=$(printf '%s\n' "$rest" | sed -nE 's#^examples/([^/]+)/.*#\1#p' | sort -u | tr '\n' ' ')
    studio=no; printf '%s\n' $apps | grep -qx crm && studio=yes
    echo "apps=${apps% } studio=$studio visual=$visual why=only examples changed"; return
  fi
  if ! printf '%s\n' "$rest" | grep -qvE '^packages/adapter-tanstack/src/pages/[a-z-]+(\.test)?\.ts$'; then
    kinds=$(printf '%s\n' "$rest" | sed -nE 's#^packages/adapter-tanstack/src/pages/([a-z-]+)(\.test)?\.ts$#\1#p' | sort -u)
    list=crm
    for k in $kinds; do
      case $k in
        index|list|record|data) echo "apps=all studio=yes visual=$visual why=a page file every app shares changed ($k)"; return ;;
      esac
      list="$list $(grep -lE "^[[:space:]]+$k:" examples/*/smithable.yml 2>/dev/null | sed -E 's#examples/([^/]+)/.*#\1#' | tr '\n' ' ')"
    done
    apps=$(printf '%s\n' $list | sort -u | tr '\n' ' ')
    echo "apps=${apps% } studio=yes visual=$visual why=only page patterns changed ($(echo $kinds | tr '\n' ' '))"; return
  fi
  echo "apps=all studio=yes visual=$visual why=the change reaches every app"
}

# The plan: today's rules above, narrowed or widened by scripts/gate-plan.mjs. The apps that
# failed in this branch's last run stay in a narrowed plan; sessions and CI's runner share the
# folder, so a run in either counts. With --check-snapshot (--plan) it stops, exit 3, rather
# than plan from a snapshot the units have not passed on. A planner that fails runs everything.
plan() {
  local changed today status
  changed=$(changes)
  today=$(plan_today "$changed")
  GATE_CHANGED=$changed node scripts/gate-plan.mjs "$@" "$today" && return
  status=$?
  [ "$status" -ne 3 ] || return 3
  echo "apps=all studio=yes visual=yes why=every app: the planner failed"
}

basics_done=no
[ "${GATE_BASICS_DONE:-}" != 1 ] || [ "${SESSION:-}" != ci ] || basics_done=yes
skipped="lint and the units are skipped: the hosted job ran them on this commit."

# This branch's note of the apps that failed (scripts/test-apps-parallel.mjs writes it).
branch=${GATE_BRANCH:-$(git branch --show-current 2>/dev/null || true)}
failed_file=
[ -z "$branch" ] || failed_file=$home/.gate-failed/$(printf '%s' "$branch" | tr -c 'A-Za-z0-9._-' '_')
export GATE_FAILED_FILE=$failed_file

if [ "${1:-}" = --plan ]; then
  plan --check-snapshot || exit
  [ "$basics_done" = no ] || echo "$skipped"
  exit 0
fi

# For a loop that waits for a quiet machine: --queue's "running: nothing" reads as busy to a grep
# for "running" (a three-hour wait on an empty queue, 2026-11-25), so the answer is the exit status.
if [ "${1:-}" = --idle ]; then
  # The queue first: a gate takes the lock before its ticket goes, so it is seen in one or the other.
  if [ -n "$(waiting)" ] || running; then exit 1; fi
  # A unit run (scripts/verify.sh) loads the machine like a gate does (T2417); its own check asks for the gates alone.
  if [ -z "${GATE_IDLE_GATES_ONLY:-}" ] && [ -n "$(verifying)" ]; then exit 1; fi
  exit 0
fi

if [ "${1:-}" = --queue ]; then
  echo "running: $(running && cat "$lock.who" 2>/dev/null || echo nothing)"
  waiting | awk -F'\t' '{ print "waiting " NR ": " $2 " in " $3 }'
  verifying | awk -F'\t' '{ print "unit run: " $1 " in " $2 }'
  exit 0
fi

# A format error found after a heavy run costs the run again (T1780): before a place in the queue
# is taken, for a gate or a GATE_RUN job alike, biome reads the files this worktree changed against
# main (seconds, not the whole of pnpm lint). CI's runner lints by itself; a folder without biome
# has nothing to read.
lint_changed() (
  cd "$(git rev-parse --show-toplevel 2>/dev/null)" 2>/dev/null || exit 0
  [ -e biome.json ] && [ -x node_modules/.bin/biome ] || exit 0
  base=$(git merge-base HEAD origin/main 2>/dev/null) || exit 0
  { git diff -z --name-only --diff-filter=d "$base"; git ls-files -z --others --exclude-standard; } |
    xargs -0 -r node_modules/.bin/biome check --diagnostic-level=error --files-ignore-unknown=true --no-errors-on-unmatched 2>&1
)
if [ "$session" != ci ] && ! found=$(lint_changed); then
  printf '%s\n' "$found" | tail -n 30 >&2
  echo "gate.sh: biome finds errors in the files changed here, so nothing was queued or run: run pnpm fix, then pnpm lint." >&2
  exit 77
fi

# The worktree is this gate's from here until it ends: queued or running, it tests the files as they
# are when its turn comes (scripts/worktree-busy.sh, T1947).
busy_lib="$(dirname "$0")/worktree-busy.sh"
if [ -r "$busy_lib" ]; then . "$busy_lib"; else busy_mark() { :; }; busy_unmark() { :; }; fi
arrived=$(date +%s)
ticket="$queue/$(date +%s%N).$$"
printf '%s\t%s\n' "$session" "$(pwd)" > "$ticket"
trap 'rm -f "$ticket"; busy_unmark' EXIT
busy_mark "gate.sh (session $session)"

# How many gates are ahead of this one: those whose turn comes first, and the one running.
ahead=$(waiting | awk -F'\t' -v me="${ticket##*/}" '$1 == me { exit } { n++ } END { print n + 0 }')
running && ahead=$((ahead + 1))
if [ "$ahead" -gt "${GATE_AHEAD_MAX:-1}" ]; then
  cat >&2 <<MSG
gate.sh: $ahead gates are ahead (about $((ahead * 9)) minutes), so this one does not wait.
Let CI run the full check instead: run scripts/verify.sh here (lint and the build among its steps; no
lock needed; refused beside a heavy job or Studio's walk: run it when that ends), commit, push, and
open the pull request with the label full-ci
(node scripts/open-pr.mjs --label full-ci …, or gh pr edit <pr> --add-label full-ci once it is open); a change to generated
apps' migrations, sign-in, sessions or access rules takes the label all-apps as well.
scripts/merge-green.sh merges it when every job of that check has passed on the exact head; a red
Studio walk fails the check. To wait here anyway: GATE_AHEAD_MAX=99 scripts/gate.sh (with
GATE_ALL_APPS=1 again if this gate had it)
MSG
  exit 75
fi
exec 9>"$lock"
said=
free=0
plain=
until [ "$(waiting | head -1 | cut -f1)" = "${ticket##*/}" ] && flock -n 9; do
  if [ -z "$said" ]; then
    echo "gate.sh: waiting for a turn (running: $(cat "$lock.who" 2>/dev/null || echo another gate); $(waiting | wc -l) waiting, this one included)." >&2
    said=1
  fi
  if running; then
    free=0 plain=
  else
    free=$((free + 1))
    [ "$free" -lt 5 ] || plain=1
  fi
  sleep 2
done
rm -f "$ticket"
started=$(date +%s)
# Its ports first, in its turn (T1317): a Studio or vite left by a check that crashed holds one,
# and the gate would fail on it twenty minutes in. Exit 76, naming the process holding each. When
# the ports cannot be read at all, it says so and runs unchecked.
if [ -z "${GATE_RUN:-}" ]; then
  node scripts/gate-ports.mjs; ports=$?
  [ "$ports" -ne 1 ] || exit 76
  [ "$ports" -eq 0 ] || echo "gate.sh: its ports were not checked (gate-ports exit $ports); running all the same." >&2
fi
# Nobody was running or waiting: the count of turns starts again.
[ -n "$said" ] || : > "$turns"
echo "$session" >> "$turns"
echo "$session in $(pwd) since $(date +%H:%M)" > "$lock.who"
umask "$umask_was"

# A job of its own (GATE_RUN: a Studio, a walk, a benchmark) waits for the unit runs now going, as for a
# gate: a unit run beside it loads the machine and cost two walks (T2417). Half an hour at most (GATE_VERIFY_MAX).
if [ -n "${GATE_RUN:-}" ]; then
  verify_wait=$SECONDS
  verify_said=
  while unit_runs=$(verifying); [ -n "$unit_runs" ] && [ $((SECONDS - verify_wait)) -lt "${GATE_VERIFY_MAX:-1800}" ]; do
    if [ -z "$verify_said" ]; then
      echo "gate.sh: waiting for a unit run to end ($(printf '%s\n' "$unit_runs" | tr '\t\n' ' ' | cut -c1-120))."
      verify_said=1
    fi
    sleep 2
  done
fi

# Right after a boot, systemd's clean-up of /tmp runs for some minutes and takes folders a check is
# using (T1812): a gate whose turn has come waits it out, half an hour at most (GATE_SWEEP_MAX).
boot_wait=$SECONDS
swept=
while [ "$(timeout 10 systemctl is-active systemd-tmpfiles-setup.service 2>/dev/null)" = activating ] && [ $((SECONDS - boot_wait)) -lt "${GATE_SWEEP_MAX:-1800}" ]; do
  [ -n "$swept" ] || echo "gate.sh: waiting for the boot's clean-up of /tmp (systemd-tmpfiles-setup) to end."
  swept=1
  sleep "${GATE_SWEEP_EVERY:-10}"
done

# T2817: the checks start on a machine that is not busier than its cores. Three gates on 2026-12-10 failed only on
# app and Studio start-up timeouts at a load near 14 on 8 cores. The gate reads the first figure of /proc/loadavg
# (GATE_LOADAVG names another file, for the tests) every GATE_LOAD_POLL seconds (10) while it is at or above the
# cores, for GATE_LOAD_WAIT seconds at most (900; 0 turns the wait off), then goes on as before:
# TEST_PATIENCE below is set from the load at that moment.
# A job of its own (GATE_RUN) waits a minute at most (T4792): it holds the turn meanwhile, and on 2026-12-22 such
# jobs held it for 143 minutes, most of them to run for less than two. One that is long and sensitive to load,
# such as Studio's whole walk, asks for more with GATE_LOAD_WAIT.
. "$(dirname "${BASH_SOURCE[0]}")/load-wait.sh"
load_wait=900
[ -z "${GATE_RUN:-}" ] || load_wait=60
wait_for_load gate.sh "${GATE_LOAD_WAIT:-$load_wait}" GATE_LOAD_WAIT

# How patient the checks are: their waits (a minute for a page in Studio's check, the apps'
# health) are multiplied by TEST_PATIENCE, set here unless given: 2 as a rule, since the gate's
# own checks load the machine whatever it was doing at the start (CI's run with patience 1 ran
# out of a thirty-second wait on a quiet start), 3 when the load is already above the cores. A
# slow answer under load is then not read as a failure (Johan, 2026-10-18).
if [ -z "${TEST_PATIENCE:-}" ]; then
  load=$(cut -d' ' -f1 "${GATE_LOADAVG:-/proc/loadavg}" 2>/dev/null || echo 0); cores=$(nproc 2>/dev/null || echo 8)
  TEST_PATIENCE=$(awk -v l="$load" -v c="$cores" -v n="${GATE_NIGHT_CAPPED:-}" 'BEGIN { p = (l < c) ? 2 : 3; print p }')
  export TEST_PATIENCE
  echo "gate.sh: load $load on $cores cores: the checks wait ${TEST_PATIENCE} times as long (TEST_PATIENCE=$TEST_PATIENCE)."
fi

# A local gate runs three example apps at once, not half the cores: four put the load at 9 to 14
# with nothing else running, so any job beside it failed on time limits (T3219). Given, the
# variable wins; CI's session keeps its own count.
if [ "${SESSION:-}" != ci ] && [ -z "${TEST_APPS_CONCURRENCY:-}" ]; then
  export TEST_APPS_CONCURRENCY=3
fi

# While the checks run, every minute (GATE_LOAD_EVERY seconds), the load and the five busiest
# processes go into the log (T1522): a check that fails under load then shows whose work loaded the
# machine. Each row has the process, its user, its command's name and the last folder of its working
# directory, never its arguments (CI's log is public). A process of another user shows no folder.
# The sampler ends with the gate, or on its next turn when the gate was killed.
# It does not get the lock (9>&-): a child it leaves behind would hold the lock past the gate (T1836).
busiest() {
  top -b -n 2 -d 1 -o %CPU -w 250 2>/dev/null | awk '/^top -/ { f++ } f == 2 && $1 ~ /^[0-9]+$/ { print $1, $9 }' |
    head -5 | while read -r pid cpu; do
      dir=$(readlink "/proc/$pid/cwd" 2>/dev/null) || dir=-
      [ "$dir" != / ] || dir=root
      echo "  $pid $cpu% $(stat -c %U "/proc/$pid" 2>/dev/null) $(ps -o comm= -p "$pid" 2>/dev/null) in ${dir##*/}"
    done
}
# Beside them, how long work stalled for want of a cpu, the disk or memory in the last minute
# (Linux's pressure figures, percent: some task stalled / all tasks stalled), where there are any.
pressure() {
  local what line=
  for what in cpu io memory; do
    [ -r "/proc/pressure/$what" ] || continue
    line="$line $what $(awk '{ split($3, a, "="); printf "%s%s", sep, a[2]; sep = "/" }' "/proc/pressure/$what" 2>/dev/null)"
  done
  [ -z "$line" ] || echo "gate.sh: $(date +%H:%M) pressure, last minute:$line"
}
( while sleep "${GATE_LOAD_EVERY:-60}" && kill -0 $$ 2>/dev/null; do
    pressure
    echo "gate.sh: $(date +%H:%M) load $(cut -d' ' -f1-3 /proc/loadavg); busiest:"
    busiest
  done ) 9>&- 2>/dev/null &
sampler=$!

# Where the time went, one line at the end of the log (T1801): the wait for a turn, each step that
# ran (a failed one too) and the plan.
times="queued $((started - arrived))s"
timed() {
  local name=$1 from status
  shift
  from=$(date +%s)
  # The step that runs now, beside the lock, for who may not start work beside some of them (T1817).
  # Removed first: another user's file is not writable, the folder is.
  rm -f "$lock.step"
  (umask 002; echo "$name" > "$lock.step")
  "$@"
  status=$?
  rm -f "$lock.step"
  times="$times, $name $(($(date +%s) - from))s"
  return $status
}
p=

# The plan, then the run. GATE_RUN runs another command in the gate's turn instead (the weekly long run of the properties, ci.md).
# A gate that passes marks its tree for the pre-push hook (scripts/mark-verified.sh); GATE_RUN does not.
[ -n "${GATE_RUN:-}" ] || before=$(scripts/mark-verified.sh --tree)
# What runs in this turn may run beside its own lock (scripts/walk-guard.mjs).
export GATE_OWN=1
if [ -n "${GATE_RUN:-}" ]; then
  echo "gate.sh: running $GATE_RUN in the gate's turn."
  timed job bash -c "$GATE_RUN"
else
  planned() {
    p=$(plan) || return 1
    apps=${p#apps=}; apps=${apps%% studio=*}
    studio=${p#*studio=}; studio=${studio%% visual=*}
    visual=${p#*visual=}; visual=${visual%% why=*}
    echo "gate.sh: ${p#*why=}: apps $apps, Studio's check $studio, the visual matrix $visual."
  }
  # Planned after the units: they write snapshot entries that are new, and the plan reads them.
  # With CI's hosted job standing for them, the committed snapshot has already passed there.
  # A change of test files alone runs those tests, and no site (T2013).
  alone=no
  if [ "${GATE_ALL_APPS:-}" != 1 ] &&
    files=$(GATE_CHANGED=$(changes) node scripts/gate-plan.mjs --tests-alone); then alone=yes; fi
  units() {
    # The gate's units step is the one local full run: scripts/test.mjs refuses any other (T2744).
    if [ "$alone" = no ]; then SMITHABLE_FULL_UNITS=1 pnpm test; return; fi
    [ -n "$files" ] || return 0
    local list
    mapfile -t list <<<"$files"
    pnpm exec vitest run "${list[@]}"
  }
  basics() {
    if [ "$basics_done" = no ]; then
      timed lint pnpm lint && timed build pnpm build && timed units units &&
        { [ "$alone" = yes ] || timed site pnpm site; } && planned
    else
      echo "gate.sh: $skipped"
      planned &&
      timed build pnpm build && { [ "$studio" = no ] || timed site pnpm site; }
    fi
  }
  # The versions an app's install pulls in, read against their release times (T2118): only when
  # the adapter changed, which is where a pin or a template's dependency comes from.
  lockage() {
    changes | grep -q '^packages/adapter-tanstack/' || return 0
    timed lockage scripts/typecheck-app.sh --lock-only
  }
  basics && lockage &&
    case $apps in
      all) timed apps pnpm test:apps ;;
      none) true ;;
      *) timed apps node scripts/test-apps-parallel.mjs $apps ;;
    esac &&
    { [ "$studio" = no ] || { timed studio pnpm test:studio && timed release-review pnpm test:release-review; }; } &&
    { [ "$visual" = no ] || timed visual pnpm test:visual; }
fi
status=$?
pkill -P "$sampler" 2>/dev/null; kill "$sampler" 2>/dev/null; wait "$sampler" 2>/dev/null
if [ $status -eq 0 ] && [ -z "${GATE_RUN:-}" ]; then scripts/mark-verified.sh --gate "$before" || true; fi
if [ -n "$p" ]; then
  row=${p#*why=}
  case $row in row\ *) row="${row%%:*}: " ;; *) row= ;; esac
  times="$times; plan: $row${p%% why=*}"
fi
echo "gate.sh: times: $times; $(($(date +%s) - started))s run, exit $status."
rm -f "$lock.who" "$lock.step"
exit $status
}
