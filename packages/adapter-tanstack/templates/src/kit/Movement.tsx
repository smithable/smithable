import { Pause, Play } from "lucide-react";
import { type RefObject, useEffect } from "react";
import { cn } from "#/lib/utils";

// Intersection ratios measure area. A narrow slice can still show the full height.
function enough(entry: IntersectionObserverEntry) {
  const box = entry.intersectionRect;
  const full = entry.boundingClientRect.height;
  const view = window.visualViewport;
  const width = view
    ? Math.min(box.right, view.offsetLeft + view.width) - Math.max(box.left, view.offsetLeft)
    : box.width;
  const height = view
    ? Math.min(box.bottom, view.offsetTop + view.height) - Math.max(box.top, view.offsetTop)
    : box.height;
  return entry.isIntersecting && width > 0 && full > 0 && 3 * height > full;
}

/** Watch the visible box. A preference or print calls for the still, even when paused. */
export function watchMovement(
  box: HTMLElement,
  paused: boolean,
  change: (state: "run" | "hold" | "still") => void,
) {
  const less = matchMedia("(prefers-reduced-motion: reduce)");
  const print = matchMedia("print");
  const connection = (navigator as { connection?: EventTarget & { saveData?: boolean } })
    .connection;
  let active = true;
  let visible = false;
  const update = () => {
    if (!active) return;
    if (
      less.matches ||
      print.matches ||
      connection?.saveData ||
      getComputedStyle(box).getPropertyValue("--motion-slow").trim() === "0ms"
    )
      change("still");
    else change(visible && !paused && document.visibilityState === "visible" ? "run" : "hold");
  };
  const seen = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1);
      visible = !!last && enough(last);
      update();
    },
    { threshold: [0, 1 / 3] },
  );
  // Request a fresh clipped rectangle even when no area threshold is crossed. This also
  // accounts for clipping by scrolling ancestors and the step from exactly a third to more.
  const measure = () => {
    seen.unobserve(box);
    seen.observe(box);
  };
  seen.observe(box);
  const size = new ResizeObserver(measure);
  size.observe(box);
  const view = window.visualViewport;
  window.addEventListener("scroll", measure, true);
  window.addEventListener("resize", measure);
  view?.addEventListener("resize", measure);
  view?.addEventListener("scroll", measure);
  less.addEventListener("change", update);
  print.addEventListener("change", update);
  connection?.addEventListener?.("change", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    active = false;
    seen.disconnect();
    size.disconnect();
    window.removeEventListener("scroll", measure, true);
    window.removeEventListener("resize", measure);
    view?.removeEventListener("resize", measure);
    view?.removeEventListener("scroll", measure);
    less.removeEventListener("change", update);
    print.removeEventListener("change", update);
    connection?.removeEventListener?.("change", update);
    document.removeEventListener("visibilitychange", update);
  };
}

const CONTROLS =
  'a, button, input, select, textarea, label, summary, [role="button"], [contenteditable], [tabindex]:not([tabindex="-1"])';

/**
 * A click or tap on the moving picture, listened for on its section, since words and shade lie
 * over it. None on a link, a button or a field over it, with text marked, or after a drag.
 */
function watchClicks(box: HTMLElement, toggle: () => void) {
  const area = box.closest<HTMLElement>("section");
  if (!area) return;
  const marked = () => getSelection()?.isCollapsed === false;
  let from: { x: number; y: number; marked: boolean } | undefined;
  const press = (e: PointerEvent) => {
    from = { x: e.clientX, y: e.clientY, marked: marked() };
  };
  const click = (e: MouseEvent) => {
    const control = (e.target as Element).closest(CONTROLS);
    if (e.defaultPrevented || (control && control !== area && area.contains(control))) return;
    // The click that only takes a marking away is none either.
    if (marked() || from?.marked) return;
    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 6) return;
    const at = box.getBoundingClientRect();
    if (e.clientX < at.left || e.clientX > at.right || e.clientY < at.top || e.clientY > at.bottom)
      return;
    toggle();
  };
  area.addEventListener("pointerdown", press);
  area.addEventListener("click", click);
  // An iPhone would flash the whole section grey under each tap.
  area.style.setProperty("-webkit-tap-highlight-color", "transparent");
  return () => {
    area.removeEventListener("pointerdown", press);
    area.removeEventListener("click", click);
    area.style.removeProperty("-webkit-tap-highlight-color");
  };
}

/**
 * Stops and starts what moves in `box`: by a click on it, and by a button for keyboard and screen
 * reader, seen only while the keyboard is on it. There only while there is something to stop.
 */
export function MovementButton({
  box,
  paused,
  toggle,
  framed,
  label,
}: {
  box: RefObject<HTMLElement | null>;
  paused: boolean;
  toggle: () => void;
  framed?: boolean;
  label: string;
}) {
  useEffect(() => (box.current ? watchClicks(box.current, toggle) : undefined), [box, toggle]);
  return (
    <button
      type="button"
      data-part="film-pause"
      aria-label={label}
      onClick={toggle}
      className={cn(
        "absolute bottom-2 z-30 flex size-6 items-center justify-center rounded-full bg-black/70 text-white opacity-0 focus-visible:opacity-100 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black print:hidden",
        // Clear of the picture's mark (to its left, on a phone above it) and of the shortcuts over
        // the hero's foot.
        framed
          ? "left-3"
          : 'right-3 [[data-shortcuts]_&]:bottom-16 sm:[[data-hero]:has([data-part="ai-mark"])_&]:right-30 max-sm:[[data-hero]:has([data-part="ai-mark"])_&]:mb-8',
      )}
    >
      {paused ? <Play aria-hidden className="size-3" /> : <Pause aria-hidden className="size-3" />}
    </button>
  );
}
