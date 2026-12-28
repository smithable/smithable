// Smithable app kit: a save sent again is answered with what the first one made. The form's id
// (once.ts) comes with the call; the same id from the same person with the same values is the same
// submission. Remembered in memory, by digest and for an hour: the app runs as one process (as
// limit.ts), nothing is stored, and a restart forgets it.
import { createHash } from "node:crypto";
import { getRequestHeader } from "@tanstack/react-start/server";
import type { Viewer } from "./access";
import { ONCE_HEADER } from "./once";

const SAME = 60 * 60_000;
/** The most kept at once: past it the oldest goes. */
const MOST = 10_000;
const sent = new Map<string, { until: number; done: Promise<unknown> }>();

/**
 * Runs `make` once for a submission; the same one again waits for the first and gets its answer.
 * One that was refused is forgotten, and may be sent again. What `make` returns is remembered, so
 * it returns no more than an id, a number or an address. Without an id each call runs.
 */
export function once<T>(
  viewer: Viewer | null,
  what: string,
  values: unknown,
  make: () => Promise<T>,
  id = getRequestHeader(ONCE_HEADER),
): Promise<T> {
  if (!id || id.length > 64) return make();
  const now = Date.now();
  // Kept in the order they came, so the first still good ends the sweep.
  for (const [key, { until }] of sent) {
    if (until > now && sent.size < MOST) break;
    sent.delete(key);
  }
  const key = createHash("sha256")
    .update(JSON.stringify([id, viewer?.id ?? null, what, values]))
    .digest("hex");
  const before = sent.get(key);
  if (before) return before.done as Promise<T>;
  const done = make();
  sent.set(key, { until: now + SAME, done });
  done.catch(() => sent.delete(key));
  return done;
}

/**
 * A record made once: the first answer is the record as made. A repeat reads it again as the
 * viewer may, and one they may not read, or that has gone since, is answered by its id alone.
 */
export async function onceRecord<T extends { id: number }>(
  viewer: Viewer | null,
  what: string,
  values: unknown,
  create: () => Promise<T>,
  read: (id: number) => Promise<unknown>,
  id?: string,
): Promise<T> {
  let made: T | undefined;
  const kept = await once(
    viewer,
    what,
    values,
    async () => {
      made = await create();
      return made.id;
    },
    id,
  );
  return made ?? (((await read(kept)) ?? { id: kept }) as T);
}
