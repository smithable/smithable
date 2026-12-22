// A change whose words are a stand-in ("placeholder") is no answer (T4771): a small model filled in
// the line a person reads before Apply with that one word, and the change showed nothing. It has
// given up without saying so, and the next model gets the request.
//
// Only a text that is nothing but a stand-in counts, and only where words for people stand: the
// note, and what the operations on the app's texts write. A name or a choice may be such a word.

const only = (words: string) => new RegExp(`^[^\\p{L}\\p{N}]*(?:${words})[^\\p{L}\\p{N}]*$`, "isu");

const STAND_IN =
  "placeholder(?: (?:text|content|copy|here))?|(?:your |insert |add )?(?:text|content|copy)(?: goes)? here|(?:dummy|filler) text|lorem ipsum\\b.*";
const IN_TEXT = only(STAND_IN);
/** A note is never a hint in a field or a status, so more counts there. */
const IN_NOTE = only(
  `${STAND_IN}|insert .{1,40} here|(?:placeholder )?note|todo|tbd|dummy|\\.{3}|…|platshållar(?:e|text)|paikkamerkki|platzhalter(?:text)?`,
);

/** The operations that write what an app says, and those of their arguments that name a place. */
const WRITES = new Set(["setText", "setTexts", "setAssistantTexts", "setBusiness", "setItems"]);
const PLACES = new Set(["path", "page", "section", "language"]);

/**
 * The person asks for such a text: "with placeholder text", never "replace some placeholder text"
 * or "without using placeholder text".
 */
const ASKED_FOR =
  /(?<!\b(?:not|never|no|don['’]?t|without|avoid|stop|instead of|rather than)\s+(?:ever\s+)?)\b(?:with|use|using|add|put|write)\s+(?:in\s+)?(?:an?\s+|some\s+)?(?:(?:placeholder|dummy|filler)\s+(?:text|content|copy)|lorem ipsum)/i;

/** The first text in a value that is only a stand-in and that the request does not quote. */
function standIn(value: unknown, asked: string): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    const quoted = [`"${text}"`, `'${text}'`, `“${text}”`, `‘${text}’`, `”${text}”`, `«${text}»`];
    return IN_TEXT.test(text) && !quoted.some((q) => asked.toLowerCase().includes(q.toLowerCase()))
      ? text
      : undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  for (const [key, part] of Object.entries(value)) {
    const found = PLACES.has(key) ? undefined : standIn(part, asked);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Why the change is refused, said for the model, or undefined: its note or a text its operations
 * write is only a stand-in. `asked`: the request, which may ask for one.
 */
export function placeholderIn(
  note: unknown,
  operations: { op?: string; args?: unknown }[],
  asked: string,
): string | undefined {
  if (typeof note === "string" && IN_NOTE.test(note))
    return `the note is only "${note.trim().slice(0, 60)}". Say in it what you assumed, or leave it out, and check that the operations do what was asked`;
  if (ASKED_FOR.test(asked)) return undefined;
  const text = standIn(
    operations.filter((step) => WRITES.has(step.op ?? "")).map((step) => step.args),
    asked,
  );
  return text === undefined
    ? undefined
    : `a text in it is only "${text.slice(0, 60)}". Write the text itself, from the request and the app`;
}
