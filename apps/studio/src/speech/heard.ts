// Whether a request came from speech (T4186), so Smith can say so to the model.

/**
 * Whether a box still holds dictated words after an edit (T4186): the edit left at least half of
 * the words that stood there (one corrected, text added around them); one that replaced them did not. The
 * words themselves are never kept, only whether the box came from speech.
 */
export function stillSpoken(before: string, after: string): boolean {
  const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const was = words(before);
  const left = words(after);
  if (!was.length || !left.length) return false;
  let kept = 0;
  for (const word of was) {
    const at = left.indexOf(word);
    if (at >= 0) {
      left.splice(at, 1);
      kept++;
    }
  }
  return kept * 2 >= was.length;
}
