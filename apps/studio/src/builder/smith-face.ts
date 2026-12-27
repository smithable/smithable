// Which face Smith's badge shows for each mood, and how it moves (SmithFace.tsx draws it). The
// frames and timings are the approved sample's (T5037).

export type Mood =
  | "angry"
  | "confused"
  | "excited"
  | "happy"
  | "impatient"
  | "pointing"
  | "proud"
  | "sad"
  | "waiting"
  | "working";

/** The frames of brand/smith/smith-badge.webp, left to right. */
export const FRAMES = [
  "calm",
  "blink",
  "glance",
  "listen",
  "speaka",
  "speakb",
  "think",
  "pleased",
  "sorry",
  "half",
  "work",
  "workdown",
  "point",
  "listen_b",
  "think_b",
  "sorry_b",
  "glance_b",
  "point_b",
  "pleased_b",
] as const;
export type Frame = (typeof FRAMES)[number];

export type Pose = "calm" | "listen" | "think" | "speak" | "work" | "pleased" | "sorry" | "point";

const POSES: Record<Mood, Pose> = {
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

/** `explaining`: he is telling about the app, so a happy face speaks. */
export const poseOf = (mood: Mood, explaining = false): Pose =>
  mood === "happy" && explaining ? "speak" : POSES[mood];

type Held = Exclude<Pose, "speak">;
const face = (pose: Pose): Held => (pose === "speak" ? "calm" : pose);
/** The one still frame of a pose: what is shown when less motion is asked for. */
export const still = (pose: Pose): Frame => face(pose);
// Work is left and entered through the sunglasses sliding, never a blink of its own.
const shut = (pose: Held): Frame =>
  pose === "calm" ? "blink" : pose === "work" ? "half" : `${pose}_b`;

/** The frames to show in order, each with how long it is held (ms). It never ends. */
export function* moves(
  pose: Pose,
  was: Pose | undefined,
  random: () => number = Math.random,
): Generator<[Frame, number], never> {
  // Between two poses he blinks, so the face never jumps; before work the glasses slide down.
  if (pose === "work") {
    if (was && was !== "work") yield [shut(face(was)), 80];
    if (was !== "work") yield ["half", 130];
  } else if (was === "work") {
    yield ["half", 130];
    yield [shut(face(pose)), 80];
  } else if (was && was !== pose) {
    yield [shut(face(was)), 70];
    yield [shut(face(pose)), 80];
  }
  for (let round = 1; ; round++) {
    if (pose === "speak") {
      for (const f of ["speaka", "speakb", "speaka", "calm", "speaka", "speakb", "calm"] as const)
        yield [f, 110 + random() * 90];
      if (round % 3 === 0) yield ["blink", 110];
    } else if (pose === "work") {
      yield ["work", 1500 + random() * 900];
      yield ["workdown", 320 + random() * 180];
    } else {
      yield [pose, 2600 + random() * 2600];
      yield [shut(pose), 120];
      if (pose === "calm" && round % 3 === 0) {
        yield ["glance", 900];
        yield ["glance_b", 90];
      }
    }
  }
}

/** One run of the badge's effect: the pose it shows, and the one it moves from. */
export interface Run {
  pose: Pose;
  lessMotion: boolean;
  was: Pose | undefined;
}

/**
 * The run after `last`. React's Strict Mode runs a mount's effect twice in development: the same
 * run again moves from where the first one did, so the glasses still slide down.
 */
export const runAfter = (last: Run | undefined, pose: Pose, lessMotion: boolean): Run =>
  last?.pose === pose && last.lessMotion === lessMotion
    ? last
    : { pose, lessMotion, was: last?.pose };

/** The part of the document that says whether the tab is seen. */
export type Seen = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

/** Shows a pose: the one still frame when less motion is asked for, else the moves from `was`. */
export function animate(
  pose: Pose,
  was: Pose | undefined,
  lessMotion: boolean,
  show: (frame: Frame) => void,
  page: Seen,
): () => void {
  if (!lessMotion) return play(moves(pose, was), show, page);
  show(still(pose));
  return () => {};
}

/** Shows the moves on a timer while the tab is seen; the returned function stops it. */
export function play(
  steps: Iterator<[Frame, number]>,
  show: (frame: Frame) => void,
  page: Seen,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const next = () => {
    const [frame, ms] = steps.next().value;
    show(frame);
    timer = page.hidden ? undefined : setTimeout(next, ms);
  };
  const seen = () => {
    clearTimeout(timer);
    if (!page.hidden) next();
  };
  page.addEventListener("visibilitychange", seen);
  next();
  return () => {
    clearTimeout(timer);
    page.removeEventListener("visibilitychange", seen);
  };
}
