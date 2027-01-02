import { expect, test } from "vitest";
import type { Making } from "./api";
import {
  completeVoiceWelcome,
  readVoiceWelcome,
  voiceWelcome,
  welcomeInputPaused,
} from "./voice-welcome";

const project = {
  key: "first",
  completed: undefined,
  making: undefined,
  asMade: true,
  known: false,
  enabled: true,
};
const building: Making = { stage: "building", description: "Test app", since: "2026-01-01" };

test("welcome stays up when construction finishes before Continue", () => {
  expect(voiceWelcome({ ...project, asMade: false, making: building })).toEqual({
    pending: true,
    visible: true,
    introduced: false,
  });
  expect(voiceWelcome(project)).toEqual({ pending: true, visible: true, introduced: false });
});

test("Continue unlocks the rest of making and the introduced project", () => {
  for (const making of [building, undefined]) {
    expect(voiceWelcome({ ...project, making, completed: "first" })).toEqual({
      pending: false,
      visible: false,
      introduced: true,
    });
  }
  expect(voiceWelcome({ ...project, key: "next", completed: "first" })).toEqual({
    pending: false,
    visible: false,
    introduced: false,
  });
});

test("build questions and failure take precedence without completing welcome", () => {
  const asking: Making = {
    ...building,
    stage: "asking",
    questions: [{ question: "Which records?", options: ["All"] }],
  };
  for (const making of [asking, { ...building, stage: "failed" } as const]) {
    expect(voiceWelcome({ ...project, making })).toEqual({
      pending: true,
      visible: false,
      introduced: false,
    });
  }
});

test("existing projects and the onboarding opt-out retain their existing entry paths", () => {
  for (const state of [{ asMade: false }, { known: true }, { enabled: false }]) {
    expect(voiceWelcome({ ...project, ...state })).toEqual({
      pending: false,
      visible: false,
      introduced: false,
    });
  }
});

test("the browser completion is only recorded by the explicit completion action", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
  expect(readVoiceWelcome(storage)).toBeUndefined();
  voiceWelcome(project);
  expect(readVoiceWelcome(storage)).toBeUndefined();
  completeVoiceWelcome("first", storage);
  expect(readVoiceWelcome(storage)).toBe("first");
});

test("denied storage leaves the open page free to hold the completion in memory", () => {
  const denied = () => {
    throw new Error("storage is disabled");
  };
  expect(readVoiceWelcome({ getItem: denied })).toBeUndefined();
  expect(() => completeVoiceWelcome("first", { setItem: denied })).not.toThrow();
  expect(voiceWelcome({ ...project, completed: "first" }).visible).toBe(false);
});

test("a transferred call stays paused through the walk and the pending guide", () => {
  const ready = { overlaid: false, walking: false, presented: true, guideStarted: true };
  for (const phase of [
    { presented: false },
    { overlaid: true },
    { walking: true },
    { guideStarted: false },
  ]) {
    expect(welcomeInputPaused({ ...ready, ...phase })).toBe(true);
  }
  expect(welcomeInputPaused(ready)).toBe(false);
});
