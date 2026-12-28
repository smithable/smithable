import { cx } from "./ui";
import type { PhoneWindow } from "./windows";

/**
 * A phone's row of windows: the window shown fills the screen and the row follows a sideways
 * finger (A 173); vertical panning stays the content's. On a wide screen, the grid alone.
 */
export function PhoneRow({
  narrow,
  pan,
  children,
}: {
  narrow: boolean;
  pan: React.HTMLAttributes<HTMLDivElement>;
  children: React.ReactNode;
}) {
  // The same element on both sides of the breakpoint: a fragment on a wide screen made the grid
  // and the preview's frame anew at each crossing, and the preview was white while it reloaded.
  if (!narrow) return <div className="contents">{children}</div>;
  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden"
      style={{ touchAction: "pan-y" }}
      // A place brought into view (the guide's) must not scroll the row sideways: the row's
      // own transform says which window shows.
      onScroll={(e) => {
        e.currentTarget.scrollLeft = 0;
      }}
      {...pan}
    >
      {children}
    </div>
  );
}

const phonePaneNames = {
  smith: "Smith",
  preview: "the app",
  manual: "settings",
};

export function PhoneArrow({
  side,
  window,
  show,
}: {
  side: "left" | "right";
  window: PhoneWindow;
  show: (window: PhoneWindow) => void;
}) {
  const label = `Show ${phonePaneNames[window]}`;
  // As narrow as a generated app's phone gutter (20 px), so it covers no card; 44 px tall to tap
  // (T1656).
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => show(window)}
      className={cx(
        "absolute top-1/2 z-40 flex h-11 w-5 -translate-y-1/2 items-center justify-center border border-line bg-panel text-lg text-fg shadow-xs hover:bg-subtle focus-visible:outline-2 focus-visible:outline-accent",
        side === "left" ? "left-0 rounded-r" : "right-0 rounded-l",
      )}
    >
      <span aria-hidden="true">{side === "left" ? "‹" : "›"}</span>
    </button>
  );
}
