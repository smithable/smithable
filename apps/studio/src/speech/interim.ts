/**
 * Words heard but not final yet (T4350) sit at the end of Smith's box while they are spoken, and are taken out
 * again before the next interim or the final words go in. `shown` is what was last put there, separator included;
 * it is looked for from the end, so a word typed after it keeps its place and nothing typed is lost or doubled.
 */
export function withoutInterim(request: string, shown: string): string {
  if (!shown) return request;
  const at = request.lastIndexOf(shown);
  return at < 0 ? request : request.slice(0, at) + request.slice(at + shown.length);
}

/** The box with `heard` after what was typed, and what was added (to take out next time). */
export function withInterim(
  request: string,
  shown: string,
  heard: string,
): { request: string; shown: string } {
  const base = withoutInterim(request, shown);
  const words = heard.trim();
  const added = words ? `${base && !/\s$/.test(base) ? " " : ""}${words}` : "";
  return { request: base + added, shown: added };
}

/** The box when final words come in: the interim words out, then the final ones after what was typed. */
export function withFinal(
  request: string,
  shown: string,
  text: string,
): { typed: string; request: string } {
  const typed = withoutInterim(request, shown);
  const trimmed = typed.trim();
  return { typed, request: trimmed ? `${trimmed} ${text}` : text };
}
