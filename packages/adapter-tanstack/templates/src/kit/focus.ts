// Smithable app kit: keep the place of someone working by keyboard.
import { useEffect, useRef } from "react";

/** A step replaces the previous one in place. Leave opening the page to the page itself: a step
 * not known yet (undefined) is followed by the one the page opens on. */
export function useStepFocus(step: string | number | undefined, selector: string) {
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current !== undefined && previous.current !== step)
      focusTarget(root.current?.querySelector<HTMLElement>(selector));
    previous.current = step;
  }, [step, selector]);
  return root;
}

function focusTarget(target: HTMLElement | null | undefined, options?: FocusOptions) {
  // Not from a framed app the person is not in (Studio's preview): that takes their keyboard.
  if (!target || !document.hasFocus()) return;
  if (target.tabIndex < 0) target.tabIndex = -1;
  target.focus(options);
}

/** Let React replace the button and close any dialog first. If the person has already
 * moved on while a request was in flight, leave the focus where they put it. */
export function focusAfter(find: () => HTMLElement | null | undefined, options?: FocusOptions) {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (
      active === document.body ||
      active?.matches(":disabled") ||
      active?.closest("dialog:not([open])")
    )
      focusTarget(find(), options);
  });
}

/** Follow a moved item, or after removal take the next one's button, the last one's
 * if there is no next one, and finally the button to add another. */
export function stripFocus(root: HTMLDivElement | null, index: number, move?: "earlier" | "later") {
  if (!root) return;
  focusAfter(() => {
    const rows = root.querySelectorAll("li");
    const row = rows[Math.min(index, rows.length - 1)];
    return row
      ? (row.querySelector<HTMLButtonElement>(`[data-part="${move ?? "remove"}"]:enabled`) ??
          row.querySelector<HTMLButtonElement>(
            "[data-part=earlier]:enabled, [data-part=later]:enabled",
          ))
      : root.querySelector<HTMLButtonElement>("button");
  });
}

/** Puts the focus on a field: its control, or the first one in a field of several (radio buttons, free times). */
export function focusField(id: string) {
  const field = document.getElementById(id);
  if (!field) {
    // A Markdown field in Preview has no control: it turns to its writing side first.
    const write = document.querySelector<HTMLElement>(`[data-writes="${id}"]`);
    if (!write) return;
    const before = document.activeElement;
    write.click();
    requestAnimationFrame(() => {
      // Someone who has tabbed on by now keeps their place.
      const active = document.activeElement;
      if (active === before || active === document.body) focusTarget(document.getElementById(id));
    });
    return;
  }
  const control = "a[href], button, input, select, textarea";
  const first = field.matches(control) ? field : field.querySelector<HTMLElement>(control);
  focusTarget(first ?? field);
}
