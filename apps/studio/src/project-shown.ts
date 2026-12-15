import type { Project } from "./api";

/**
 * The project Studio shows: the latest, except that an app that is done waits on the making
 * screen while the "Which AI?" box is open over it. A failed making is still a making, so it shows
 * at once, behind the box.
 */
export function projectShown(
  shown: Project | undefined,
  latest: Project | undefined,
  boxOpen: boolean,
): Project | undefined {
  return boxOpen && shown?.making && latest && !latest.making ? shown : latest;
}
