#!/usr/bin/env bash
# Generates example apps and a fixture (custom action inputs, average charts) and type-checks them
# (T1790, T1791): a type error in a kit template or in generated code shows in no other step of a
# pull request's CI. Run after "pnpm build".
#   scripts/typecheck-app.sh [example…]   booking, kiosk, invoicing, custom-action-inputs and
#                                         product (without sign-in) when none is named
#   scripts/typecheck-app.sh --lock-only [example]   booking when none is named; no type check
# The first example's lockfile (everything its install pulled in) is read against the registry's
# release times (stack-release-age.mjs --lock, T2118): a version under a day old fails an install.
set -euo pipefail
repo=$(cd "$(dirname "$0")/.." && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
export GIT_AUTHOR_NAME=CI GIT_AUTHOR_EMAIL=ci@smithable.invalid
export GIT_COMMITTER_NAME=CI GIT_COMMITTER_EMAIL=ci@smithable.invalid
export npm_config_frozen_lockfile=false pnpm_config_frozen_lockfile=false
lock_only=no
if [ "${1:-}" = --lock-only ]; then lock_only=yes; shift; fi
if [ $# -eq 0 ]; then
  if [ $lock_only = yes ]; then set -- booking; else set -- booking kiosk invoicing custom-action-inputs product; fi
fi
first=$1
for example; do
  echo "typecheck-app: $example"
  if [ "$example" = custom-action-inputs ]; then
    mkdir "$dir/$example"
    cp "$repo/scripts/fixtures/$example/"*.yml "$dir/$example/"
    (cd "$dir/$example" && node "$repo/packages/cli/dist/bin.js" generate)
  else
    node "$repo/packages/cli/dist/bin.js" new "$dir/$example" --starter "$example" --admin owner@acme.dev
  fi
  [ $lock_only = yes ] || (cd "$dir/$example" && pnpm typecheck)
  if [ "$example" = "$first" ]; then
    [ -f "$dir/$example/pnpm-lock.yaml" ] || { echo "typecheck-app: $example has no pnpm-lock.yaml to read." >&2; exit 1; }
    node "$repo/scripts/stack-release-age.mjs" --lock "$dir/$example/pnpm-lock.yaml"
  fi
done
