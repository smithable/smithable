// The hint beside Studio's folded Smith (T3980): "Need a hand? Ask Smith", shown once the first
// look and the guide are over, and gone for good after the person opens Smith on purpose.

export const SMITH_HINT = "Need a hand? Ask Smith";

/** Remembered per project, in the same place and under the same project name as the guide's mark. */
export const smithHintKey = (project: string) => `smithable:smith-hint:${project}`;

/** What the hint waits for. Every one of these is read from the state Studio already has. */
export type SmithHintState = {
  /** Smith is not on screen: folded, hidden or in a closed phone window. */
  folded: boolean;
  /** The app is being made. */
  making: boolean;
  /** A change is being applied, or Smith is waiting for the person's answer. */
  busy: boolean;
  /** The first-chat welcome is on (T3982). */
  welcome: boolean;
  /** The guide has been finished or switched off, and is not running or paused. */
  guideDone: boolean;
  guiding: boolean;
  guideStarted: boolean;
  /** The first look has been picked or skipped, or the app has none to pick. */
  lookDone: boolean;
  /** The look picker or editor is open. */
  looking: boolean;
  /** Smith's walk through the preview, or the presentation on the overlay. */
  walking: boolean;
  overlaid: boolean;
  /** A dialog, or Smith's own question, is open. */
  dialog: boolean;
  question: boolean;
};

/**
 * The guide is over for this project: switched off, run to its end in this page (kept in memory, as
 * a browser may refuse the mark), or marked in storage.
 */
export function guideIsDone({
  off,
  finished,
  project,
  stored,
}: {
  off: boolean;
  finished: string | undefined;
  project: string;
  stored: boolean;
}): boolean {
  return off || finished === project || stored;
}

export function smithHintEligible(s: SmithHintState): boolean {
  return (
    s.folded &&
    !s.making &&
    !s.busy &&
    !s.welcome &&
    s.guideDone &&
    !s.guiding &&
    !s.guideStarted &&
    s.lookDone &&
    !s.looking &&
    !s.walking &&
    !s.overlaid &&
    !s.dialog &&
    !s.question
  );
}
