import type { Project } from "./api";

/** A project read asked for before the latest beta event carries the beta file as it was then:
 * what is shown keeps the event's word, so a deleted beta.json does not come back (T2423). */
export function keepNewerBeta(shown: Project | undefined, next: Project, stale: boolean): Project {
  if (!shown || !stale) return next;
  const { beta: _, ...rest } = next;
  return shown.beta ? { ...rest, beta: shown.beta } : rest;
}
