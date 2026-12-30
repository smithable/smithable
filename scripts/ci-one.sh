#!/usr/bin/env bash
# Runs one example app's test, or one Studio step, on GitHub's hosted Linux (.github/workflows/one.yml,
# T2450), and prints the run's id for gh-wait.sh run <id>. A pair app of scripts/feature-pairs.mjs
# is asked for by its name, as an example is (T6084).
#   scripts/ci-one.sh <example | studio:part> --pr <n>      Run workflow on the pull request's branch
#   scripts/ci-one.sh <example | studio:part> --ref <branch> Run workflow on a pushed branch
#   scripts/ci-one.sh --why <run id>                         the run's failed jobs and steps
# The selection is checked here first (scripts/full-groups.mjs --one), and again in the workflow.
set -euo pipefail
repo=smithable/smithable
here=$(cd "$(dirname "$0")" && pwd)

if [ "${1:-}" = --why ]; then
  gh api "repos/$repo/actions/runs/${2:?run id}/jobs" --jq \
    '.jobs[] | select(.conclusion == "failure") | "\(.name): \([.steps[] | select(.conclusion == "failure") | .name] | join(", ")) \(.html_url)"'
  exit 0
fi

sel=${1:?usage: ci-one.sh <example | studio:part> --pr <n> | --ref <branch>}
node "$here/full-groups.mjs" --one "$sel" > /dev/null
case "${2:-}" in
  # Not by a label: any label starts the pull request's whole CI again (ci.yml).
  --pr) read -r own ref <<< "$(gh pr view "${3:?pull request number}" -R "$repo" --json isCrossRepository,headRefName -q '"\(.isCrossRepository | not) \(.headRefName)"')"
    [ "$own" = true ] || { echo "ci-one.sh: #$3 is a fork's: nothing of it runs here" >&2; exit 2; } ;;
  --ref) ref=${3:?branch} ;;
  *) echo "ci-one.sh: say --pr <n> or --ref <branch>" >&2; exit 2 ;;
esac
head=$(gh api "repos/$repo/commits/heads/$ref" --jq .sha)
since=$(date -u +%FT%TZ)
# Its own answer is an address: standard output is the id alone.
gh workflow run one.yml -R "$repo" --ref "$ref" -f "select=$sel" >&2

# The run appears a few seconds later. one.yml names each run "one <selection> <branch>", so
# another selection or an unrelated label's run on the same head is never taken for this one.
title="one $sel $ref"
for _ in $(seq 1 30); do
  # The title is passed through the environment, never spliced into the filter (a branch name may hold a quote).
  id=$(TITLE=$title gh run list -R "$repo" --workflow one.yml --event workflow_dispatch --commit "$head" --created ">=$since" \
    --limit 50 --json databaseId,displayTitle \
    -q '[.[] | select(.displayTitle == env.TITLE)][0].databaseId // empty')
  if [ -n "$id" ]; then
    echo "$id"
    echo "ci-one: $sel at ${head:0:9}: https://github.com/$repo/actions/runs/$id; wait with gh-wait.sh run $id --repo $repo" >&2
    exit 0
  fi
  sleep 4
done
echo "ci-one.sh: no one.yml run appeared for $sel at ${head:0:9} within two minutes" >&2
exit 1
