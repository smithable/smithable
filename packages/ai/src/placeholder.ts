// A change whose words are a stand-in ("placeholder") is no answer (T4771): a small model filled in
// the line a person reads before Apply with that one word, and the change showed nothing. It has
// given up without saying so, and the next model gets the request.
//
// Only a text that is nothing but a stand-in counts, and only where words for people stand: the
// note, and what the operations on the app's texts write. A name or a choice may be such a word.
// "<UNKNOWN>" is no word of anybody's, so it counts in every argument (T7333).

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

/** A model's own mark for a value it was not given, "<UNKNOWN>" (T7333): in any argument. */
const MARK = /^<[^<>]{1,60}>$/u;

/** The firm's details are facts only the person knows, so there a word for "not known" counts too. */
const FACTS: Record<string, { said: string; label: string }> = {
  name: { said: "name", label: "name" },
  address: { said: "address", label: "address" },
  phone: { said: "phone number", label: "(?:tele)?phone(?: number)?|number" },
  email: { said: "email address", label: "e-?mail(?: address)?" },
  hours: { said: "opening hours", label: "(?:opening )?hours" },
};
const NOT_KNOWN = only(
  "unknown|not (?:given|known|provided|specified)|to be (?:added|announced|confirmed|decided)|tb[acd]|todo|n/?a",
);
/** A gap, or the detail's own name: the request says these without meaning them as the value. */
const isGap = (text: string, label: string) =>
  only(
    `${STAND_IN}|\\.{3}|…|_{3,}|x{3,}|(?:(?:your|our|the) )?(?:firm |company |business )?(?:${label})(?: here)?`,
  ).test(text);

const quotes = (asked: string, text: string) =>
  [`"${text}"`, `'${text}'`, `“${text}”`, `‘${text}’`, `”${text}”`, `«${text}»`].some((q) =>
    asked.toLowerCase().includes(q.toLowerCase()),
  );
const says = (asked: string, text: string) => asked.toLowerCase().includes(text.toLowerCase());

/** The name the person gave without quotes: "we are called The Name", or as the answer "(The Name)". */
const named = (asked: string, text: string) =>
  ["called ", "named ", "("].some((before) => says(asked, before + text));
/** Whether the request wants a detail gone: "we have no opening hours", "leave the address out". */
const unwanted = (asked: string, label: string) =>
  new RegExp(
    `\\b(?:no|without|remove|delete|hide|skip|clear|drop)\\s+(?:(?:the|our|any|a|an)\\s+)?(?:${label})\\b|\\b(?:leave|take)\\s+(?:out\\s+)?(?:(?:the|our)\\s+)?(?:${label})\\s+(?:out|away|off|empty)\\b`,
    "i",
  ).test(asked);

/** The first text in a value that is only a stand-in and that the request does not quote. */
function standIn(value: unknown, asked: string): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    return IN_TEXT.test(text) && !quotes(asked, text) ? text : undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  for (const [key, part] of Object.entries(value)) {
    const found = PLACES.has(key) ? undefined : standIn(part, asked);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The first mark for a value nobody gave, in any argument, that the request does not say. */
function markIn(value: unknown, asked: string): string | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    return MARK.test(text) && !says(asked, text) ? text : undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  for (const part of Object.values(value)) {
    const found = markIn(part, asked);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The firm's details a change sets to a stand-in ("<UNKNOWN>", "TBD", "...") nobody said. */
function emptyFacts(operations: { op?: string; args?: unknown }[], asked: string) {
  if (ASKED_FOR.test(asked)) return [];
  return operations.flatMap(({ op, args }) => {
    if (op !== "setBusiness" || !args || typeof args !== "object") return [];
    return Object.entries(args).flatMap(([key, value]) => {
      const fact = FACTS[key];
      if (!fact || typeof value !== "string") return [];
      const text = value.trim();
      const missing =
        ((MARK.test(text) || NOT_KNOWN.test(text)) && !says(asked, text)) ||
        (isGap(text, fact.label) &&
          !quotes(asked, text) &&
          !(key === "name" && named(asked, text)));
      return missing ? [{ said: fact.said, unwanted: unwanted(asked, fact.label) }] : [];
    });
  });
}

/** Those of them to ask the person for, in words: no model can know them (T7333). */
export const missingFacts = (operations: { op?: string; args?: unknown }[], asked: string) =>
  emptyFacts(operations, asked).flatMap((fact) => (fact.unwanted ? [] : [fact.said]));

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
  const gone = emptyFacts(operations, asked).find((fact) => fact.unwanted);
  if (gone)
    return `the firm's ${gone.said} is set to a word for "not known". The person wants it left out: set it to "", or leave it out of the change when the app has none`;
  const mark = markIn(
    operations.map((step) => step.args),
    asked,
  );
  if (mark !== undefined)
    return `a value in it is only "${mark}". Take the value from the request, the conversation or the app; when it stands nowhere there, ask the person for it with a question`;
  const text = standIn(
    operations.filter((step) => WRITES.has(step.op ?? "")).map((step) => step.args),
    asked,
  );
  return text === undefined
    ? undefined
    : `a text in it is only "${text.slice(0, 60)}". Write the text itself, from the request and the app`;
}
