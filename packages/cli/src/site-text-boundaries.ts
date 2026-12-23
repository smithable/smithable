/**
 * Keeps the words of two separate controls apart (T3984): read as one text, a "Close" button and a
 * "Show more" link look like a person's name. A mark goes between words of two different buttons,
 * links or headings only, so a name inside one of them, across inline formatting, or between one
 * and the plain words beside it, is read as before.
 */

import type { HTMLElement, Node, TextNode } from "node-html-parser";

const CONTROL = /^(?:a|button|h[1-6])$/i;

export function separateControls(root: HTMLElement): HTMLElement {
  // The outermost control holding the last words read, if any.
  let last: Node | undefined;
  const walk = (node: HTMLElement, control: Node | undefined) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 1) {
        const element = child as HTMLElement;
        walk(element, control ?? (CONTROL.test(element.rawTagName) ? element : undefined));
      } else if (child.nodeType === 3 && (child as TextNode).rawText.trim()) {
        const text = child as TextNode;
        if (control && last && control !== last) text.rawText = ` · ${text.rawText}`;
        last = control;
      }
    }
  };
  walk(root, undefined);
  return root;
}
