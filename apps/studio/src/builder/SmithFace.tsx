// Smith's badge beside the chat box, in the header and on the first look: one face per mood,
// moving a little (smith-face.ts).
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import badge from "../brand/smith/smith-badge.webp";
import { FRAMES, type Frame, type Mood, moves, type Pose, play, poseOf, still } from "./smith-face";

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
  const was = useRef<Pose>(undefined);
  // Before paint, so a new pose never shows its held face ahead of its blink.
  useLayoutEffect(() => {
    const from = was.current;
    was.current = pose;
    if (calm) return setFrame(still(pose));
    return play(moves(pose, from), setFrame, document);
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
