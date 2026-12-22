#!/usr/bin/env bash
# The secrets scan of a fast-lane change (T4627): every commit since one of main's that a whole-history scan has
# passed, and the files as they end up. A secret added and deleted again within those commits is found: each commit is read.
# The proof is main's own scheduled (or hand-started) run of ci.yml whose lint-build-units passed, which scans the
# whole history. The rules and the scanner's version must be the ones that run used. Whatever cannot be shown (no such run, not an ancestor,
# other rules, a shallow clone, an API error) scans the whole history instead, as every other pull request does.
#   scripts/secret-scan.sh <trusted commit on main>     (env GH_TOKEN, GITHUB_REPOSITORY; SCAN_BASE_ONLY=1 prints the base alone)
set -euo pipefail
trusted=$(git rev-parse --verify "${1:?a commit of main}^{commit}")
repo=$(git rev-parse --show-toplevel)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# The rules and the scanner as main has them, never as the change does.
git show "$trusted:.github/gitleaks.toml" > "$work/rules.toml"
scanner() { git show "$1:.github/workflows/ci.yml" | grep -oE 'ghcr\.io/gitleaks/gitleaks:[^ ]+ git .*' | sort -u; }
line=$(scanner "$trusted")
image=${line%% *}
[[ $image =~ ^ghcr\.io/gitleaks/gitleaks:v[0-9.]+@sha256:[0-9a-f]{64}$ ]] || { echo "secret-scan: main's ci.yml names no single pinned scanner." >&2; exit 1; }

# The newest commit of main that a whole-history scan passed under these rules, or nothing.
scanned_base() {
  [ "$(git rev-parse --is-shallow-repository)" = false ] || { echo "a shallow clone" >&2; return 0; }
  local runs id sha passed
  runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&status=completed&per_page=30" \
    --jq '.workflow_runs[] | select(.event == "schedule" or .event == "workflow_dispatch") | "\(.id) \(.head_sha)"') || { echo "main's runs could not be read" >&2; return 0; }
  while read -r id sha; do
    [[ $id =~ ^[0-9]+$ && $sha =~ ^[0-9a-f]{40}$ ]] || continue
    git merge-base --is-ancestor "$sha" "$trusted" 2>/dev/null || continue
    [ "$(scanner "$sha")" = "$line" ] || continue
    git diff --quiet "$sha" "$trusted" -- .github/gitleaks.toml .gitleaksignore || continue
    passed=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$id/jobs?per_page=100" \
      --jq '[.jobs[] | select(.name == "lint-build-units") | .conclusion] == ["success"]') || continue
    [ "$passed" = true ] && { echo "$sha"; return 0; }
  done <<< "$runs"
  echo "no whole-history scan of main under these rules" >&2
}
base=$(scanned_base)
[ -z "${SCAN_BASE_ONLY:-}" ] || { echo "$base"; exit 0; }
# The repository's objects are in the main checkout's .git when this is a worktree.
objects=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
head=$(git rev-parse HEAD)
scan() { docker run --rm -v "$work/rules.toml:/rules.toml:ro" "$@"; }
if [ -z "$base" ]; then
  echo "secret-scan: scanning the whole history."
  scan -v "$objects:/repo:ro" "$image" git /repo --no-banner --redact --config /rules.toml --ignore-gitleaks-allow
  # -m, as below: what a merge commit itself brings in.
  scan -v "$objects:/repo:ro" "$image" git /repo --no-banner --redact --config /rules.toml --ignore-gitleaks-allow --log-opts="-m $trusted..$head"
else
  echo "secret-scan: every commit since $base, which main's whole-history scan passed."
  # -m: what a merge commit itself brings in is read too, against each parent.
  scan -v "$objects:/repo:ro" "$image" git /repo --no-banner --redact --config /rules.toml --ignore-gitleaks-allow --log-opts="-m $base..$head"
fi
# The files as merged: what differs from the scanned commit (all of them without one).
mkdir "$work/tree"
if [ -n "$base" ]; then git diff -z --no-renames --diff-filter=d --name-only "$base" "$head"; else git ls-tree -r -z --name-only "$head"; fi > "$work/names"
if [ -s "$work/names" ]; then
  git -C "$repo" archive "$head" | tar -x -C "$work/tree" --null --verbatim-files-from -T "$work/names" 2>/dev/null ||
    { echo "secret-scan: the merged files could not be laid out." >&2; exit 1; }
fi
scan -v "$work/tree:/tree:ro" "$image" dir /tree --no-banner --redact --config /rules.toml --ignore-gitleaks-allow
