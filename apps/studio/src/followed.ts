// Whom Studio's Follow signed the preview in as, kept for each project in this browser: the preview's
// session outlives a reload of Studio, so who it belongs to has to as well (T3805).
const key = (project: string) => `smithable:followed:${project}`;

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
  } catch {
    // No storage: known until the reload, as before.
  }
}
