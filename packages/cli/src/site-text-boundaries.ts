/**
 * Keeps the words of separate parts of a page apart (T3984): read as one text, a "Close" button
 * and a "Show more" link look like a person's name. A mark goes where the words of a heading end or
 * begin, and between two different buttons or links, so a name inside one of them, across inline
 * formatting, or between a link and the plain words beside it, is read as before. The mark parts
 * names only: a role is still read as standing beside a name across it.
 */

import type { HTMLElement, TextNode } from "node-html-parser";

/** A visible character that is no letter, space or format mark, so that it survives cleaning. */
export const MARK = "¦";

const HEADING = /^h[1-6]$/i;
const CONTROL = /^(?:a|button)$/i;

/** The page's text with the marks in; the tree is left as it was. */
export function separatedText(root: HTMLElement): string {
  const marked: [TextNode, string][] = [];
  let last: HTMLElement | undefined;
  let started = false;
  const walk = (node: HTMLElement, part: HTMLElement | undefined) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 1) {
        const element = child as HTMLElement;
        const tag = element.rawTagName ?? "";
        // A heading is a part of its own also inside a link; otherwise the outermost control is.
        walk(element, HEADING.test(tag) ? element : (part ?? (CONTROL.test(tag) ? element : part)));
      } else if (child.nodeType === 3 && (child as TextNode).text.trim()) {
        const text = child as TextNode;
        const heading = (e: HTMLElement | undefined) => !!e && HEADING.test(e.rawTagName);
        if (started && part !== last && (heading(part) || heading(last) || (part && last))) {
          marked.push([text, text.rawText]);
          text.rawText = ` ${MARK} ${text.rawText}`;
        }
        last = part;
        started = true;
      }
    }
  };
  walk(root, undefined);
  const out = root.structuredText;
  for (const [text, raw] of marked) text.rawText = raw;
  return out;
}
