# Sourced by scripts/gate.sh, scripts/merge-green.sh and .githooks/reference-transaction (T1947):
# while a gate or a merge runs on a worktree, a branch switch or a commit there changes what it
# tests or merges. Each holder writes <the worktree's git dir>/smithable-busy/<pid> and removes it
# as it ends; one whose process is gone (a kill, a reboot) is ignored, so nothing needs clearing.
# Only a linked worktree is marked: the main checkout is shared, and a mark there would stop
# everyone's `git worktree add -b`. The holder's own children are not refused.

busy_dir() {
  local own common
  own=$(cd "$(git rev-parse --git-dir 2>/dev/null)" 2>/dev/null && pwd -P) || return 1
  common=$(cd "$(git rev-parse --git-common-dir 2>/dev/null)" 2>/dev/null && pwd -P) || return 1
  [ "$own" != "$common" ] || return 1
  echo "$own/smithable-busy"
}

# The boot and the process's start time: a pid used again, after a reboot above all, is another.
busy_stamp() {
  local stat
  stat=$(cat "/proc/$1/stat" 2>/dev/null) || return 1
  # shellcheck disable=SC2086 # fields after the command's name, which may hold spaces
  set -- ${stat##*) }
  echo "$(cat /proc/sys/kernel/random/boot_id 2>/dev/null) ${20}"
}

busy_mark() {
  local dir stamp
  dir=$(busy_dir) || return 0
  # Without a stamp (no /proc) nothing is marked: an empty one would match any process gone.
  stamp=$(busy_stamp $$) || return 0
  mkdir -p "$dir" && printf '%s\n%s\n' "$stamp" "$1" > "$dir/$$" || return 0
  busy_file="$dir/$$"
  export SMITHABLE_BUSY_PIDS="${SMITHABLE_BUSY_PIDS:-} $$"
}

busy_unmark() { [ -z "${busy_file:-}" ] || rm -f "$busy_file"; }

# Prints who holds the worktree here, other than this process and those that started it.
busy_holder() {
  local dir file pid stamp live what
  dir=$(busy_dir) || return 1
  for file in "$dir"/*; do
    [ -f "$file" ] || continue
    pid=${file##*/}
    case " ${SMITHABLE_BUSY_PIDS:-} " in *" $pid "*) continue ;; esac
    { read -r stamp && read -r what; } < "$file" || continue
    live=$(busy_stamp "$pid") || continue
    [ "$stamp" = "$live" ] || continue
    # merge-green's own work: another merge-green that only waits here does not stop it.
    case $what in "${SMITHABLE_BUSY_IGNORE:-/}"*) continue ;; esac
    echo "$what, pid $pid"
    return 0
  done
  return 1
}
