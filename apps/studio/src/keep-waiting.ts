import type { Project } from "./api";

/**
 * A project fetched again, with the waiting requests as the page has them: those follow the
 * "waiting" events, and a fetch answered just before a request was taken would put it back.
 * What has not changed keeps its object, and a project that has not changed at all is the one
 * shown: the spec is not read again and nothing re-renders for a fetch that brought nothing new
 * (a change is fetched when it is made and again when the app has it, A 121).
 */
export function keepWaiting(shown: Project | undefined, next: Project): Project {
  if (!shown) return next;
  const merged = { ...next, waiting: shown.waiting } as Record<string, unknown>;
  const before = shown as unknown as Record<string, unknown>;
  // Over both projects' keys: one missing on a side is undefined there (the first project has no
  // waiting key yet), which compares like any value.
  let same = true;
  for (const key of new Set([...Object.keys(merged), ...Object.keys(before)])) {
    if (JSON.stringify(merged[key]) === JSON.stringify(before[key])) merged[key] = before[key];
    else same = false;
  }
  return same ? shown : (merged as unknown as Project);
}
