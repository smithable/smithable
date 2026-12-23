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
# That step as a commit has it, up to the next one or the end of its job.
scanner() { git show "$1:.github/workflows/ci.yml" | awk -v name="      - name: $WHOLE" '$0 == name { on = 1; print; next } /^      - |^ ? ?[^ ]/ { on = 0 } on'; }
none() { echo "secret-scan: the whole history, since $1." >&2; exit 0; }

# What GitHub answers is judged here, whole: `runs` prints main's scheduled runs, newest first, as "<id> <commit>";
# `run <id> <commit>` prints "scanned" when the scan passed in it no longer ago than MOST_HOURS, "redundant" when its
# scope job, green, found that commit already checked and skipped the rest, and otherwise why it proves nothing.
judge() {
  node -e '
    const [what, id, sha, whole, hours] = process.argv.slice(1);
    const answer = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    const say = (s) => { console.log(s); process.exit(0); };
    if (what === "runs") {
      const runs = answer.workflow_runs;
      if (!runs.every((r) => Number.isSafeInteger(r.id) && /^[0-9a-f]{40}$/.test(r.head_sha) && r.event === "schedule" && r.head_branch === "main")) process.exit(1);
      for (const r of runs.sort((a, b) => b.id - a.id)) console.log(r.id, r.head_sha);
      process.exit(0);
    }
    const jobs = answer.jobs;
    if (jobs.length !== answer.total_count) say("does not list all its jobs");
    if (!jobs.every((j) => String(j.run_id) === id && j.head_sha === sha)) say("lists jobs of another run");
    const only = (name) => { const js = jobs.filter((j) => j.name === name); return js.length === 1 ? js[0] : undefined; };
    const [scope, job] = [only("scope"), only("secrets")];
    if (!scope || !job) say("has no scope or secrets job");
    if (scope.conclusion !== "success") say(`has a scope job that says ${scope.conclusion ?? scope.status}`);
    if (job.status === "completed" && job.conclusion === "skipped") say("redundant");
    const steps = (job.steps ?? []).filter((s) => s.name === whole);
    if (steps.length !== 1) say("has no whole-history scan");
    if (steps[0].status !== "completed" || steps[0].conclusion !== "success") say(`has a scan that says ${steps[0].conclusion ?? steps[0].status}`);
    // The scan itself, not the run: a rerun of other jobs starts the run anew.
    const age = (Date.now() - Date.parse(steps[0].started_at)) / 3600000;
    say(age >= -0.1 && age <= Number(hours) ? "scanned" : `has a scan that is not from the last ${hours} hours`);
  ' "$1" "${2:-}" "${3:-}" "$WHOLE" "$MOST_HOURS"
}

proof() {
  local runs id sha said same=""
  [ "$(git rev-parse --is-shallow-repository)" = false ] || none "this clone is shallow"
  # What decides the scan is as main has it: a change of any of it is scanned the old way.
  git diff --quiet HEAD^1 HEAD -- .github/workflows/ci.yml .github/gitleaks.toml .gitleaksignore scripts/secret-scan.sh ||
    none "the pull request changes the scan or its rules"
  # Every state, not only the finished: a run whose scan has failed while its other jobs go on counts at once.
  runs=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?branch=main&event=schedule&per_page=10" | judge runs) ||
    none "main's runs could not be read"
  # The newest run decides. Only a redundant one is passed over, and only to the run before it on the same commit.
  while read -r id sha; do
    [ -n "$id" ] || continue
    [ -z "$same" ] || [ "$sha" = "$same" ] || none "main's last daily run skipped its scan, and the run before it was of another commit"
    said=$(gh api "repos/$GITHUB_REPOSITORY/actions/runs/$id/jobs?per_page=100" | judge run "$id" "$sha") || none "main's run $id could not be read"
    if [ "$said" = redundant ]; then same=$sha; continue; fi
    [ "$said" = scanned ] || none "main's last daily run, $id, $said"
    git merge-base --is-ancestor "$sha" "$main" 2>/dev/null || none "the commit main's scan passed, $sha, is not in this one's history"
    [ -n "$(scanner "$main")" ] && [ "$(scanner "$sha")" = "$(scanner "$main")" ] && git diff --quiet "$sha" "$main" -- .github/gitleaks.toml .gitleaksignore ||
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
  image=$(scanner "$main" | grep -oE 'ghcr\.io/gitleaks/gitleaks:[^ ]+')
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
