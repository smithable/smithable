import { identifier, kebab } from "@smithable/core";
import { stripRequestOpeners } from "../request-words.js";

/** Lowercase, one space between words, no final punctuation, and the polite openers gone. */
export function normalize(request: string): string {
  let text = request.trim().toLowerCase();
  // The final punctuation, however much of it (not a regex: `[.!?]+$` backtracks per character).
  let end = text.length;
  while (end > 0 && ".!?".includes(text[end - 1] as string)) end -= 1;
  text = text.slice(0, end).replace(/\s+/g, " ");
  text = stripRequestOpeners(text);
  return text.replace(/^(?:please|also|and) /, "").trim();
}

/** A name as words ("placedAt" → "placed at"), and a text as a sentence starts. */
export const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
export const sentence = (text: string) => (text[0]?.toUpperCase() ?? "") + text.slice(1);

const ARTICLE = /^(?:a|an|the|each|every|all|our|its|their|any) /;
export const dropArticles = (s: string) => {
  let out = s.trim();
  for (;;) {
    const next = out.replace(ARTICLE, "");
    if (next === out) return out;
    out = next;
  }
};

export const singular = (w: string) =>
  w.endsWith("ies") && w.length > 4
    ? `${w.slice(0, -3)}y`
    : /(?:ses|xes|ches|shes)$/.test(w)
      ? w.slice(0, -2)
      : w.endsWith("s") && !w.endsWith("ss")
        ? w.slice(0, -1)
        : w;

export const plural = (w: string) =>
  /[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : /(?:s|x|ch|sh)$/.test(w) ? `${w}es` : `${w}s`;

/** British spellings people type, in the US spelling names are written in. */
const american = (w: string) =>
  w
    .replace(/^catalogue$/, "catalog")
    .replace(/^colour/, "color")
    .replace(/^favourite/, "favorite");

/** The words of a name or phrase, lowercased, singular and US-spelled: "ClassTypes" → "class type". */
export const key = (s: string) =>
  kebab(dropArticles(s)).split("-").filter(Boolean).map(singular).map(american).join(" ");

/** "in progress" → "inProgress", for a value or a name said in words, as said (no singular). */
export const camel = (s: string) => identifier(dropArticles(s).trim());

export const list = (s: string) =>
  s
    .split(/,| and /)
    .map((x) => dropArticles(x))
    .filter(Boolean);
