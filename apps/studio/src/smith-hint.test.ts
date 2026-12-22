import { expect, test } from "vitest";
import {
  guideIsDone,
  SMITH_HINT,
  type SmithHintState,
  smithHintEligible,
  smithHintKey,
} from "./smith-hint";

const clear: SmithHintState = {
  folded: true,
  making: false,
  busy: false,
  welcome: false,
  guideDone: true,
  guiding: false,
  guideStarted: false,
  lookDone: true,
  looking: false,
  walking: false,
  overlaid: false,
  dialog: false,
  question: false,
};

test("the hint is due when Smith is folded and nothing else has the person's attention", () => {
  expect(SMITH_HINT).toBe("Need a hand? Ask Smith");
  expect(smithHintEligible(clear)).toBe(true);
});

test("each thing that has the person's attention holds the hint back", () => {
  const holds: Partial<SmithHintState>[] = [
    { folded: false },
    { making: true },
    { busy: true },
    { welcome: true },
    { guideDone: false },
    { guiding: true },
    // A paused guide has started and not finished: it is still the guide's turn.
    { guideStarted: true },
    { lookDone: false },
    { looking: true },
    { walking: true },
    { overlaid: true },
    { dialog: true },
    { question: true },
  ];
  for (const hold of holds)
    expect(smithHintEligible({ ...clear, ...hold }), String(Object.keys(hold))).toBe(false);
});

test("the mark is the project's own: another project's is not this one's", () => {
  expect(smithHintKey("/apps/shop")).not.toBe(smithHintKey("/apps/another-shop"));
  expect(smithHintKey("Shop")).toBe(smithHintKey("Shop"));
});

test("a guide that ran to its end counts here even when the browser refused the mark", () => {
  const refused = { off: false, project: "/apps/shop", stored: false };
  expect(guideIsDone({ ...refused, finished: undefined })).toBe(false);
  expect(guideIsDone({ ...refused, finished: "/apps/shop" })).toBe(true);
  // Another project in the same page has not had its guide.
  expect(guideIsDone({ ...refused, finished: "/apps/other" })).toBe(false);
  expect(guideIsDone({ ...refused, finished: undefined, stored: true })).toBe(true);
  expect(guideIsDone({ ...refused, finished: undefined, off: true })).toBe(true);
});
