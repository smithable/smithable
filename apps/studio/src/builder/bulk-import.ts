// Bulk import into the owner's library (docs/design/media-library.md, step 3; T1890): every file
// has its own state, at most three are sent at once, and a retry sends only the failed ones under
// the import id each kept from its first try, so the service stores none of them twice. The batch
// lives outside the panel: closing it stops nothing and loses no finished file, and a reload finds
// the batch again in the tab's session storage. Importing places nothing on a page.
import type { StoredFile } from "./photo-library";

export type ImportState = "queued" | "uploading" | "processing" | "ready" | "failed";
export type ImportEntry = {
  key: string;
  importId: string;
  name: string;
  state: ImportState;
  why?: string;
  /** The library's id, once the service took the file. */
  id?: string;
};

type Answer<T> = Promise<T | { why: string }>;
export type ImportService = {
  upload: (file: File, importId: string) => Answer<{ id: string }>;
  ready: (id: string) => Answer<StoredFile>;
  states: (ids: string[]) => Promise<Map<string, StoredFile> | undefined>;
};

export const AT_ONCE = 3;
const KEPT = 50;
const STORE = "smithable.media-import";
const STOPPED = "The upload stopped when Studio was reloaded. Add the file again.";
const GONE = "This file is no longer in your library. Add it again.";

export function createImports(
  service: ImportService,
  {
    storage = sessionStore(),
    newId = () => crypto.randomUUID(),
  }: { storage?: Pick<Storage, "getItem" | "setItem"> | undefined; newId?: () => string } = {},
) {
  // Files are kept beside the entries, not in them: the entries are what session storage holds.
  const files = new Map<string, File>();
  const listeners = new Set<() => void>();
  let entries: ImportEntry[] = restore(storage);
  let running = 0;

  const changed = () => {
    try {
      storage?.setItem(STORE, JSON.stringify(entries.slice(-KEPT)));
    } catch {}
    for (const listener of listeners) listener();
  };
  const set = (key: string, patch: Partial<ImportEntry>) => {
    entries = entries.map((e) => (e.key === key ? { ...e, ...patch } : e));
    changed();
  };
  const fail = (key: string, why: string) => set(key, { state: "failed", why });

  const one = async (entry: ImportEntry, file: File) => {
    const sent = await service.upload(file, entry.importId);
    if ("why" in sent) return fail(entry.key, sent.why);
    set(entry.key, { state: "processing", id: sent.id });
    const ready = await service.ready(sent.id);
    if ("why" in ready) return fail(entry.key, ready.why);
    files.delete(entry.key);
    set(entry.key, { state: "ready" });
  };
  const pump = () => {
    while (running < AT_ONCE) {
      const next = entries.find((e) => e.state === "queued" && files.has(e.key));
      if (!next) return;
      const file = files.get(next.key) as File;
      running++;
      set(next.key, { state: "uploading", why: undefined });
      void one(next, file)
        .catch(() => fail(next.key, "The upload stopped. Try again."))
        .finally(() => {
          running--;
          pump();
        });
    }
  };

  return {
    entries: () => entries,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add(list: Iterable<File>) {
      const added = [...list].map((file) => {
        const entry: ImportEntry = {
          key: newId(),
          importId: newId(),
          name: file.name,
          state: "queued",
        };
        files.set(entry.key, file);
        return entry;
      });
      if (!added.length) return;
      entries = [...entries, ...added];
      changed();
      pump();
    },
    /** Sends the failed files again, each under its own import id; the others stay as they are. */
    retry() {
      for (const e of entries.filter((e) => e.state === "failed"))
        if (files.has(e.key)) set(e.key, { state: "queued", why: undefined, id: undefined });
        else set(e.key, { why: STOPPED });
      pump();
    },
    /** Takes the finished and failed entries off the list; the library keeps what was imported. */
    clear() {
      entries = entries.filter((e) => e.state !== "ready" && e.state !== "failed");
      for (const key of files.keys()) if (!entries.some((e) => e.key === key)) files.delete(key);
      changed();
    },
    /** After a reload: asks the service where the files it took are now. */
    async refresh() {
      const waiting = entries.filter((e) => e.state === "processing" && e.id && !files.has(e.key));
      if (!waiting.length) return;
      const states = await service.states(waiting.map((e) => e.id as string));
      if (!states) return;
      for (const e of waiting) {
        const file = states.get(e.id as string);
        if (!file) fail(e.key, GONE);
        else if (file.state === "ready") set(e.key, { state: "ready" });
        else if (file.state === "failed") {
          const ready = await service.ready(e.id as string);
          fail(e.key, "why" in ready ? ready.why : GONE);
        }
      }
    },
  };
}
export type Imports = ReturnType<typeof createImports>;

/** The entries a reload left: a file that was still being sent has no bytes any more. */
function restore(storage: Pick<Storage, "getItem"> | undefined): ImportEntry[] {
  let saved: unknown;
  try {
    saved = JSON.parse(storage?.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(saved)) return [];
  const STATES: ImportState[] = ["queued", "uploading", "processing", "ready", "failed"];
  return saved
    .filter(
      (e): e is ImportEntry =>
        !!e &&
        typeof e.key === "string" &&
        typeof e.importId === "string" &&
        typeof e.name === "string" &&
        STATES.includes(e.state),
    )
    .map((e) => {
      const entry: ImportEntry = {
        key: e.key,
        importId: e.importId,
        name: e.name,
        state: e.state,
        ...(typeof e.why === "string" ? { why: e.why } : {}),
        ...(typeof e.id === "string" ? { id: e.id } : {}),
      };
      if (entry.state === "queued" || entry.state === "uploading")
        return { ...entry, state: "failed", why: STOPPED };
      return entry;
    });
}

function sessionStore() {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}
