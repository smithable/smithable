// Whether a request came from speech (T4186), so Smith can say so to the model.

/**
 * Whether a box is still dictated after an edit (T4186): only when the edit added words at its end or
 * its start and kept everything that stood there. Any other edit (a deletion, a correction in the
 * middle, a replacement, however much the new words overlap the old) leaves it as typed, so typed
 * words are never said to be dictated; the cost is that a corrected dictation is sent as before. The
 * words themselves are never kept, only whether the box came from speech.
 */
export function stillSpoken(before: string, after: string): boolean {
  return before !== "" && (after.startsWith(before) || after.endsWith(before));
}
