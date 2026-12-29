#!/usr/bin/env bash
# Merges a pull request only when every check has passed. It waits for the checks and then merges
# by itself, at once. It never arms GitHub's auto-merge, which would go by a check from before a
# label ordered a full run (T4643), and takes off one it finds armed. It refuses a red check, conflicts, or no checks at
# all. Where a repository's branch protection asks for a pull request to
# be up to date with main (this one's no longer does: main's twice-daily full check is where two
# changes that only clash together show), it brings one that is behind up to date first, and
# goes round again when another merge put it behind while it waited. Branch protection requires the
# `check` job, but an administrator's merge passes it by, so this script is the gate for Claude
# sessions, which are allowed to run it and nothing else that merges.
# A pull request of plain documents alone has no check: the CI workflow starts no run for the
# paths it lists between its "plain docs" markers (design notes, benchmark reports, the Markdown
# at the root), since no job reads them. The script takes that list from main, never from the
# pull request, and when every changed file is on it, none that a page of the site links to is
# removed, and the commits hold no secret (Gitleaks, as CI runs it; needs Docker), it merges the
# pull request itself, as the administrator. Anything else waits for its check as before.
# Conflicts only in generated files (the embedded templates *.gen.ts, Vitest snapshots) and in the
# kit's size numbers (T5778, scripts/kit-size-merge.mjs) it
# resolves itself when it runs in the pull request's own worktree, clean: those are build outputs,
# and two branches that touch the kit clash in them every time (#448 was rebased three times in a
# day for them, 2026-10-08). It merges main into the branch taking main's side of each, runs the
# build (which regenerates the embedded files) and the snapshot's tests with -u, commits the merge
# "Merged main: generated files refreshed" and pushes plainly (no session force-pushes; a rebase
# that finished left REBASE_HEAD behind and was taken for unfinished, #1369 on 2026-11-24), then
# waits for the new head's checks like any other; CI's units catch a stale snapshot. Any other
# conflict is refused: merge main into it by hand. A refreshed split snapshot requires a new read.
# The lock ~/repos/.merge-lock (or $MERGE_LOCK), shared with every session and smithable-cloud's
# merge-green, is held only while this script changes something: the plain documents' scan and
# merge, the merge of a change of the dependencies, the merge of main for generated files and its
# push, bringing a pull request up to date. Waiting
# for checks holds nothing (a full check queued on the one runner held it for an hour,
# 2026-10-11). The lock names the pull request,
# repository, session and time; one untouched for 60 minutes is taken as stale. SESSION names
# the caller.
# A change that is not plain documents is merged only when a second reviewer has read its exact head: the reader's script
# leaves one line per read in ${SMITHABLE_READS:-~/.local/state/smithable-reads}/<owner>__<name>/<head sha> (T2231). There is
# no override; with none, the run is refused and says how to get a read. A head put on the branch meanwhile (a push, or
# main merged in) is refused and needs its own read; the merge is asked for the read head only (--match-head-commit). The record is kept by the reader, never by the author.
# Each read says what it found (T2372): a head is merged only when some line carries a verdict (or is older than the
# time in verdict-since beside the records, written when verdicts began) and every medium, high or
# reject has the author's own `weighed` line naming it and why it is not applied (read-record.sh --weighed). A later
# clean read does not clear one.
# CI does not run again when main moves, so two changes of the dependencies can together put a package in a server that
# neither did alone (T4712): a pull request that changes the lockfile or the stack's pins is merged only when neither
# file has changed on main since the commit the branch last had from it. Merge main in and let CI run again.
# A pull request in the wide lane (docs/ci.md) has only the short checks before the merge: `check` stands for those, and the
# merge is refused when the lane has closed since, or when no reader of that head has recorded that a revert takes the
# whole change back.
# While main is broken only its mend merges, plain documents too, and a pull request whose files main has changed since
# its green run was built brings main in first (T5511, scripts/main-state.mjs).
# With the files that nearly every wide change rewrites, one change at a time is on its way (T5984): who has the turn is
# kept by a script outside the repository, and a change without it is refused.
# Usage: scripts/merge-green.sh <pr-number> [--repo owner/name] [--deferred-review DR<number>]
# or with [--head <full sha>]: that commit is merged or nothing. Another head is refused at the start and before the
# merge, plain documents too, and a branch in conflict or behind main is refused instead of brought up to date.
set -euo pipefail
usage() { echo "usage: merge-green.sh <pr-number> [--repo owner/name] [--head <full sha>] [--deferred-review DR<number>]" >&2; exit 2; }
pr="${1:-}"
[[ $pr =~ ^[1-9][0-9]*$ ]] || usage
shift
repo=()
deferred=
want=
while (($#)); do
  case $1 in
    --repo) [[ ${#repo[@]} -eq 0 && ${2:-} =~ ^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$ ]] || usage; repo=(--repo "$2") ;;
    --deferred-review) [[ -z $deferred && ${2:-} =~ ^DR[1-9][0-9]*$ ]] || usage; deferred=$2 ;;
    --head) [[ -z $want && ${2:-} =~ ^[0-9a-f]{40}$ ]] || usage; want=$2 ;;
    *) usage ;;
  esac
  shift 2
done
if [[ -n $deferred ]]; then
  echo "Not merging #$pr: deferred review requires an enforced base commit. Obtain the required independent review." >&2
  exit 1
fi
state=$(gh pr view "$pr" "${repo[@]}" --json state,isDraft,mergeable -q '"\(.state) \(.isDraft) \(.mergeable)"')
case "$state" in
  "OPEN false "*) ;;
  *) echo "Not merging #$pr: state, draft, mergeable = $state"; exit 1 ;;
