import type { Project } from "./api";
import { lookSeenKey } from "./first-look";
import { doneKey, presentedKey } from "./guide";

const keys = { welcome: presentedKey, guide: doneKey, look: lookSeenKey };

/** Local Studio can serve different projects at the same origin. Hosted storage is per origin. */
export function onboardingProject(project: Pick<Project, "name" | "localDir">): string {
  return project.localDir ?? project.name;
}

/** Older local marks used the name. Move them once so a second directory cannot inherit them. */
export function restoreLocalOnboarding(project: Pick<Project, "name" | "localDir">): void {
  if (!project.localDir || project.localDir === project.name) return;
  const dir = project.localDir;
  try {
    for (const key of [presentedKey, doneKey]) {
      const legacy = key(project.name);
      if (localStorage.getItem(legacy) !== "1") continue;
      localStorage.setItem(key(dir), "1");
      localStorage.removeItem(legacy);
    }
  } catch {
    // The browser may have disabled storage.
  }
}

export function seenOnboarding(part: keyof typeof keys, project: string): boolean {
  try {
    return localStorage.getItem(keys[part](project)) === "1";
  } catch {
    return false;
  }
}

export function finishOnboarding(part: keyof typeof keys, project: string): void {
  try {
    localStorage.setItem(keys[part](project), "1");
  } catch {
    // The browser may have disabled storage.
  }
}
