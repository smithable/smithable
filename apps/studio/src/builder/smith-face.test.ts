import { afterEach, expect, test, vi } from "vitest";
import {
  animate,
  type Frame,
  type Mood,
  moves,
  type Pose,
  play,
  poseOf,
  runAfter,
  type Seen,
  still,
} from "./smith-face";

const first = (pose: Pose, was: Pose | undefined, count: number) => {
  const steps = moves(pose, was, () => 0);
  return Array.from({ length: count }, () => steps.next().value);
};
const frames = (pose: Pose, was: Pose | undefined, count: number) =>
  first(pose, was, count).map(([f]) => f);

test("each mood has its face", () => {
  const faces: Record<Mood, Frame> = {
    waiting: "calm",
    happy: "calm",
    impatient: "listen",
    confused: "think",
    excited: "pleased",
    proud: "pleased",
    angry: "sorry",
    sad: "sorry",
    pointing: "point",
    working: "work",
  };
  for (const [mood, frame] of Object.entries(faces))
    expect(still(poseOf(mood as Mood))).toBe(frame);
});

test("a happy face speaks while he explains, and no other mood does", () => {
  expect(poseOf("happy", true)).toBe("speak");
  expect(poseOf("sad", true)).toBe("sorry");
  expect(still("speak")).toBe("calm");
  expect(frames("speak", undefined, 3)).toEqual(["speaka", "speakb", "speaka"]);
});

test("work starts with the glasses half down and then works and looks down in turn", () => {
  expect(frames("work", undefined, 5)).toEqual(["half", "work", "workdown", "work", "workdown"]);
  expect(frames("work", "point", 3)).toEqual(["point_b", "half", "work"]);
  expect(frames("sorry", "work", 3)).toEqual(["half", "sorry_b", "sorry"]);
});

test("between two poses he blinks, and a calm face glances every third time", () => {
  expect(frames("think", "calm", 4)).toEqual(["blink", "think_b", "think", "think_b"]);
  expect(frames("calm", undefined, 8)).toEqual([
    ...["calm", "blink", "calm", "blink", "calm", "blink"],
    ...["glance", "glance_b"],
  ]);
});

test("the same run again moves from where the first did, and a new pose from the last one", () => {
  const mounted = runAfter(undefined, "work", false);
  expect(mounted.was).toBeUndefined();
  // Strict Mode's second run of the mount effect: the glasses still slide down.
  const again = runAfter(mounted, "work", false);
  expect(frames(again.pose, again.was, 2)).toEqual(["half", "work"]);
  const sorry = runAfter(again, "sorry", false);
  expect(sorry.was).toBe("work");
  expect(runAfter(sorry, "sorry", false).was).toBe("work");
  // Motion switched on while he works: the glasses are on already.
  expect(runAfter(runAfter(undefined, "work", true), "work", false).was).toBe("work");
});

afterEach(() => {
  vi.useRealTimers();
});

test("nothing moves while the tab is hidden, and nothing is left running once stopped", () => {
  vi.useFakeTimers();
  let changed = () => {};
  const page = {
    hidden: false,
    addEventListener: (_: string, listener: () => void) => {
      changed = listener;
    },
    removeEventListener: () => {},
  };
  const shown: Frame[] = [];
  const stop = play(
    moves("work", "work", () => 0),
    (f) => shown.push(f),
    page as unknown as Seen,
  );
  vi.advanceTimersByTime(1500);
  expect(shown).toEqual(["work", "workdown"]);
  page.hidden = true;
  changed();
  vi.advanceTimersByTime(60_000);
  expect(shown).toEqual(["work", "workdown"]);
  page.hidden = false;
  changed();
  expect(shown).toEqual(["work", "workdown", "work"]);
  stop();
  expect(vi.getTimerCount()).toBe(0);
});

test("asked for less motion, each pose is one still frame and no timer runs", () => {
  vi.useFakeTimers();
  const page = { hidden: false, addEventListener: () => {}, removeEventListener: () => {} };
  const shown: Frame[] = [];
  for (const pose of ["work", "speak", "sorry"] as const)
    animate(pose, "calm", true, (f) => shown.push(f), page as unknown as Seen);
  expect(shown).toEqual(["work", "calm", "sorry"]);
  expect(vi.getTimerCount()).toBe(0);
});