esac
lock="${MERGE_LOCK:-$HOME/repos/.merge-lock}"
nwo="${repo[1]:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
me="#$pr $nwo ${SESSION:-session $PPID} $(date -u +%FT%TZ) pid $$@$(hostname)"
refresher=""
# The refresher stops first, but a touch it had already started may still run after the lock is
# removed; it never makes the file (-c), since an empty lock names nobody's pid and every other
# merge would wait an hour for it to go stale (T1710).
release() {
  if [ -n "$refresher" ]; then { pkill -P "$refresher"; kill "$refresher"; wait "$refresher"; } 2>/dev/null || true; fi
  if [ "$(cat "$lock" 2>/dev/null)" = "$me" ]; then rm -f "$lock"; fi
}
# A run that is stopped leaves nothing armed: GitHub would otherwise merge at green with nobody
# asking (cloud #625, 2026-11-25).
watcher=""
counted=
rules=
sensitive_dir=
on_exit() {
  # A second signal, here, would cut the release short.
  trap '' INT TERM HUP
  if [ -n "$watcher" ]; then kill "$watcher" 2>/dev/null || true; fi
  busy_unmark
  release
  rm -f -- ${counted:+"$counted"}
  rm -f -- ${rules:+"$rules"}
  if [ -n "$sensitive_dir" ]; then rm -rf -- "$sensitive_dir"; fi
}
trap on_exit EXIT
# Stopped by a signal, the script still releases the lock (bash runs the EXIT trap only on exit).
trap 'exit 130' INT TERM HUP
# The pull request's worktree is this run's while it waits: no commit or new branch there
# (scripts/worktree-busy.sh, T1947; .githooks/reference-transaction refuses them).
busy_lib="$(dirname "$0")/worktree-busy.sh"
if [ -r "$busy_lib" ]; then . "$busy_lib"; else busy_mark() { :; }; busy_unmark() { :; }; busy_holder() { return 1; }; fi
# Only in the pull request's own worktree: run from another, it changes nothing there.
here=$(git branch --show-current 2>/dev/null || true)
if [ ${#repo[@]} -eq 0 ] && [ -n "$here" ] && [ "$(gh pr view "$pr" --json headRefName -q .headRefName 2>/dev/null || true)" = "$here" ]; then
  busy_mark "merge-green.sh #$pr (session ${SESSION:-?})"
fi
take_lock() {
waited=0
until (set -o noclobber; echo "$me" > "$lock") 2>/dev/null; do
  # A holder refreshes the lock every minute, so one untouched for an hour was left behind; and
  # one whose process on this machine is gone is stale at once.
  # One let go since the try above cannot be read, which is no failure: the next try takes it.
  holder=$(sed -n 's/.* pid \([0-9]*\)@\(.*\)$/\1 \2/p' "$lock" 2>/dev/null) || true
  if [ -n "$(find "$lock" -mmin +60 2>/dev/null)" ] \
    || { [ "${holder#* }" = "$(hostname)" ] && ! kill -0 "${holder%% *}" 2>/dev/null; }; then
    echo "Taking over a stale lock: $(cat "$lock" 2>/dev/null)"
    rm -f "$lock"
    continue
  fi
  [ $((waited % 60)) = 0 ] && echo "Waiting for the merge lock, held by $(cat "$lock" 2>/dev/null)"
  sleep 10
  waited=$((waited + 10))
done
# Its sleep, stopped at the release, would otherwise print "Terminated" after the outcome.
( while sleep 60; do touch -c "$lock"; done ) 2>/dev/null &
refresher=$!
}
drop_lock() {
  release
  refresher=""
}
# Whether the current head has checks (check runs or commit statuses), asked by its commit: just
# after the branch is updated, `gh pr checks` could still list the old head's, so the wait ended
# at once and the check after it, finding none yet for the new head, refused (cloud #587,
# 2026-11-24). A failed lookup counts as none: the wait goes on, then refuses.
has_checks() {
  local sha runs statuses
  sha=$(head_sha 2>/dev/null) || return 1
  runs=$(gh api "repos/$nwo/commits/$sha/check-runs" -q .total_count 2>/dev/null || true)
  statuses=$(gh api "repos/$nwo/commits/$sha/status" -q .total_count 2>/dev/null || true)
  [ $((${runs:-0} + ${statuses:-0})) -gt 0 ] 2>/dev/null
}
reads="${SMITHABLE_READS:-$HOME/.local/state/smithable-reads}/${nwo//\//__}"
has_read() { [ -n "$1" ] && [ -f "$reads/$1" ] && [ -s "$reads/$1" ]; }
head_sha() { gh pr view "$pr" "${repo[@]}" --json headRefOid -q .headRefOid; }
merged() { [ "$(gh pr view "$pr" "${repo[@]}" --json state -q .state)" = MERGED ]; }
# The branch is deleted by GitHub's own "delete head branches" setting, which retargets the pull
# requests based on it to this one's base. gh's --delete-branch deleted it through the API instead,
# and GitHub closed the pull requests stacked on it (#1299, 2026-11-21). Any still based on it after
# the merge are retargeted here, in case the setting is off or GitHub has not got to them yet.
# The merge is done by then, so nothing here fails the script.
retarget_stacked() {
  local refs head base n
  refs=$(gh pr view "$pr" "${repo[@]}" --json headRefName,baseRefName,isCrossRepository -q '"\(.isCrossRepository) \(.headRefName) \(.baseRefName)"') || {
    echo "Could not read #$pr's branches: check by hand for pull requests based on its branch."; return 0; }
  # A fork's branch of the same name is not this repository's: nothing here is based on it.
  [ "${refs%% *}" = false ] || return 0
  refs=${refs#* } head=${refs% *} base=${refs#* }
  for n in $(gh pr list "${repo[@]}" --base "$head" --state open --limit 500 --json number -q '.[].number' || echo "Could not list the pull requests based on $head: check them by hand." >&2); do
    if gh pr edit "$n" "${repo[@]}" --base "$base" >/dev/null; then echo "Retargeted #$n from $head to $base."
    else echo "Could not retarget #$n, which is based on $head: set its base to $base by hand."; fi
  done
}
# A pull request labelled `release-fix` starts main's full check once it is merged (ci.yml's own
# workflow_dispatch, with this session's own gh login: no new token or permission), so a fix the
# release waits for is checked at once instead of at the next scheduled run, which then skips a
# head that already has a green or running full check. Nothing else starts it. A failure to start
# it fails nothing: the merge is done.
start_full() {
  local info
  info=$(gh pr view "$pr" "${repo[@]}" --json baseRefName,labels -q '.baseRefName, .labels[].name') || {
    echo "Could not read #$pr's labels: if it carries release-fix, start ci.yml on main by hand (Run workflow)."; return 0; }
  # One name per line: a label is matched whole, so "defer release-fix" is not release-fix.
  printf '%s\n' "$info" | tail -n +2 | grep -xF release-fix >/dev/null || return 0
  # A fix merged into another branch is not on main: nothing to check there.
  [ "$(printf '%s\n' "$info" | head -n 1)" = main ] || { echo "#$pr carries release-fix but was merged into $(printf '%s\n' "$info" | head -n 1), not main: no full check started."; return 0; }
  if gh workflow run ci.yml "${repo[@]}" --ref main >/dev/null; then echo "Started main's full check (label release-fix)."
  else echo "Could not start main's full check: run ci.yml on main by hand (Run workflow)."; fi
}
# The merge is kept on its tasks, with the models that wrote it and who read it (T3449), by a script outside the
# repository. The merge is done: without that script nothing is kept, and a failure is a line and no more. One that hangs is ended, with KILL when it ignores TERM.
record_merge() {
  local script=${RECORD_MERGE:-$HOME/repos/.session-scripts/record-merge.mjs}
  [ -x "$script" ] || return 0
  timeout -k 5 "${RECORD_MERGE_SECONDS:-180}" "$script" "$nwo" "$pr" 2>&1 || echo "#$pr: the merge is not recorded on its task; run $script $nwo $pr"
}
after_merge() { retarget_stacked; start_full; record_merge; }
# A merge is reported only for the head that was read: somebody else can have merged another (T2240).
done_merged() {
  # Once merged, the branch can be deleted. The REST pull record retains its head SHA.
  local now; now=$(gh api "repos/$nwo/pulls/$pr" --jq 'select(.merged == true) | .head.sha // empty' 2>/dev/null) || now=""
  { [ -n "$now" ] && [ "$now" = "$read_head" ]; } || { after_merge; refuse "it is merged, but with head ${now:-(unknown)}; the read covered $read_head. Check what was merged."; }
  echo "Merged #$pr."; after_merge; exit 0
}
# GitHub can go on calling a pull request open after its merge is on the base branch: a new round then took the merged
# head for one in conflict, merged main into it and pushed that (T4864). So the base branch itself is asked whether it
# holds the read head, before another round and before the branch is changed; with "or-refuse", as before a change, no
# answer refuses: a branch is changed only when it is known not to be merged.
landed_unsaid() {
  local base status now
  for _ in 1 2 3; do
    status=""
    base=$(gh pr view "$pr" "${repo[@]}" --json baseRefName -q .baseRefName 2>/dev/null) && [ -n "$base" ] &&
      status=$(gh api "repos/$nwo/compare/$base...$read_head" --jq .status 2>/dev/null) || status=""
    case "$status" in
      ahead|diverged) return 0 ;;
      identical|behind) break ;;
    esac
    status=""
    sleep 5
  done
  if [ -z "$status" ]; then
    [ "${1:-}" != or-refuse ] || refuse "GitHub does not say whether its base branch holds head $read_head already, so the branch is not changed. Merge again."
    return 0
  fi
  merged && done_merged
  # Only the head that was read is merged: a push since, or a head that cannot be read, is no success.
  now=$(head_sha 2>/dev/null) || now=""
  [ -n "$now" ] && [ "$now" = "$read_head" ] || refuse "$base holds head $read_head, which was read, but the pull request's head is now ${now:-(unknown)}: look at what is merged."
  echo "Merged #$pr: $base holds its head $read_head, though GitHub does not call it merged. Look at it, and close it by hand if it stays open."
  after_merge; exit 0
}
refuse() {
  gh pr merge "$pr" "${repo[@]}" --disable-auto >/dev/null 2>&1 || true
  echo "Not merging #$pr: $1"
  exit 1
}
# Whether it has the turn on the files that one change at a time may be on its way with (T5984). As with the record of
# merges, the script is the maintainers' own: without it nothing is asked. One that gives no answer refuses.
my_turn() {
  local script=${MERGE_TURN:-$HOME/repos/.session-scripts/merge-queue.sh} why
  [ -x "$script" ] || return 0
  why=$(timeout -k 5 180 "$script" turn may "$nwo" "$pr" 2>&1) && return 0
  refuse "${why:-whether it has the turn on the shared files could not be asked}."
}
# Whether main may take it now (T5511): not while main is broken, unless it is the mend, and not when main has changed a
# file of it since its green run was built. scripts/main-state.mjs judges and says why. Asked last, since main moves.
main_ready() {
  local why
  my_turn
  why=$(node "$(dirname "$0")/main-state.mjs" "$nwo" "$pr" "$@" 2>&1) && return 0
  why=${why:-the state of main could not be judged}
  # Kept, so that what this costs can be counted. A line that cannot be written stops nothing: the merge is refused either way.
  printf '%s %s#%s %s %s\n' "$(date -u +%FT%TZ)" "$nwo" "$pr" "${SESSION:--}" "$(tr '\n' ' ' <<< "$why")" >> "${reads%/*}/held.log" 2>/dev/null || true
  refuse "$why."
}
# With --head, anything but that commit is refused.
asked_head() {
  [ -z "$want" ] || [ "$1" = "$want" ] || refuse "its head is ${1:-(unknown)}, not the $want this merge was asked for."
}
# Plain documents alone (see the top): 0 when they are, with $base and $head for the scan; 1 when
# the pull request waits for its check like any other. A removed document the site links to is
# refused: the link has to change with it, in a pull request that then runs the site's check.
plain_docs() {
  [ ${#repo[@]} -eq 0 ] || return 1
  head=$(head_sha)
  git fetch -q origin main "$head" 2>/dev/null || return 1
  base=$(git merge-base origin/main "$head") || return 1
  local globs=() excludes=() glob gone
  mapfile -t globs < <(git show origin/main:.github/workflows/ci.yml 2>/dev/null \
    | sed -n '/# plain docs: begin/,/# plain docs: end/s/^ *- "\(.*\)"$/\1/p')
  [ ${#globs[@]} -gt 0 ] || return 1
  for glob in "${globs[@]}"; do excludes+=(":(glob,exclude)$glob"); done
  [ -n "$(git diff --name-only --no-renames "$base" "$head")" ] || return 1
  [ -z "$(git diff --name-only --no-renames "$base" "$head" -- . "${excludes[@]}")" ] || return 1
  # Refuse symlinks (120000) or executables (100755) in the plain docs fast path.
  if git diff --raw --no-renames "$base" "$head" | grep -qE '^:[0-9]+ (120000|100755) '; then return 1; fi
  local name
  while read -r gone; do
    [ -n "$gone" ] || continue
    # A page of the site links to another page by its name, and to any other file by its path
    # (a link to GitHub): the bare name of a file elsewhere, such as smithable.auth.yml, is in every page.
    case "$gone" in docs/site/*) name=$(basename "$gone") ;; *) name=${gone#docs/} ;; esac
    if git grep -qF "$name" "$head" -- docs/site docs/spec docs/ai.md; then
      refuse "it removes $gone, which a page of the site may link to: change the link in the same pull request."
    fi
  done < <(git diff --no-renames --diff-filter=D --name-only "$base" "$head")
  return 0
}
[ -z "$want" ] || asked_head "$(head_sha)"
if plain_docs; then
  asked_head "$head"
  main_ready "$head" --docs
  take_lock
  [ "$(gh pr view "$pr" --json mergeable -q .mergeable)" = CONFLICTING ] && refuse "it has conflicts: merge main into it."
  docker info >/dev/null 2>&1 || refuse "plain documents merge after a scan for secrets, which needs Docker running."
  rules=$(mktemp "${TMPDIR:-/tmp}/smithable-merge-rules.XXXXXXXXXX")
  git show origin/main:.github/gitleaks.toml > "$rules"
  # The repository's objects are in the main checkout's .git, whichever worktree this runs in. -m: without it git
  # leaves out what a merge commit itself brings in (T4642).
  if ! docker run --rm -v "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)"):/repo:ro" \
    -v "$rules:/cfg.toml:ro" ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f git /repo --no-banner --config /cfg.toml \
    --log-opts="-m $base..$head"; then
    refuse "the scan found a secret in its commits (above), or could not run."
  fi
  # The head that was read is the head that is merged.
  gh pr merge "$pr" "${repo[@]}" --admin --merge --match-head-commit "$head" >/dev/null
  merged || refuse "GitHub did not merge it."
  after_merge
  echo "Merged #$pr (plain documents: no check to wait for)."
  exit 0
fi
# Conflicts in generated files alone (see the top): 0 when they were resolved and pushed, 1 when
# the pull request is refused as before. During a merge "theirs" is main; the build and the
# snapshot tests then put the branch's lines back.
merge_generated() {
  [ ${#repo[@]} -eq 0 ] || return 1
  local branch start f files=() tests=() t sizes= sides=()
  branch=$(gh pr view "$pr" --json headRefName -q .headRefName)
  [ "$(git rev-parse --abbrev-ref HEAD)" = "$branch" ] || { echo "#$pr: run this in its own worktree, on $branch, to merge main into it."; return 1; }
  local holder
  export SMITHABLE_BUSY_IGNORE=merge-green.sh
  if holder=$(busy_holder); then echo "#$pr: $holder is running on this worktree: not merging main into it."; return 1; fi
  [ -z "$(git status --porcelain)" ] || { echo "#$pr: its worktree has changes: commit or drop them first."; return 1; }
  # Both remote-tracking refs by name (FETCH_HEAD would name main, the first ref fetched): the
  # head check compares with origin's branch, and a failure goes back to this commit, not to main.
  git fetch -q origin "refs/heads/main:refs/remotes/origin/main" "refs/heads/$branch:refs/remotes/origin/$branch" ||
    { echo "#$pr: could not fetch main and $branch from origin."; return 1; }
  start=$(git rev-parse HEAD)
  [ "$start" = "$(git rev-parse "refs/remotes/origin/$branch")" ] || { echo "#$pr: the worktree is not at the branch's head on GitHub."; return 1; }
  echo "#$pr has conflicts: merging main into it, where only generated files may clash."
  if ! git merge -q --no-commit --no-ff origin/main >/dev/null 2>&1; then
    mapfile -t files < <(git diff --name-only --diff-filter=U)
    [ ${#files[@]} -gt 0 ] || { git reset -q --hard "$start"; echo "#$pr: the merge of main failed."; return 1; }
    for f in "${files[@]}"; do
      case "$f" in
        *.gen.ts) ;;
        packages/adapter-tanstack/src/kit-size.test.ts)
          # One that a side does not have fails below, as a generated file does.
          mapfile -t sides < <(git rev-parse -q --verify ":1:$f"; git rev-parse -q --verify ":2:$f"; git rev-parse -q --verify ":3:$f")
          sizes=$f; tests+=("$f") ;;
        packages/adapter-tanstack/src/__snapshots__/generated/*.snap)
          split_snapshot_merge=1; tests+=("packages/adapter-tanstack/src/generate.test.ts") ;;
        */__snapshots__/*.snap) tests+=("$(dirname "$(dirname "$f")")/$(basename "$f" .snap)") ;;
        *) git reset -q --hard "$start"; echo "#$pr: a conflict beyond the generated files: $f"; return 1 ;;
      esac
    done
    # A generated file main removed has no side to take: refused like any other conflict.
    { git checkout -q --theirs -- "${files[@]}" && git add -- "${files[@]}"; } ||
      { git reset -q --hard "$start"; echo "#$pr: the generated files' clash could not be resolved."; return 1; }
  fi
  [ -n "$(git rev-parse -q --verify MERGE_HEAD)" ] || { git reset -q --hard "$start"; echo "#$pr: main is already in it, yet GitHub sees conflicts."; return 1; }
  pnpm build >/dev/null 2>&1 || { git reset -q --hard "$start"; echo "#$pr: the build failed after merging main."; return 1; }
  # The numbers follow from the merged kit, which is embedded now.
  if [ -n "$sizes" ]; then
    { node "$(dirname "$0")/kit-size-merge.mjs" "$sizes" "${sides[@]}" && git add -- "$sizes"; } ||
      { git reset -q --hard "$start"; echo "#$pr: the kit's size numbers could not be merged."; return 1; }
  fi
  if [ ${#tests[@]} -gt 0 ]; then
    mapfile -t tests < <(printf '%s\n' "${tests[@]}" | sort -u)
    for t in "${tests[@]}"; do
      # -u goes last: before a name it takes the name as its value, and every file runs.
      pnpm exec vitest run "$t" -u >/dev/null 2>&1 || { git reset -q --hard "$start"; echo "#$pr: $t failed after merging main."; return 1; }
    done
  fi
  local generated=(':(glob)**/*.gen.ts' ':(glob)**/__snapshots__/**/*.snap')
  mapfile -d '' -t files < <(
    git diff --name-only -z -- "${generated[@]}"
    git ls-files --others --exclude-standard -z -- "${generated[@]}"
  )
  [ ${#files[@]} -eq 0 ] || git add -A -- "${files[@]}" ||
    { git reset -q --hard "$start"; echo "#$pr: the regenerated files could not be staged."; return 1; }
  # Signed as the branch's own last commit that is no merge (a plain merge names nobody): its model and its task.
  local by task
  by=$(git log -1 --no-merges --format='%(trailers:key=Co-Authored-By,valueonly)' "$start" --not origin/main | "$(dirname "$0")/commit-model.sh")
  task=$(git log -1 --no-merges --format='%(trailers:key=Task,valueonly)' "$start" --not origin/main | head -n 1)
  git commit -q -s -m "Merged main: generated files refreshed" --trailer "Co-Authored-By: ${by:-Claude <noreply@anthropic.com>}" ${task:+--trailer "Task: $task"} ||
    { git reset -q --hard "$start"; echo "#$pr: the merge of main could not be committed."; return 1; }
  git push -q origin "$branch" || { git reset -q --hard "$start"; echo "#$pr: the push of the merge failed."; return 1; }
  echo "#$pr: main merged in and pushed ($(git rev-parse --short HEAD))."
}
# All sessions share one GitHub API limit (T1972): a long wait asks once a minute; only the short
# bounded ones (two minutes at most) ask every 5 s.
# A push after the read: each look while waiting asks again, and refuses when the head moved.
# A lookup that fails is not a look: three in a row (T2240) refuse too, an unreadable head being no proof it held.
lookup_fails=0
still_read_head() {
  local now; now=$(head_sha 2>/dev/null || true)
  if [ -z "$now" ]; then
    lookup_fails=$((lookup_fails + 1))
    [ "$lookup_fails" -lt 3 ] || refuse "the head could not be looked up three times in a row while waiting; the read is not known to cover it. Merge again."
    return 0
  fi
  lookup_fails=0
  if [ "$now" = "$read_head" ]; then
    local found
    found=$(open_findings "$read_head") || { merged && { after_merge; refuse "it was merged, and head $read_head has since: $found"; }; refuse "head $read_head: $found"; }
    return 0
  fi
  # Somebody else can have merged it before this look.
  merged && { after_merge; refuse "it was merged with head $now, which nobody read (the read covered $read_head): check what was merged."; }
  refuse "the head moved from $read_head to $now while waiting; the read does not cover it. Get a read of the new head and merge again."
}
# T2240: the read of the head before an update of the branch carries to the head GitHub made, but only
# when that is a merge commit whose first parent is the read head and whose second is on main.
# A parent list does not bind a tree, so the new head must be a commit made by someone trusted: this
# script's own merge (its sha passed as $3 and equal to the head asked for), or GitHub's branch update
# (committer GitHub, signature verified).
carry_read() {
  local old=$1 new=$2 own=${3:-} parents second status made
  has_read "$old" && [ -n "$new" ] && ! has_read "$new" || return 0
  if [ -n "$own" ]; then
    [ "$own" = "$new" ] || return 0
  else
    made=$(gh api "repos/$nwo/commits/$new" --jq '.commit.committer.email + " " + (.commit.verification.verified | tostring)' 2>/dev/null || true)
    [ "$made" = "noreply@github.com true" ] || return 0
  fi
  parents=$(gh api "repos/$nwo/commits/$new" --jq '[.parents[].sha] | join(" ")' 2>/dev/null || true)
  # shellcheck disable=SC2086
  set -- $parents
  [ $# = 2 ] && [ "$1" = "$old" ] || return 0
  second=$2
  status=$(gh api "repos/$nwo/compare/main...$second" --jq .status 2>/dev/null || true)
  case "$status" in identical|behind) ;; *) return 0 ;; esac
  # GitHub signs the merges of its conflict editor too: only the files git gets by itself hold nobody's work (T3449).
  [ -n "$own" ] || plain_merge "$new" "$old,$second" || return 0
  # The old head's verdicts and weighed findings come along (T2372).
  cat "$reads/$old" >> "$reads/$new"
  printf '%s #%s %s merge-green %s carried from %s: main merged in by the branch update\n' "$nwo" "$pr" "$new" "$(date -u +%FT%TZ)" "$old" >> "$reads/$new"
}
# Prints what stands in the way in the record of head $1, and fails; silent when nothing does.
open_findings() {
  awk -v since="$(cat "${reads%/*}/verdict-since" 2>/dev/null)" '$4 == "weighed" { w[$6] = 1; next }
    $4 != "merge-green" && $6 !~ /^verdict=/ { if (since != "" && $5 < since) n++; next }
    $4 != "merge-green" && $6 ~ /^verdict=(none|low|medium|high|approve|reject)$/ { n++; if ($6 ~ /=(medium|high|reject)$/) open[$4 "@" $5] = $0 }
    END { if (!n) { print "no read of it records a verdict; read it again"; exit 1 }
      for (id in open) if (!(id in w)) { print "an open finding, read " id ": " open[id]; bad = 1 }
      if (bad) print "Fix it (a new head, read again), or record why not: ~/repos/.session-scripts/read-record.sh --weighed <owner/name> <pr> <sha> <reader@date> \"finding and reason\""
      exit bad }' "$reads/$1"
}
# Which reads still count (T4975): what a merge brings in is the head against its merge base with main, and that one moves
# when main takes in commits the head already holds. A read that saw another change than the merge would bring in now is left
# out of $counted, by the script beside the readers' own, outside the repository; without it, or without its answer, refused.
# The sensitive list is asked again each time: its approver can be the one left out, or main can have changed the list.
standing_reads() {
  local why
  why=$(timeout -k 5 300 "${READ_BASE:-$HOME/repos/.session-scripts/read-base.mjs}" "$nwo" "$pr" "$read_head" 2>&1 >"$counted") || refuse "head $read_head: ${why:-which reads of it still count could not be asked}."
  [ -s "$counted" ] || refuse "head $read_head: which reads of it still count was answered with nothing."
  [ -z "$why" ] || echo "#$pr: $why"
  sensitive_read
}
# On the whole record, also of a read that no longer counts.
no_findings() {
  local found
  found=$(open_findings "$read_head") || refuse "head $read_head: $found"
}
# Right before the merge: no finding, every read that was counted still there (grep's 1: no line of them is missing), and
# all of it said of one and the same record.
last_look() {
  local now rc=0
  now=$(cat "$reads/$read_head" 2>/dev/null) || now=""
  no_findings
  grep -qvxFf <(printf '%s\n' "$now") "$counted" || rc=$?
  [ "$rc" = 1 ] && [ "$now" = "$(cat "$reads/$read_head" 2>/dev/null)" ] || refuse "head $read_head: its record of reads changed while it was judged. Merge again."
}
need_read() {
  read_head=$(head_sha)
  asked_head "$read_head"
  has_read "$read_head" || refuse "no second reviewer has read head ${read_head:-(unknown)} (no record in $reads). Get a read: run ~/repos/.session-scripts/review-pr.sh --pr $pr in the pull request's worktree, or have another session read it and record it with ~/repos/.session-scripts/read-record.sh (it takes the reader's verdict). A newer push, or an update of the branch, needs a new read."
  no_findings
  # Made here and not at the start: an auto-merge somebody armed is off by now.
  [ -n "$counted" ] || counted=$(mktemp "${TMPDIR:-/tmp}/smithable-merge-reads.XXXXXXXXXX")
  standing_reads
}
# Whether commit $1 (parents $2, comma-separated) only merges main in: its second parent is on main and git, merging
# the two by itself, gets the same files. Who made or signed it proves nothing: GitHub signs its conflict editor's
# commits too. A commit this clone cannot get counts as one that is not.
plain_merge() {
  local p1=${2%%,*} p2=${2#*,} tree
  case "$2" in *,*,*) return 1 ;; *,*) ;; *) return 1 ;; esac
  git fetch -q origin "refs/heads/main:refs/remotes/origin/main" "$1" >/dev/null 2>&1 || return 1
  git merge-base --is-ancestor "$p2" refs/remotes/origin/main 2>/dev/null || return 1
  tree=$(git merge-tree --write-tree "$p1" "$p2" 2>/dev/null) || return 1
  [ "$tree" = "$(git rev-parse "$1^{tree}" 2>/dev/null)" ]
}
# A path on the sensitive list (scripts/sensitive-paths.txt on the base branch, T2529) needs a stronger read than any
# one: see scripts/sensitive-read.mjs. No list on the base branch: nothing is listed. A list that cannot be read, or
# the pull request's files or commits that cannot, refuse: in doubt it is sensitive.
sensitive_read() {
  local d into list why branch total seen sha parents msg rc=0
  into=$(gh pr view "$pr" "${repo[@]}" --json baseRefName -q .baseRefName 2>/dev/null) && [ -n "$into" ] || refuse "the branch it goes into could not be read."
  [ -n "$sensitive_dir" ] || sensitive_dir=$(mktemp -d "${TMPDIR:-/tmp}/smithable-merge-sensitive.XXXXXXXXXX")
  d=$(mktemp -d "$sensitive_dir/read.XXXXXXXXXX")
  # Only GitHub's own answer that there is no such file means no list, and only where the branch's files can be read: it
  # says the same of a file it may not show.
  list=$(gh api -H "Accept: application/vnd.github.raw" "repos/$nwo/contents/scripts/sensitive-paths.txt?ref=$into" 2>"$d/said") ||
    { why=$(cat "$d/said"); [ "$why" = "gh: Not Found (HTTP 404)" ] && gh api "repos/$nwo/contents?ref=$into" --silent 2>/dev/null && return 0; refuse "the sensitive list could not be read: $why"; }
  printf '%s\n' "$list" > "$d/list"
  gh api --paginate "repos/$nwo/pulls/$pr/files" -q '.[] | "+" + .filename, "-" + (.previous_filename // empty)' > "$d/files" 2>/dev/null || { refuse "the pull request's files could not be listed."; }
  gh api --paginate "repos/$nwo/pulls/$pr/commits" -q '.[] | "\(.sha) \(.parents | map(.sha) | join(",")) \(.commit.message | @json)"' > "$d/commits" 2>/dev/null || { refuse "the pull request's commits could not be listed."; }
  # GitHub lists at most 250 commits and 3000 files of a pull request, and lists them for whatever head it has at
  # that moment: the counts and the head must be the read's own, or a commit or a listed path could be missing.
  seen="$(tail -n 1 "$d/commits" | cut -d' ' -f1) $(grep -c '' "$d/commits") $(grep -c '^+' "$d/files")"
  total=$(gh api "repos/$nwo/pulls/$pr" --jq '"\(.head.sha) \(.commits) \(.changed_files)"' 2>/dev/null) || total=""
  [ "$seen" = "$total" ] && [ "${total%% *}" = "$read_head" ] || { refuse "the pull request's commits and files could not all be listed for head $read_head (head, commits, files: listed $seen, GitHub has ${total:-nothing readable}), so whether it is sensitive and who wrote it is not known."; }
  cut -c2- "$d/files" > "$d/paths"
  # One JSON string per commit, so each is judged on its own; a plain merge of main holds nobody's work.
  while read -r sha parents msg; do
    plain_merge "$sha" "$parents" || printf '%s\n' "$msg"
  done < "$d/commits" > "$d/msgs"
  branch=$(gh pr view "$pr" "${repo[@]}" --json headRefName -q .headRefName 2>/dev/null) || { refuse "the pull request's branch could not be read."; }
  why=$(node "$(dirname "$0")/sensitive-read.mjs" "$d/list" "$counted" "$d/msgs" "${reads%/*}/reader-families" "$branch" < "$d/paths" 2>&1) || rc=$?
  # Only the check's own `ok` is a pass: no output, any other, or a check that failed after it refuses.
  if [ "$rc" != 0 ] || [ "$why" != "ok" ]; then refuse "head $read_head: ${why:-the sensitive-list check printed nothing}"; fi
}
# The two files that say which packages are installed (T4712, see the top). Which main commit a green run was merged with
# is not in GitHub's answers, so the branch's own last commit from main counts: at or before that one, never after it.
# Asked before the checks are waited for and again just before the merge, then with the merge lock, so that of two such
# merges the second sees the first. What cannot be read refuses.
dependency_files=(pnpm-lock.yaml packages/adapter-tanstack/src/stack.ts)
# Whether the pull request changes one of them, renamed from it included.
changes_dependencies() {
  local changed f
  changed=$(gh api --paginate "repos/$nwo/pulls/$pr/files" -q '.[] | .filename, (.previous_filename // empty)' 2>/dev/null) || refuse "the pull request's files could not be listed."
  for f in "${dependency_files[@]}"; do case $'\n'"$changed"$'\n' in *$'\n'"$f"$'\n'*) return 0 ;; esac; done
  return 1
}
current_dependencies() {
  local base moved origin
  # A fork's clone has the fork as its origin, whose main can be behind.
  origin=$(git remote get-url origin 2>/dev/null) || origin=""
  [[ ${origin%.git} == *[/:]"$nwo" ]] && git fetch -q origin "+refs/heads/main:refs/remotes/origin/main" "$read_head" 2>/dev/null &&
    base=$(git merge-base refs/remotes/origin/main "$read_head" 2>/dev/null) &&
    moved=$(git diff --name-only --no-renames "$base" refs/remotes/origin/main -- "${dependency_files[@]/#/:(top)}" 2>/dev/null) ||
    refuse "it changes the dependencies, and whether main changed them too could not be read. Run this in a clone of $nwo."
  [ -z "$moved" ] || refuse "it changes the dependencies, and main has changed $(echo $moved) since the commit the branch has from it (${base:0:9}). The two together can install a package neither did alone: merge main into the branch, let CI run again and get a read of the new head."
}
# An auto-merge somebody armed, or an older copy of this script that was killed, merges on its own as soon as `check`
# is green, whatever this script waits for (T4643): taken off, and looked at again, or the merge is refused.
disarm() {
  local armed
  for _ in 1 2; do
    armed=$(gh pr view "$pr" "${repo[@]}" --json autoMergeRequest -q '.autoMergeRequest != null' 2>/dev/null) || armed=""
    [ "$armed" != false ] || return 0
    gh pr merge "$pr" "${repo[@]}" --disable-auto >/dev/null 2>&1 || break
  done
  merged && done_merged
  refuse "whether auto-merge is armed could not be read, or it could not be disarmed."
}
# A pull request labelled full-ci or all-apps merges on its full run, not on `check` alone (T4643): a label added to a
# head whose older check is green orders a new run, and until that one ends the old green stands. Asked before the
# checks are waited for and again just before the merge, since a label can be added meanwhile. A run that has not
# started within five minutes, or not ended within three hours, refuses.
full_run() {
  local i why rc
  for i in $(seq 180); do
    disarm
    still_read_head
    rc=0; why=$(node "$(dirname "$0")/full-run.mjs" "$nwo" "$pr" "$read_head" 2>&1) || rc=$?
    case $rc in
      0) return 0 ;;
      3) ;;
      4) [ "$i" -lt 6 ] || refuse "${why:-its full run is missing}. Take the label off and add it again, or push." ;;
      *) refuse "${why:-the full run could not be judged}." ;;
    esac
    [ $((i % 5)) = 1 ] && echo "#$pr: $why"
    sleep 60
  done
  refuse "its full run did not end within three hours."
}
# A changed browser walk is merged only when it has passed with that content (T4790): the push lets it through, and it
# runs on GitHub on the pushed branch. A run that is going is waited for, an hour and a half at most.
walks_said=
walks_waited=
walks_ran() {
  local i why rc
  # 91 looks, a minute apart: the last after the full time.
  for i in $(seq 91); do
    disarm
    still_read_head
    rc=0; why=$(node "$(dirname "$0")/walk-merge.mjs" "$nwo" "$pr" "$read_head" 2>&1) || rc=$?
    case $rc in
      0) [ "$why" = "$walks_said" ] || echo "#$pr: $why"; walks_said=$why; return 0 ;;
      3) ;;
      *) refuse "it changes a browser walk that has not passed: ${why:-it could not be judged}." ;;
    esac
    [ $((i % 5)) = 1 ] && echo "#$pr: $why"
    walks_waited=1
    [ "$i" = 91 ] || sleep 60
  done
  refuse "the run of its changed walk did not end within an hour and a half."
}
# A head checked in the wide lane (T4837: ci.yml's job after-merge ran in place of the site) has had the short checks
# alone: it merges only while the lane is on. Judged run by run: the site of one run says nothing for the `check` of
# another. A whole one is shown by what passed, never by what is not listed: its `check` and its `site`, or, checked
# before the site was a job, its `check` and its `lint-build-units`. Asked last before the merge, since the lane can
# close meanwhile.
lane_open() {
  local ran
  ran=$(gh pr view "$pr" "${repo[@]}" --json statusCheckRollup --jq '.statusCheckRollup[] | "\((.detailsUrl // "") | [match("/actions/runs/([0-9]+)").captures[0].string][0] // "-")\t\(.name // .context)\t\(.conclusion // .state // "")"' 2>/dev/null) || refuse "its checks could not be read."
  awk -F '\t' '$3 == "SUCCESS" && $1 != "-" { if ($2 == "check") passed[$1] = 1; if ($2 == "site" || $2 == "lint-build-units") long[$1] = 1 }
    END { for (run in passed) if (run in long) exit 0; exit 1 }' <<< "$ran" && return 0
  [ "$(gh api "repos/$nwo/actions/variables/WIDE_LANE" --jq .value 2>/dev/null || true)" = true ] ||
    refuse "no run of it shows more than the short checks, and the wide lane is closed (the repository variable WIDE_LANE is not true, or could not be read). Run its whole CI run again (gh run rerun <run id>), which now runs the rest too, and merge again."
  # Every line's fields: repository, #number, head, reader, time, what it says. A line carried from an older head names that one.
  awk -F '[ ]' -v repo="$nwo" -v head="$read_head" '$1 != repo || $3 != head || $4 == "weighed" || $4 == "merge-green" { next }
    $6 == "revert=whole" && NF == 6 { whole[$4] = 1 }
    $6 ~ /^verdict=(approve|none|low)$/ { passed[$4] = 1 }
    END { for (reader in whole) if (reader in passed) exit 0; exit 1 }' "$counted" ||
    refuse "only the short checks have run on it, and no reader who passed head $read_head has recorded that a revert takes the whole change back, generated apps included. Ask the reader for it (~/repos/.session-scripts/read-record.sh --revert-whole, the reader's word alone), or run its whole CI run with the label full-ci."
}
for attempt in 1 2 3 4 5 6 7 8; do
  # Before anything is waited for or the branch is updated: it could merge meanwhile, also once this script is stopped.
  disarm
  # Every round asks again: a push or an update of the branch since the last look is a head nobody has read.
  need_read
  # GitHub says UNKNOWN for a few seconds after a push: wait for a real answer (up to a minute).
  merge_state=UNKNOWN
  for _ in $(seq 12); do
    merge_state=$(gh pr view "$pr" "${repo[@]}" --json mergeStateStatus -q .mergeStateStatus)
    [ "$merge_state" != UNKNOWN ] && break
    sleep 5
  done
  if [ "$merge_state" = DIRTY ]; then
    [ -z "$want" ] || refuse "it has conflicts: merge main into it."
    take_lock
    landed_unsaid or-refuse
    before=$(head_sha)
    split_snapshot_merge=
    merge_generated || refuse "it has conflicts: merge main into it."
    own_merge=$(git rev-parse HEAD)
    drop_lock
    [ -z "$split_snapshot_merge" ] ||
      refuse "split snapshots were refreshed on $own_merge. Get an independent read and green checks on that head, then merge again."
    carry_read "$before" "$(head_sha)" "$own_merge"
    continue
  fi
  if [ "$merge_state" = BEHIND ]; then
    [ -z "$want" ] || refuse "it is behind main and has to be up to date: merge main into it."
    echo "#$pr is behind main: updating it."
    take_lock
    landed_unsaid or-refuse
    before=$(head_sha)
    gh pr update-branch "$pr" "${repo[@]}"
    # Until GitHub has the new head, the checks it shows are the old head's, green and finished.
    for _ in $(seq 24); do
      [ "$(head_sha)" != "$before" ] && break
      sleep 5
    done
    drop_lock
    carry_read "$before" "$(head_sha)"
    need_read
  fi
  dependent=
  if changes_dependencies; then dependent=1; current_dependencies; fi
  # A head's checks are listed only once a runner takes its job, which can take a long while when
  # other sessions' runs fill the runners; a workflow run for the head means they are coming.
  # No run for the head after fifteen minutes is not green; a queued one is waited for, an hour.
  started=0
  # 61 looks, a minute apart: the first is at once, the last after a full hour.
  for i in $(seq 61); do
    has_checks && { started=1; break; }
    if [ "$i" -ge 16 ] && [ -z "$(gh run list "${repo[@]}" --commit "$(head_sha)" --json databaseId -q '.[].databaseId' 2>/dev/null)" ]; then
      refuse "no checks have run."
    fi
    [ $((i % 5)) = 0 ] && echo "#$pr: waiting for its checks to start (runners busy?)"
    if [ "$i" -lt 61 ]; then sleep 60; fi
  done
  [ "$started" = 1 ] || refuse "its checks did not start within an hour."
  full_run
  walks_ran
  # The checks branch protection requires, as GitHub's own merge goes by (here `check`, which
  # reports on every job of its run). Others are not asked: a run that a newer one cancelled
  # (a pull request opened with the full-ci label starts two) leaves jobs that read as failed.
  # A required check that reports on other jobs is listed only when those are done: until then
  # gh lists none (in more than one wording), which is not a failure. A listed check is a line
  # with tabs. An hour, as for the checks to start.
  for i in $(seq 60); do
    # gh's own exit status is not asked here: it is 1 for a failed check and 8 for a pending
    # one, and with pipefail that made a failed required check look like one not yet listed,
    # so the script waited its hour (then with the merge lock held) instead of refusing.
    # The head's checks, one line each: name, status, conclusion. The required check is "check",
    # made when a run's other jobs end; a run GitHub cancelled (a newer run for the same head, or
    # no runner) leaves one that `gh pr checks` lists as failed yet exits 0 on, so a PR opened
    # with the full-ci label read as green while its full job still ran (C, 2026-10-09). Only a
    # finished "check" ends the wait; while any job of the head still runs, the wait goes on.
    rollup=$(gh pr view "$pr" "${repo[@]}" --json statusCheckRollup --jq '.statusCheckRollup[] | "\(.name // .context)\t\(.status // "COMPLETED")\t\(.conclusion // .state // "")"' 2>/dev/null || true)
    case "$rollup" in
      *"$(printf 'check\tCOMPLETED\tSUCCESS')"*|*"$(printf 'check\tCOMPLETED\tFAILURE')"*) break ;;
    esac
    merged && done_merged
    still_read_head
    if [ -n "$rollup" ] && [ "$(printf '%s\n' "$rollup" | grep -c -v "$(printf '\tCOMPLETED\t')")" != 0 ]; then
      [ $((i % 5)) = 0 ] && echo "#$pr: its checks are still running"
      sleep 60
      continue
    fi
    # A run GitHub itself cancelled (its runners were not to be had, 2026-10-05) leaves the
    # required check cancelled and nothing pending: it is never reported, and waiting on it held
    # the merge lock for an hour (when waiting still held it). A check cancelled by a newer run still has that run's pending.
    if [ "$(gh pr view "$pr" "${repo[@]}" --json statusCheckRollup --jq '[.statusCheckRollup[]|select(.name=="check")] | (length > 0 and all(.conclusion=="CANCELLED"))' 2>/dev/null)" = true ]; then
      gh pr checks "$pr" "${repo[@]}" || true
      refuse "its run was cancelled by GitHub. Run it again (gh run rerun <run id>, from gh run list --branch <branch>) and merge again."
    fi
    # Green but behind main: another merge went first while it waited, branch protection wants it
    # up to date, and nothing else updates it (cloud #394 waited 40
    # minutes, 2026-11-11, its required checks named otherwise than `check`). Each time round:
    # when it is behind and its required checks have passed, round again, which updates it.
    if [ "$(gh pr view "$pr" "${repo[@]}" --json mergeStateStatus -q .mergeStateStatus 2>/dev/null || true)" = BEHIND ] \
      && gh pr checks "$pr" "${repo[@]}" --required >/dev/null 2>&1; then
      echo "#$pr: its required checks passed, but it is behind main."
      continue 2
    fi
    [ $((i % 5)) = 0 ] && echo "#$pr: waiting for its required check to be reported"
    sleep 60
  done
  # In the background: bash runs a trap while it waits, not while a foreground command runs.
  gh pr checks "$pr" "${repo[@]}" --required --watch --fail-fast --interval 60 >/dev/null &
  watcher=$!
  watched=0
  while kill -0 "$watcher" 2>/dev/null; do
    still_read_head
    sleep 60
  done
  wait "$watcher" || watched=$?
  watcher=""
  if [ "$watched" != 0 ]; then
    merged && done_merged
    gh pr checks "$pr" "${repo[@]}" || true
    refuse "a check failed."
  fi
  # Green: merged now, unless another merge put it behind meanwhile. Without --admin, gh refuses
  # while GitHub blocks it, which it can for some seconds after the last check: tried for two minutes.
  # Each try asks everything again, some twenty questions: a quarter of a minute apart (the shared API limit, T1972).
  for _ in $(seq 8); do
    merged && done_merged
    full_run
    # Asked again: a run of the walk can have been started, or have failed, while the rest was waited for.
    # When this waited, the label for a full run can have been added meanwhile: both are asked once more.
    walks_waited=
    walks_ran
    [ -z "$walks_waited" ] || continue
    if [ -n "$dependent" ]; then
      take_lock
      # Held up by another merge: the two answers above can be old by now.
      if [ "$waited" -gt 0 ]; then drop_lock; continue; fi
      current_dependencies
    fi
    # Main can have moved while the checks were waited for.
    standing_reads
    lane_open
    main_ready "$read_head"
    last_look
    gh pr merge "$pr" "${repo[@]}" --merge --match-head-commit "$read_head" >/dev/null 2>&1 || true
    merged && done_merged
    [ -z "$dependent" ] || drop_lock
    sleep 15
  done
  landed_unsaid
  # A pull request opened with two labels starts several runs on one head, and the newest cancels the
  # others: one of those can leave GitHub blocking a head whose own run is green, also when it was
  # cancelled before it made a job, so it is in no list of checks, only among the head's runs (T3657).
  # Only runs of the workflow a required check comes from count, known by its id: a run's name can be
  # the workflow's own title for it, and another workflow's cancelled run owes nothing.
  if [ "$(gh pr view "$pr" "${repo[@]}" --json mergeStateStatus -q .mergeStateStatus 2>/dev/null || true)" = BLOCKED ]; then
    while IFS=$'\t' read -r required run; do
      [ -n "$run" ] || continue
      workflow=$(gh api "repos/$nwo/actions/runs/$run" --jq .workflow_id 2>/dev/null || true)
      [[ $workflow =~ ^[0-9]+$ ]] || continue
      cancelled=$(gh api "repos/$nwo/actions/runs?head_sha=$read_head&per_page=100" --jq ".workflow_runs[] | select(.conclusion == \"cancelled\" and .workflow_id == $workflow) | .id" 2>/dev/null || true)
      [ -n "$cancelled" ] || continue
      # One cancelled before it made a job is the likeliest: rerunning another did not free #1913.
      owes=
      for id in $cancelled; do
        [ "$(gh api "repos/$nwo/actions/runs/$id/jobs?filter=all" --jq .total_count 2>/dev/null || true)" = 0 ] && { owes=$id; break; }
      done
      echo "#$pr: its checks passed, yet GitHub blocks the merge. Cancelled runs on this head of the workflow that gives the required check \"$required\": $(echo $cancelled)"
      refuse "one of them may still owe GitHub that check: run ${owes:-${cancelled%%$'\n'*}} again (gh run rerun ${owes:-${cancelled%%$'\n'*}} --repo $nwo), and merge again when it has passed."
    done < <(gh pr checks "$pr" "${repo[@]}" --required --json name,link --jq '.[] | "\(.name)\t\(.link | capture("/actions/runs/(?<id>[0-9]+)").id)"' 2>/dev/null || true)
  fi
  echo "#$pr is green but not merged (behind main again?): going round again."
done
refuse "still not merged after eight rounds."
