#!/usr/bin/env bash
# A pull request's secrets scan without the whole history (T4642, docs/ci.md): every commit since one of main's whose
# whole history main's daily run has just scanned clean. A secret added and deleted again among them is found, as is one a merge
# commit brings in. ci.yml runs main's own copy of this file, on the pull request merged into main (HEAD).
#   secret-scan.sh proof        prints that commit, or nothing with the reason on stderr: ci.yml then scans the whole history
#   secret-scan.sh scan <proof> the scan, with main's rules and scanner
# (env GH_TOKEN, GITHUB_REPOSITORY)
set -euo pipefail
# The daily run starts up to some hours late, never thirty after the last: an older scan means a day without one.
MOST_HOURS=30
WHOLE="Secrets in the whole history" # ci.yml's name for main's own scan
main=$(git rev-parse --verify "HEAD^1^{commit}")
scanner() { git show "$1:.github/workflows/ci.yml" | grep -oE 'ghcr\.io/gitleaks/gitleaks:[^ ]+ git .*' | sort -u; }
none() { echo "secret-scan: the whole history, since $1." >&2; exit 0; }

proof() {
  local runs id sha started said
  [ "$(git rev-parse --is-shallow-repository)" = false ] || none "this clone is shallow"
  # What decides the scan is as main has it: a change of any of it is scanned the old way.
  git diff --quiet HEAD^1 HEAD -- .github/workflows/ci.yml .github/gitleaks.toml .gitleaksignore scripts/secret-scan.sh ||
    none "the pull request changes the scan or its rules"
  runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&event=schedule&status=completed&per_page=10" \
    --jq '.workflow_runs[] | "\(.id) \(.head_sha) \(.run_started_at)"') || none "main's runs could not be read"
  while read -r id sha started; do
    [ -n "$id" ] || continue
    said=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$id/jobs?per_page=100" --jq "[.jobs[] | select(.name == \"lint-build-units\")][0]
      | if . == null or .conclusion == \"skipped\" then \"skipped\" else ([.steps[] | select(.name == \"$WHOLE\") | .conclusion][0] // \"no scan\") end") ||
      none "main's run $id could not be read"
    # A scheduled run that found main unmoved scanned nothing. The newest one that did decides: a red one is never passed over.
    [ "$said" != skipped ] || continue
    [ "$said" = success ] || none "main's last daily scan (run $id) says: $said"
    [ $(($(date +%s) - $(date -d "$started" +%s))) -le $((MOST_HOURS * 3600)) ] || none "main's last daily scan is over $MOST_HOURS hours old"
    git merge-base --is-ancestor "$sha" "$main" 2>/dev/null || none "the commit main's scan passed, $sha, is not in this one's history"
    [ "$(scanner "$sha")" = "$(scanner "$main")" ] && git diff --quiet "$sha" "$main" -- .github/gitleaks.toml .gitleaksignore ||
      none "main's scanner or rules have changed since its scan"
    echo "$sha"
    return
  done <<< "$runs"
  none "main has no daily scan"
}

scan() {
  local base image work objects
  base=$(git rev-parse --verify "$1^{commit}")
  git merge-base --is-ancestor "$base" "$main" || { echo "secret-scan: $1 is not on main." >&2; exit 1; }
  image=$(scanner "$main") image=${image%% *}
  [[ $image =~ ^ghcr\.io/gitleaks/gitleaks:v[0-9.]+@sha256:[0-9a-f]{64}$ ]] || { echo "secret-scan: main's ci.yml names no single pinned scanner." >&2; exit 1; }
  work=$(mktemp -d)
  # shellcheck disable=SC2064
  trap "rm -rf '$work'" EXIT
  git show "$main:.github/gitleaks.toml" > "$work/rules.toml"
  # In a worktree the objects are in the main checkout's .git.
  objects=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
  echo "secret-scan: every commit since $base, whose whole history main's daily run scanned."
  # -m: a merge is read against each parent, or what the merge commit itself brings in is not read at all.
  docker run --rm -v "$objects:/repo:ro" -v "$work/rules.toml:/cfg.toml:ro" "$image" git /repo --no-banner --redact --config /cfg.toml \
    --log-opts="-m $base..$(git rev-parse HEAD)"
}

case "${1:-}" in
  proof) proof ;;
  scan) scan "${2:?the commit proof printed}" ;;
  *) echo "usage: secret-scan.sh proof | scan <commit>" >&2; exit 2 ;;
esac
