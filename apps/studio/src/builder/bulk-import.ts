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
  /** Size and time of change: a file added again after a reload is known for the same one. */
  print?: string;
};
const printOf = (file: File) => `${file.size}:${file.lastModified}`;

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
const GONE = "This file is no longer in the media library. Add it again.";
const GONE_WAIT = "Making the file ready stopped. Try again.";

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
  const watched = new Set<string>();

  const changed = () => {
    try {
      // Every unfinished entry is kept, and the last finished ones beside them.
      const done = entries.filter((e) => e.state === "ready" || e.state === "failed");
      const old = new Set(done.slice(0, -KEPT));
      storage?.setItem(STORE, JSON.stringify(entries.filter((e) => !old.has(e))));
    } catch {}
    for (const listener of listeners) listener();
  };
  const set = (key: string, patch: Partial<ImportEntry>) => {
    entries = entries.map((e) => (e.key === key ? { ...e, ...patch } : e));
    changed();
  };
  const fail = (key: string, why: string) => set(key, { state: "failed", why });

  // Waits for the service to make a file ready; this holds none of the three sending places.
  const finish = async (key: string, id: string) => {
    const ready = await service.ready(id).catch(() => ({ why: GONE_WAIT }));
    if ("why" in ready) return fail(key, ready.why);
    files.delete(key);
    set(key, { state: "ready" });
  };
  const one = async (entry: ImportEntry, file: File) => {
    const sent = await service.upload(file, entry.importId);
    if ("why" in sent) return fail(entry.key, sent.why);
    set(entry.key, { state: "processing", id: sent.id });
    void finish(entry.key, sent.id);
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
      const added: ImportEntry[] = [];
      for (const file of list) {
        // A file added again after a reload stopped it keeps its import id: the service may have
        // taken it just before, and then answers with the same item instead of a second one.
        // Only one unmistakable match: same name, size and time of change.
        const same = entries.filter(
          (e) =>
            e.state === "failed" &&
            e.name === file.name &&
            e.print === printOf(file) &&
            !files.has(e.key) &&
            !e.id,
        );
        const stopped = same.length === 1 ? same[0] : undefined;
        if (stopped) {
          files.set(stopped.key, file);
          entries = entries.map((e) =>
            e.key === stopped.key ? { ...e, state: "queued", why: undefined } : e,
          );
          continue;
        }
        const entry: ImportEntry = {
          key: newId(),
          importId: newId(),
          name: file.name,
          state: "queued",
          print: printOf(file),
        };
        files.set(entry.key, file);
        added.push(entry);
      }
      entries = [...entries, ...added];
      changed();
      pump();
    },
    /** Sends the failed files again, each under its own import id; the others stay as they are. */
    retry() {
      for (const e of entries.filter((e) => e.state === "failed"))
        if (files.has(e.key)) set(e.key, { state: "queued", why: undefined, id: undefined });
        // The service took it already: wait on it again rather than send it a second time.
        else if (e.id && e.why === GONE_WAIT) {
          set(e.key, { state: "processing", why: undefined });
          void finish(e.key, e.id);
        } else set(e.key, { why: STOPPED });
      pump();
    },
    /** Takes the finished and failed entries off the list; the library keeps what was imported. */
    clear() {
      entries = entries.filter((e) => e.state !== "ready" && e.state !== "failed");
      for (const key of files.keys()) if (!entries.some((e) => e.key === key)) files.delete(key);
      changed();
    },
    /**
     * After a reload: asks the service where the files it took are now, and waits on the ones
     * still being made ready. Asked once per store; a failed ask leaves them waiting.
     */
    async refresh() {
      const waiting = entries.filter(
        (e) => e.state === "processing" && e.id && !files.has(e.key) && !watched.has(e.key),
      );
      if (!waiting.length) return;
      for (const e of waiting) watched.add(e.key);
      // The service answers at most 50 ids at a time; one left out of its own answer is gone.
      const states = new Map<string, StoredFile | null>();
      for (let i = 0; i < waiting.length; i += 50) {
        const part = waiting.slice(i, i + 50);
        const answer = await service.states(part.map((e) => e.id as string));
        if (answer) for (const e of part) states.set(e.key, answer.get(e.id as string) ?? null);
      }
      for (const e of waiting) {
        const file = states.get(e.key);
        if (file === null) fail(e.key, GONE);
        else if (file?.state === "ready") set(e.key, { state: "ready" });
        else void finish(e.key, e.id as string);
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
        ...(typeof e.print === "string" ? { print: e.print } : {}),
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
