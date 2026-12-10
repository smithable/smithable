import { cx } from "./ui";

/** The arrows at the preview's edges: hide the window beside it for a while, and bring it back. */
export function PreviewArrows({
  left,
  right,
}: {
  left?: { hidden: boolean; toggle: () => void };
  right?: { hidden: boolean; toggle: () => void };
}) {
  const arrow = (side: "left" | "right", state: { hidden: boolean; toggle: () => void }) => {
    const points = (side === "left") !== state.hidden ? "‹" : "›";
    const name = `${state.hidden ? "Show" : "Hide"} the window on the ${side}`;
    return (
      <button
        type="button"
        aria-label={name}
        title={name}
        onClick={state.toggle}
        className={cx(
          "absolute top-1/2 z-10 flex h-10 w-4 -translate-y-1/2 items-center justify-center border border-line bg-panel text-xs text-muted shadow-xs hover:text-fg",
          side === "left" ? "left-0 rounded-r" : "right-0 rounded-l",
        )}
      >
        {points}
      </button>
    );
  };
  return (
    <>
      {left && arrow("left", left)}
      {right && arrow("right", right)}
    </>
  );
}
