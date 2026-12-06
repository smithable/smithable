import type { Project } from "./api";

/** A project read asked for before the latest beta event carries the beta file as it was then:
 * the event's word wins, even when no project was shown yet, so a deleted beta.json does not come
 * back (T2423). `latest` is that event's beta (null when the file is gone), or undefined when no
 * event came after the read was asked for. */
export function keepNewerBeta(
  next: Project,
  latest: { beta: Project["beta"] | null } | undefined,
): Project {
  if (!latest) return next;
  const { beta: _, ...rest } = next;
  return latest.beta ? { ...rest, beta: latest.beta } : rest;
}
