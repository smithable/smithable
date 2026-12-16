// Whom Studio's Follow signed the preview in as, kept for each project in this browser: the preview's
// session outlives a reload of Studio, so who it belongs to has to as well (T3805). Studio's tabs on a
// project share that session, so each hears of a follow or a sign-out in another.
const key = (project: string) => `smithable:followed:${project}`;
// The last write failed: what is stored says nothing, and the tab goes by what it knows itself.
let unkept = false;

export function keptFollowed(project: string): string | undefined {
  try {
    return localStorage.getItem(key(project)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Without an id nobody is followed any more. */
export function keepFollowed(project: string, id?: string): void {
  try {
    if (id) localStorage.setItem(key(project), id);
    else localStorage.removeItem(key(project));
    unkept = false;
  } catch {
    unkept = true;
  }
}

/** Whether no other tab has signed the preview out, or in as someone else, since this one followed them. */
export function stillFollowed(project: string, id: string): boolean {
  if (unkept) return true;
  try {
    return localStorage.getItem(key(project)) === id;
  } catch {
    return true;
  }
}

/**
 * Whether the followed person is really gone from the sample users. The list this tab has may be older
 * than a follow in another, so it is read again, and what is kept is looked at after the read.
 */
export async function followedNow(
  project: string,
  id: string,
  read: () => Promise<{ project: string; ids: string[] }>,
): Promise<"here" | "gone" | "elsewhere"> {
  const { project: of, ids } = await read();
  // Another project's list by now says nothing of this one's people.
  if (of !== project || !stillFollowed(project, id)) return "elsewhere";
  return ids.includes(id) ? "here" : "gone";
}

/** Tells of each change another tab makes; returns how to stop listening. */
export function onFollowedElsewhere(project: string, tell: (id?: string) => void): () => void {
  const listen = (e: StorageEvent) => {
    // No key: the whole storage was cleared.
    if (e.key === null || e.key === key(project)) tell(keptFollowed(project));
  };
  window.addEventListener("storage", listen);
  return () => window.removeEventListener("storage", listen);
}
