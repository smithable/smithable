# Sourced by scripts/gate.sh (T2817) and scripts/verify.sh (T2821).
# wait_for_load WHO SECONDS VAR: while the first figure of /proc/loadavg (GATE_LOADAVG names another file, for the
# tests) is at or above the cores, wait, polling every GATE_LOAD_POLL whole seconds (10), for SECONDS at most. SECONDS of
# 0, or one that is no number, turns the wait off. One line when it starts waiting and one when it goes on. VAR is the
# name of the setting, for the first line.
wait_for_load() {
  local who=$1 max=$2 var=$3 loadfile=${GATE_LOADAVG:-/proc/loadavg} poll=${GATE_LOAD_POLL:-10} cores from left
  [[ $max =~ ^[0-9]+$ ]] && max=$((10#$max)) && [ "$max" -gt 0 ] || return 0
  [[ $poll =~ ^[1-9][0-9]*$ ]] || poll=10
  cores=$(nproc 2> /dev/null || echo 8)
  loadnow() { cut -d' ' -f1 "$loadfile" 2> /dev/null || echo 0; }
  loadover() { awk -v l="$1" -v c="$cores" 'BEGIN { exit !(l >= c) }'; }
  loadover "$(loadnow)" || return 0
  echo "$who: load $(loadnow) on $cores cores: waiting for it to fall below the cores, $max seconds at most ($var)."
  from=$SECONDS
  while loadover "$(loadnow)" && left=$((max - SECONDS + from)) && [ "$left" -gt 0 ]; do
    [ "$left" -lt "$poll" ] || left=$poll
    sleep "$left"
  done
  echo "$who: went on after $((SECONDS - from)) seconds, load $(loadnow)."
}
