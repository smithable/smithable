import { article, capitalize, lowerLabel } from "./naming.js";

/**
 * A model's show window (docs/design/show-window.md): each record may have a time to appear and a
 * time to go, kept beside the record as two hidden date-times; outside them only the people who
 * may change the record see it. The spec's word is kept here only, so a change of word (design
 * §9.1) is one line.
 */
export const WINDOW_KEY = "window";

/** What a window does, in words, for What it does and `validate --explain` (design §3). */
export function windowWords(label: string, plural: string): string {
  const one = capitalize(article(lowerLabel(label)));
  return `${one} may have a time to appear and a time to go. Outside them only the people who may change ${lowerLabel(plural)} see it.`;
}
