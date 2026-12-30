#!/usr/bin/env bash
# Removes the folders tests, app checks and the lab left under /tmp (smithable-*, ui-lab-*): those
# older than 24 hours (SWEEP_MIN, in minutes) that no running process has as its working folder or
# holds a file in (best effort: a process that enters one after the look is not seen). So too the
# pictures of failed app walks (smithable-failure-*.png). SWEEP_DRY=1 only lists them. T2248.
set -u
root=$(realpath -- "${TMPDIR:-/tmp}") || exit 0
min="${SWEEP_MIN:-1440}"
# The old folders first: the look at every process's files is slow on a loaded machine (27 s,
# 2026-12-09), and gate.sh runs this on every call, so it is made only when there is something to sweep.
old=()
while IFS= read -r -d '' dir; do old+=("$dir"); done < <(find "$root" -mindepth 1 -maxdepth 1 \( -type d \( -name 'smithable-*' -o -name 'ui-lab-*' \) -o -type f -name 'smithable-failure-*.png' \) -mmin "+$min" -print0)
used=
[ "${#old[@]}" -eq 0 ] || used=$(for p in /proc/[0-9]*; do
  readlink "$p/cwd" 2>/dev/null
  for f in "$p"/fd/*; do readlink "$f" 2>/dev/null; done
done | sort -u)
n=0
for dir in "${old[@]}"; do
  # In use: a process's folder or open file is the folder itself or under it.
  printf '%s\n' "$used" | grep -qxF -- "$dir" && continue
  printf '%s\n' "$used" | grep -qF -- "$dir/" && continue
  # Still there and still old after the look: a folder made again at the same path is new.
  [ -n "$(find "$dir" -maxdepth 0 \( -type d -o -type f \) -mmin "+$min" 2>/dev/null)" ] || continue
  if [ -n "${SWEEP_DRY:-}" ]; then echo "would remove $dir"; else rm -rf -- "$dir"; fi
  n=$((n + 1))
done
echo "sweep-tmp: $n folder(s) ${SWEEP_DRY:+would be }removed from $root."
