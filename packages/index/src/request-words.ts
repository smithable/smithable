// Instruction words are data (core's languages/), shared by the narrow wording rules and the model
// router.
import { REQUEST_WORDS } from "@smithable/core";

const starts = (text: string, word: string) => text.startsWith(`${word} `);
const OPENERS = REQUEST_WORDS.flatMap((w) => w.openers).sort((a, b) => b.length - a.length);

export function stripRequestOpeners(text: string): string {
  for (;;) {
    const opener = OPENERS.find((word) => starts(text, word));
    if (!opener) return text;
    text = text.slice(opener.length).trim();
  }
}

/** Known change verbs can skip the question prompt. Showing information keeps its fallback. */
export function looksLikeInstruction(request: string): boolean {
  const text = stripRequestOpeners(request.trim().toLowerCase().replace(/\s+/g, " "));
  return REQUEST_WORDS.some((w) => w.verbs.some((verb) => starts(text, verb)));
}
