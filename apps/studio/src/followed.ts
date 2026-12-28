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

/** How a check of the followed person waits: each read at most `readMs`, `tries` reads, `wait` between (T3990). */
export const FOLLOW_CHECK = { readMs: 8000, tries: 4, wait: 2000 };

/** The read's answer, or an error when it takes longer than `ms`; an answer that comes later is dropped. */
export function bounded<T>(ms: number, read: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the read took too long")), ms);
    read().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Up to `tune.tries` bounded runs, one at a time; `stale` once `current()` no longer holds, `unsure` when none answered. */
async function attempts<T>(
  run: () => Promise<T>,
  current: () => boolean,
  tune: typeof FOLLOW_CHECK,
): Promise<{ value: T } | { unsure: true } | { stale: true }> {
  for (let attempt = 0; attempt < tune.tries; attempt++) {
    if (!current()) return { stale: true };
    try {
      const value = await bounded(tune.readMs, run);
      return current() ? { value } : { stale: true };
    } catch {
      if (attempt < tune.tries - 1) await new Promise((r) => setTimeout(r, tune.wait));
    }
  }
  return current() ? { unsure: true } : { stale: true };
}

/** The sample users read again after a change: the answer, `unsure` when no read answered, `stale` when given up. */
export async function refreshPeople<T>(
  read: () => Promise<T>,
  current: () => boolean,
  tune = FOLLOW_CHECK,
): Promise<{ people: T } | { unsure: true } | { stale: true }> {
  const got = await attempts(read, current, tune);
  return "value" in got ? { people: got.value } : got;
}

/**
 * Whether the followed person is still among the sample users, by reads that are each bounded, a few
 * of them, one at a time. `gone` is said only by a read that came back whole for this project while
 * `current()` still holds (the same person followed, the same project, the check not given up),
 * so a late answer of an earlier check, a hung read or another tab's change never restores the owner.
 * `unsure` when no read answered: the caller says so and offers to check again, it does not poll.
 */
export async function checkFollowed<T extends { project: string; ids: string[] }>(
  project: string,
  id: string,
  read: () => Promise<T>,
  current: () => boolean,
  tune = FOLLOW_CHECK,
): Promise<{ now: "here" | "gone" | "elsewhere" | "unsure" | "stale"; fresh?: T }> {
  // What each attempt read stays in that attempt: a read given up on may still answer, late.
  const got = await attempts(
    async () => {
      let fresh: T | undefined;
      const now = await followedNow(project, id, async () => {
        fresh = await read();
        return fresh;
      });
      return { now, fresh };
    },
    current,
    tune,
  );
  if ("value" in got) return got.value;
  return { now: "unsure" in got ? "unsure" : "stale" };
}
