// With 20 samples, at least three observations reach or exceed the nearest-rank p90.
const MIN_TIMED_CHANGES = 20;

function stats(list) {
  const sorted = list.toSorted((a, b) => a - b);
  const at = (q) => sorted[Math.ceil(q * sorted.length) - 1];
  return sorted.length ? { median: at(0.5), p90: at(0.9), max: sorted.at(-1) } : undefined;
}

export function summarizePreviewWaits(undoWaits, otherWaits, slack) {
  const undo = stats(undoWaits);
  const other = stats(otherWaits);
  const enough = undoWaits.length >= MIN_TIMED_CHANGES && otherWaits.length >= MIN_TIMED_CHANGES;
  const tooSlow = slack !== undefined && enough && undo.p90 > other.p90 + slack;
  const lines = [
    ["undos", undoWaits.length, undo],
    ["other changes", otherWaits.length, other],
  ]
    .filter(([, , wait]) => wait)
    .map(
      ([what, n, wait]) =>
        `Preview wait over ${n} ${what}: median ${wait.median} ms, p90 ${wait.p90} ms, max ${wait.max} ms.`,
    );
  if (slack !== undefined && !enough)
    lines.push(
      `Skipped the undo timing check. Need at least ${MIN_TIMED_CHANGES} timed changes in each group and got ${undoWaits.length} undos and ${otherWaits.length} other changes.`,
    );
  if (tooSlow)
    lines.push(
      `Undo's p90 ${undo.p90} ms is more than ${slack} ms above the other changes' ${other.p90} ms.`,
    );
  return { lines, tooSlow };
}
