// Whether a request came from speech (T4186), so Smith can say so to the model.

/** A stretch of a box that was dictated: from where, to where (T4186). */
export type Heard = [number, number];

/**
 * The stretches of a box that are still dictated after an edit (T4186). The edit is the selection
 * the person had when it began, when the box agrees with it (a paste over a selection, a deletion of
 * it), otherwise the one stretch that differs. What lies outside it stays, shifted by what was added
 * or removed; what lay inside it is typed or gone. Only where speech was heard is kept, never the words.
 */
export function afterEdit(
  spans: Heard[],
  before: string,
  after: string,
  selected?: Heard,
): Heard[] {
  let [from, to] = [0, 0];
  const [start, stop] = selected ?? [-1, -1];
  if (
    start >= 0 &&
    start <= stop &&
    stop <= before.length &&
    after.startsWith(before.slice(0, start)) &&
    after.endsWith(before.slice(stop)) &&
    after.length >= start + (before.length - stop)
  ) {
    [from, to] = [start, stop];
  } else {
    const most = Math.min(before.length, after.length);
    while (from < most && before[from] === after[from]) from++;
    let same = 0;
    while (
      same < most - from &&
      before[before.length - 1 - same] === after[after.length - 1 - same]
    )
      same++;
    to = before.length - same;
  }
  const moved = after.length - before.length;
  const kept: Heard[] = [];
  for (const [a, b] of spans) {
    if (a < from) kept.push([a, Math.min(b, from)]);
    if (b > to) kept.push([Math.max(a, to) + moved, b + moved]);
  }
  return kept.filter(([a, b]) => b > a);
}
