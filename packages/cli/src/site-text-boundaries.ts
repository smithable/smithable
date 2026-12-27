/**
 * Keeps a label apart from the words before it (T3984): read as one text, a "Close" button and a
 * "Show more" link look like a person's name. A mark goes between two separate buttons, links or
 * headings only where the second reads as a label in sentence case. Everything else is read as it
 * was: a first and a last name in two of them are still one name, and missing a name is worse than
 * holding one too many. The mark parts names only: a role is still read across it.
 */

import type { HTMLElement, TextNode } from "node-html-parser";

/**
 * A private-use character no page writes, so that none of a page's own is ever taken out. It is no
 * letter, space or format mark, so that it survives cleaning.
 */
export const MARK = "\u{10FFFD}";

/** The text without its marks: the page as it reads, for every reader but the one of names. */
export const unmarked = (text: string) => text.replace(MARKS, "");

/** A mark as it is put in, after a space: one a page glued to its own word is never taken out. */
export const MARKS = /(?<=\s)\u{10FFFD} /gu;

// Holds a mark's place until it is seen whether the page has a space there.
const PLACE = "\u{10FFFC}";

const PART = /^(?:a|button|h[1-6])$/i;

/** A capitalised word and then a small one ("Show more", "The quickest way"): no surname alone. */
export const opensLabel = (text: string) => /^[\s"'“”‘’(]*\p{Lu}[\p{L}'’-]*\s+\p{Ll}/u.test(text);

const holds = (outer: HTMLElement, inner: HTMLElement) => {
  for (let node: HTMLElement | null = inner; node; node = node.parentNode)
    if (node === outer) return true;
  return false;
};

/**
 * Labels only a screen reader says ("Close", "Show more"), kept apart as buttons are (T5341): two
 * of them in a row are two controls. Other attributes, and a label after one, are read as before.
 */
export const separatedLabels = (attributes: { key: string; value: string }[]): string[] =>
  attributes.map(({ key, value }, i) =>
    key === "aria-label" && attributes[i - 1]?.key === key && opensLabel(value)
      ? `${MARK} ${value}`
      : value,
  );

/** The page's text with the marks in; the tree is left as it was. */
export function separatedText(
  root: HTMLElement,
  read = (element: HTMLElement) => element.structuredText,
): string {
  // A page that writes one of the two itself is left unmarked: nothing of its own is taken out.
  const whole = read(root);
  if (whole.includes(MARK) || whole.includes(PLACE)) return whole;
  const marked: [TextNode, string][] = [];
  let last: HTMLElement | undefined;
  const walk = (node: HTMLElement, part: HTMLElement | undefined) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 1) {
        const element = child as HTMLElement;
        walk(element, PART.test(element.rawTagName ?? "") ? element : part);
      } else if (child.nodeType === 3 && (child as TextNode).text.trim()) {
        const text = child as TextNode;
        // One inside the other is one label, however its words are wrapped.
        if (part && last && !holds(part, last) && !holds(last, part) && opensLabel(part.text)) {
          marked.push([text, text.rawText]);
          text.rawText = text.rawText.replace(/^\s*/, `$&${PLACE}`);
        }
        last = part;
      }
    }
  };
  walk(root, undefined);
  const out = read(root);
  for (const [text, raw] of marked) text.rawText = raw;
  // Only where there is a space already: no address or number without one is ever split.
  return out.replace(/(?<=\s)\u{10FFFC}/gu, `${MARK} `).replaceAll(PLACE, "");
}
