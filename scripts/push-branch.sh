#!/usr/bin/env bash
# Keep the normal pre-push checks while avoiding an SSH receive-pack that can time out during them.
set -euo pipefail
if [ "$#" -ne 0 ]; then
  echo "Usage: bash scripts/push-branch.sh (pushes the checked-out branch to origin over HTTPS)" >&2
  exit 2
fi

branch=$(git symbolic-ref --quiet HEAD) || {
  echo "push-branch: check out the branch to push first." >&2
  exit 1
}
case "$branch" in
  refs/heads/main|refs/heads/master) echo "push-branch: push a pull request branch." >&2; exit 1 ;;
  refs/heads/*) ;;
  *) echo "push-branch: HEAD does not name a local branch." >&2; exit 1 ;;
esac
origin=$(git remote get-url --push --all origin)
case "$origin" in
  git@github.com:*) repo=${origin#git@github.com:} ;;
  ssh://git@github.com/*) repo=${origin#ssh://git@github.com/} ;;
  https://github.com/*) repo=${origin#https://github.com/} ;;
  *) repo= ;;
esac
if [[ ! "$repo" =~ ^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$ ]]; then
  echo "push-branch: expected a single GitHub push URL for origin." >&2
  exit 1
fi

# These credentials apply to this command only. The URL and command line contain no token.
exec git -c credential.https://github.com.helper= \
  -c 'credential.https://github.com.helper=!gh auth git-credential' \
  push -- "https://github.com/$repo" "HEAD:$branch"
