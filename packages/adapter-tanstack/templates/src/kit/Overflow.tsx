// Smithable app kit: a row of actions that stays short. Up to three show; more fold into a
// "More" menu, so a record or a selection with many actions does not crowd its page. In a
// list's row (`inRow`) two show; with three or more the first shows and the rest open beside
// a "…" button, in the row's own height, so a table's scrolling box does not cut them off.
import { ChevronDown, Ellipsis } from "lucide-react";
import { Children, createContext, useContext, useEffect, useRef, useState } from "react";
import { buttonVariants } from "#/components/ui/button";
import { focusAfter } from "./focus";
import { w } from "./words";

/**
 * The record whose row the buttons stand in, set by a list (ModelTable): each button's description,
 * so that twenty "Approve" in a row are told apart. Empty outside a list.
 */
export const RowName = createContext("");

export function Overflow({
  children,
  max = 3,
  inRow = false,
  all = false,
}: {
  children: React.ReactNode;
  max?: number;
  inRow?: boolean;
  /** Every action behind the "…" button, however few (a list's actions: menu, look-gap §4). */
  all?: boolean;
}) {
  const rowName = useContext(RowName);
  const menu = useRef<HTMLDetailsElement>(null);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const list = menu.current;
    if (!expanded || !list) return;
    const outside = (event: PointerEvent) => {
      if (!list.open || event.composedPath().includes(list)) return;
      list.open = false;
      focusAfter(() => list.querySelector("summary"));
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [expanded]);
  // Actions the viewer may not run render nothing and do not count.
  const items = Children.toArray(children);
  const shown = all ? 0 : inRow ? 2 : max;
  if (items.length <= shown) return <>{items}</>;
  const keep = all ? 0 : inRow ? 1 : max;
  return (
    <>
      {items.slice(0, keep)}
      <details
        ref={menu}
        data-part="more-actions"
        className="relative"
        onToggle={(event) => setExpanded(event.currentTarget.open)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || !event.currentTarget.open) return;
          // A modal or a filter the menu opened receives Escape first.
          if (event.currentTarget.querySelector("dialog[open], :popover-open")) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }}
      >
        <summary
          aria-label={inRow ? w.more : undefined}
          aria-description={rowName || undefined}
          className={`${buttonVariants({ variant: "outline", ...(inRow ? { size: "icon" } : {}) })} cursor-pointer list-none`}
        >
          {inRow ? <Ellipsis aria-hidden /> : w.more}
          {!inRow && <ChevronDown aria-hidden />}
        </summary>
        {/* Stays open while a choice in it asks for something (its dialog lives inside). */}
        <div
          className={
            inRow
              ? "absolute right-full top-1/2 z-30 mr-1 flex -translate-y-1/2 gap-1 pointer-coarse:gap-2 whitespace-nowrap rounded-md border bg-card p-1 text-card-foreground shadow-md"
              : "absolute right-0 top-full z-30 mt-1 flex min-w-48 flex-col items-stretch gap-1 pointer-coarse:gap-2 rounded-md border bg-card p-1 text-card-foreground shadow-md"
          }
        >
          {items.slice(keep)}
        </div>
      </details>
    </>
  );
}
