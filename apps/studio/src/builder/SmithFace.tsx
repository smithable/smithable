// Smith's badge beside the chat box, in the header and on the first look: one face per mood,
// moving a little (smith-face.ts).
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import badge from "../brand/smith/smith-badge.webp";
import {
  animate,
  FRAMES,
  type Frame,
  type Mood,
  poseOf,
  type Run,
  runAfter,
  still,
} from "./smith-face";

export type { Mood };

const LESS_MOTION = "(prefers-reduced-motion: reduce)";
const lessMotion = () => window.matchMedia(LESS_MOTION).matches;
const onLessMotion = (changed: () => void) => {
  const query = window.matchMedia(LESS_MOTION);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** Smith at 48 px: one frame of the sprite (styles.css .smith-badge). */
export function SmithFace({ mood, explaining = false }: { mood: Mood; explaining?: boolean }) {
  const pose = poseOf(mood, explaining);
  const calm = useSyncExternalStore(onLessMotion, lessMotion, () => false);
  const [frame, setFrame] = useState<Frame>(() => still(pose));
  const last = useRef<Run>(undefined);
  // Before paint, so a new pose never shows its held face ahead of its blink.
  useLayoutEffect(() => {
    const run = runAfter(last.current, pose, calm);
    last.current = run;
    return animate(pose, run.was, calm, setFrame, document);
  }, [pose, calm]);
  return (
    <span
      data-mood={mood}
      data-frame={frame}
      aria-hidden="true"
      className="smith-badge block size-12 shrink-0"
      style={{
        backgroundImage: `url(${badge})`,
        backgroundPositionX: `${(FRAMES.indexOf(frame) * 100) / (FRAMES.length - 1)}%`,
      }}
    />
  );
}
