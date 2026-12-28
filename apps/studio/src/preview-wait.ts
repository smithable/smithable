/** A change went through: the preview is updating, or late: still the page from before it. */
export type PreviewWait = "none" | "updating" | "late";

/**
 * The wait for the preview to reload with a change. A reload that has not come in `ms` is said to be
 * late, never taken as done; only the reload (`arrived`) ends the wait.
 */
export function previewWait(say: (wait: PreviewWait) => void, ms = 15_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    /** A change went through; a later one starts the wait again. */
    expect() {
      say("updating");
      clearTimeout(timer);
      timer = setTimeout(() => say("late"), ms);
    },
    /** The daemon took a change in, or the person reloaded the preview. */
    arrived() {
      clearTimeout(timer);
      say("none");
    },
    stop() {
      clearTimeout(timer);
    },
  };
}
