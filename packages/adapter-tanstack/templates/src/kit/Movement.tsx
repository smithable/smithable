import { Pause, Play } from "lucide-react";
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

export function MovementButton({
  paused,
  toggle,
  framed,
  label,
}: {
  paused: boolean;
  toggle: () => void;
  framed?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      data-part="film-pause"
      aria-label={label}
      onClick={toggle}
      className={cn(
        "absolute bottom-3 z-30 flex size-10 items-center justify-center rounded-full bg-black/70 text-white focus-visible:outline-hidden hover:bg-black/80 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black print:hidden",
        // Clear of the picture's mark (bottom right) and of the shortcuts over the hero's foot.
        framed ? "left-3" : "right-3 [[data-shortcuts]_&]:bottom-16",
      )}
    >
      {paused ? <Play aria-hidden className="size-5" /> : <Pause aria-hidden className="size-5" />}
    </button>
  );
}
