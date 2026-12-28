import { afterEach, expect, test, vi } from "vitest";
import {
  finishOnboarding,
  onboardingProject,
  restoreLocalOnboarding,
  seenOnboarding,
} from "./seen";

afterEach(() => vi.unstubAllGlobals());

test("dismissed welcome and look, and a finished guide, stay seen in the same project", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const first = { name: "Shop", localDir: "/apps/shop" };
  const second = { name: "Shop", localDir: "/apps/another-shop" };

  for (const part of ["welcome", "guide", "look"] as const) {
    expect(seenOnboarding(part, onboardingProject(first))).toBe(false);
    finishOnboarding(part, onboardingProject(first));
    expect(seenOnboarding(part, onboardingProject({ ...first }))).toBe(true);
    expect(seenOnboarding(part, onboardingProject(second))).toBe(false);
  }
  expect(storage.size).toBe(3);
});

test("older name-based marks move to the first local project opened with that name", () => {
  const storage = new Map([
    ["presented:Shop", "1"],
    ["guideDone:Shop", "1"],
    ["lookPickerSeen:/apps/shop", "1"],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key),
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  const first = { name: "Shop", localDir: "/apps/shop" };
  const second = { name: "Shop", localDir: "/other/shop" };
  restoreLocalOnboarding(first);
  restoreLocalOnboarding(second);
  for (const part of ["welcome", "guide", "look"] as const) {
    expect(seenOnboarding(part, onboardingProject(first))).toBe(true);
    expect(seenOnboarding(part, onboardingProject(second))).toBe(false);
  }
});
