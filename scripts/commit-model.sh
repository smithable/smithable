#!/usr/bin/env bash
# The model a commit's Co-Authored-By lines name (T3449): the trailers' values on stdin, one a line; prints the first that
# names a model with its version ("Claude Opus 5.5 <...>") and exits 0. Exits 1 when none does, or when one says only
# "Claude". A person beside the model is fine. The known names are Claude's, and those in the file of readers' families
# beside the read records, which is kept outside the repository (scripts/sensitive-read.mjs reads the same file).
set -uo pipefail
claude="opus|sonnet|haiku|fable"
others=$(awk '$1 ~ /^[A-Za-z]+$/ { print tolower($1) }' "${SMITHABLE_READS:-$HOME/.local/state/smithable-reads}/reader-families" 2>/dev/null |
  grep -vxE "claude|codex|gpt|$claude" | paste -sd'|' -) # a family or a tool is no model
values=$(cat)
! grep -qiE '^claude[ 0-9.]*(<|$)' <<<"$values" || exit 1
grep -iE -m1 "^((claude +)?($claude)${others:+|$others}) +[0-9]+(\.[0-9]+)?( |<|$)" <<<"$values"
