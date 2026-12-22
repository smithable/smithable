// A change whose words are a stand-in ("placeholder") is no answer (T4771): a small model filled in
// the line a person reads before Apply with that one word, and the change showed nothing. It has
// given up without saying so, and the next model gets the request.
//
// Only a text that is nothing but a stand-in counts: a word an app may well have for its own (a
// model Todo, a status TBD) is left alone.

const STAND_IN =
  /^\W*(?:placeholder(?: (?:text|content|copy|note|here))?|(?:your |insert |add )?(?:text|content|copy)(?: goes)? here|lorem ipsum\b.*|\.{3}|…)\W*$/is;

/** A request for such a text by name: then it is what was asked for. */
const ASKED_FOR = /placeholder|lorem|dummy|filler/i;

/** The first text in a value that is only a stand-in. */
function standIn(value: unknown): string | undefined {
  if (typeof value === "string") return STAND_IN.test(value) ? value.trim() : undefined;
  if (!value || typeof value !== "object") return undefined;
  for (const part of Object.values(value)) {
    const found = standIn(part);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Why the change is refused, said for the model, or undefined: its note or a text in its
 * operations is only a stand-in. `asked`: the person's words, which may ask for one.
 */
export function placeholderIn(
  note: unknown,
  operations: { args?: unknown }[],
  asked: string,
): string | undefined {
  const inNote = typeof note === "string" ? standIn(note) : undefined;
  if (inNote !== undefined)
    return `the note is only "${inNote}". Say in it what you assumed, or leave it out, and check that the operations do what was asked`;
  if (ASKED_FOR.test(asked)) return undefined;
  const text = standIn(operations.map((step) => step.args));
  return text === undefined
    ? undefined
    : `a text in it is only "${text.slice(0, 60)}". Write the text itself, from the request and the app`;
}
