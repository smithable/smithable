#!/usr/bin/env bash
# Removes the folders tests, app checks and the lab left under /tmp (smithable-*, ui-lab-*): those
# older than 24 hours (SWEEP_MIN, in minutes) that no running process has as its working folder or
# holds a file in (best effort: a process that enters one after the look is not seen). SWEEP_DRY=1
# only lists them. T2248.
set -u
root=$(realpath -- "${TMPDIR:-/tmp}") || exit 0
min="${SWEEP_MIN:-1440}"
used=$(for p in /proc/[0-9]*; do
  readlink "$p/cwd" 2>/dev/null
  for f in "$p"/fd/*; do readlink "$f" 2>/dev/null; done
done | sort -u)
n=0
while IFS= read -r -d '' dir; do
  # In use: a process's folder or open file is the folder itself or under it.
  printf '%s\n' "$used" | grep -qxF -- "$dir" && continue
  printf '%s\n' "$used" | grep -qF -- "$dir/" && continue
  if [ -n "${SWEEP_DRY:-}" ]; then echo "would remove $dir"; else rm -rf -- "$dir"; fi
  n=$((n + 1))
done < <(find "$root" -mindepth 1 -maxdepth 1 -type d \( -name 'smithable-*' -o -name 'ui-lab-*' \) -mmin "+$min" -print0)
echo "sweep-tmp: $n folder(s) ${SWEEP_DRY:+would be }removed from $root."
