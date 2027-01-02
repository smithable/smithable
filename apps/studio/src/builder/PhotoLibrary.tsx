// The media library (docs/design/media-library.md, step 1; T1814): one overlay, opened from a
// section's settings to choose, or from the top bar to manage. The owner's library on the hosted
// service, with upload and delete; locally the project's own pictures (media-storage.md §6).
// Choosing hands the file back to the section's form, which runs setSectionPicture, or for a
// hero's video (kind video) setSectionFilm; a video is only ever stored (§7), so locally none is
// listed. Cancel or Escape leaves the form as it was and gives focus back to the opening control.
// Bulk import (step 3, T1890): several files dropped or picked at once, each with its own state;
// importing only adds to the library, and placing stays a choice in the grid.
import { type MediaPlace, slotName } from "@smithable/core";
import {
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createImports, type ImportEntry, type Imports } from "./bulk-import";
import { type CutoutPlace, CutoutRow } from "./CutoutRow";
import {
  emptyLibraryFilters,
  filterLibrary,
  type LibraryFilters,
  libraryFacets,
  libraryResultText,
} from "./library-filters";
import {
  type CatalogImage,
  deleteFile,
  failedBecause,
  grantFile,
  type Library,
  MEDIA_LIBRARY,
  readCatalog,
  readLibrary,
  readStates,
  type StoredFile,
  thumbnail,
  untilReady,
  uploadFile,
} from "./photo-library";
import { SuggestedRow } from "./SuggestedRow";

// One batch for the whole Studio tab: the panel closing stops no upload and loses no finished file.
let batch: Imports | undefined;
const imports = () => {
  batch ??= createImports({
    upload: (file, importId) => uploadFile(file, file, fetch, importId),
    ready: (id) => untilReady(id),
    states: (ids) => readStates(ids),
  });
  return batch;
};
const STATE_WORDS: Record<ImportEntry["state"], string> = {
  queued: "Waiting",
  uploading: "Sending",
  processing: "Making ready",
  ready: "Ready",
  failed: "Failed",
};

/**
 * The play badge over a video's still (T1814): a round badge with a play icon, no word, in neutral
 * black and white, never Studio's accent or the app's theme (T2268).
 */
const play = (
  <span
    aria-hidden="true"
    data-play-badge
    className="pointer-events-none absolute inset-0 flex items-center justify-center"
  >
    <span className="flex size-7 items-center justify-center rounded-full bg-black/60 text-white">
      <svg aria-hidden="true" viewBox="0 0 12 12" className="ml-0.5 size-3" fill="currentColor">
        <path d="M2 1.2v9.6L10.5 6z" />
      </svg>
    </span>
  </span>
);

/** Arrow keys move between the tiles (T1814): left and right by one, up and down by a row. */
export function tileStep(key: string, at: number, count: number, columns: number): number {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[key];
  if (step === undefined) return at;
  const next = at + step;
  return next < 0 || next >= count ? at : next;
}

const COLUMNS = 3;

type Focusable = { focus?: () => void; isConnected?: boolean; disabled?: boolean };
type Page = { body?: unknown; activeElement?: unknown };

/**
 * Everything outside the dialog is made inert while it is open (aria-modal alone leaves the page
 * behind it reachable): the siblings of each of its ancestors up to the body, except those inert
 * already. Returns the undo (T1842).
 */
export function inertAround(node: Element | null): () => void {
  const made: Element[] = [];
  for (let at = node; at?.parentElement; at = at.parentElement) {
    // Live regions (the toaster) stay out of it, so their announcements are still heard.
    for (const other of at.parentElement.children)
      if (other !== at && !(other as HTMLElement).inert && !other.getAttribute?.("aria-live")) {
        (other as HTMLElement).inert = true;
        made.push(other);
      }
    if (at.parentElement === at.ownerDocument?.body) break;
  }
  return () => {
    for (const other of made) (other as HTMLElement).inert = false;
  };
}

/** A control focus can go back to: still in the page, enabled, and not the page itself. */
export function canTakeFocus(element: Focusable | null | undefined, body?: unknown): boolean {
  return !!element?.focus && element !== body && element.isConnected !== false && !element.disabled;
}

/**
 * Focus back to the opener, or, when it was never focused (the body) or is gone or disabled, to
 * the fallback (the slot's Choose media), tried again while it is still disabled by the change
 * the choice made (T1842).
 */
export function returnFocus(
  opener: Focusable | null | undefined,
  fallback: () => Focusable | null | undefined,
  page: Page = {},
  later: (again: () => void) => void = (again) => setTimeout(again, 100),
  tries = 30,
): void {
  const { body } = page;
  const nowhere = () => !page.activeElement || page.activeElement === body;
  // A focus() that did not take (an opener inside a hidden part) counts as not focusable.
  if (canTakeFocus(opener, body)) {
    opener?.focus?.();
    if (page.activeElement === undefined || page.activeElement === opener) return;
  }
  const target = fallback();
  if (canTakeFocus(target, body)) target?.focus?.();
  // Retried only while focus is still nowhere: never taken from where the user moved it.
  else if (target && tries > 0)
    later(() => nowhere() && returnFocus(undefined, fallback, page, later, tries - 1));
}

export function PhotoLibrary({
  title = MEDIA_LIBRARY,
  current,
  choose,
  close,
  busy = false,
  wordsFirst,
  kind = "image",
  places,
  show,
  slots,
  chooseSeveral,
  subject,
  cutout,
  returnTo,
}: {
  /** The dialog's title: where a choice goes (page, section, slot), or the library itself. */
  title?: string;
  /** The section's file now (its asset or src), marked in the list. */
  current?: string | undefined;
  /** Hands a chosen file back to the section's form; left out, the library only manages files. */
  choose?: (picked: { asset: string } | { src: string }) => void;
  close: () => void;
  busy?: boolean;
  /** Why nothing may be placed yet (the section's words are missing), said before any upload. */
  wordsFirst?: string;
  /** What may be placed: a picture (the default), or a video for a hero's film. */
  kind?: "image" | "video";
  /** Managing, where the active revision shows each file (core's mediaPlaces), every use counted. */
  places?: MediaPlace[];
  /** Opens a use's section; given with places. */
  show?: (at: string[]) => void;
  /** Choosing for several places (a gallery's items), their names in order: one file per place. */
  slots?: string[];
  /** Hands the files picked for slots back, in slot order, each with what it shows. */
  /** It answers why the places could not be filled, and the library stays open with its picks. */
  chooseSeveral?: (
    picked: (({ asset: string } | { src: string }) & { alt: string })[],
  ) => Promise<string | undefined> | undefined;
  /** What the slot's picture shows, as recorded when it was placed: licensed suggestions of it. */
  subject?: string;
  /** Given where a licensed cut-out of the subject may go: a split hero's own picture. */
  cutout?: CutoutPlace | undefined;
  /** Where focus goes on close when the opener cannot take it: the slot's Choose media (T1842). */
  returnTo?: RefObject<HTMLElement | null>;
}) {
  const picking = Boolean(choose || slots);
  const [publicView, setPublicView] = useState(false);
  const [catalog, setCatalog] = useState<CatalogImage[] | { why: string }>();
  const [filters, setFilters] = useState(emptyLibraryFilters);
  const loadCatalog = async () => {
    setCatalog(undefined);
    setCatalog(await readCatalog());
  };
  // Choosing for several places: the files in the order picked, and what each shows.
  const [picks, setPicks] = useState<string[]>([]);
  const [alts, setAlts] = useState<Record<string, string>>({});
  // Managing, the tile picked to see what it is and where it is used.
  const [picked, setPicked] = useState<string>();
  const [library, setLibrary] = useState<Library>();
  const [said, setSaid] = useState<string>();
  const [working, setWorking] = useState<string>();
  const [deleting, setDeleting] = useState<StoredFile>();
  const deleteFrom = useRef<HTMLButtonElement>(null);
  const load = useCallback(async () => {
    const read = await readLibrary();
    if ("why" in read) setSaid(read.why);
    else setLibrary(read);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  // Older files, a page at a time (the service's cursor), after the ones shown.
  const older = async () => {
    if (!library?.hosted || !library.next) return;
    const cursor = library.next;
    const read = await readLibrary(fetch, cursor);
    if ("why" in read) return setSaid(read.why);
    if (!read.hosted) return;
    setLibrary((now) =>
      // A page asked for a list that was read again meanwhile is dropped.
      now?.hosted && now.next === cursor
        ? {
            ...read,
            files: [
              ...now.files,
              ...read.files.filter((f) => !now.files.some((n) => n.id === f.id)),
            ],
          }
        : now,
    );
  };
  const batchNow = useSyncExternalStore(imports().subscribe, imports().entries);
  // A reopened panel asks where the files of its batch are now.
  useEffect(() => {
    void imports().refresh();
  }, []);
  // Each file made ready shows in the grid.
  const readyCount = batchNow.filter((e) => e.state === "ready").length;
  useEffect(() => {
    if (readyCount) void load();
  }, [readyCount, load]);
  const [over, setOver] = useState(false);
  const dropped = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    if (!publicView && library?.hosted && event.dataTransfer.files.length)
      imports().add(event.dataTransfer.files);
  };
  const held = busy || !!working;
  const dialog = useRef<HTMLDivElement>(null);
  // Focus goes in on open and back to the opening control on close; the page behind is inert.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const undo = inertAround(dialog.current?.parentElement ?? null);
    dialog.current?.querySelector<HTMLElement>("[data-library-close]")?.focus();
    return () => {
      undo();
      returnFocus(opener, () => returnTo?.current, document);
    };
  }, [returnTo]);
  const cancelDelete = () => {
    setDeleting(undefined);
    if (deleteFrom.current?.isConnected) deleteFrom.current.focus();
    else dialog.current?.querySelector<HTMLElement>("[data-library-close]")?.focus();
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      // The delete confirmation closes first; the library on the next Escape.
      return deleting ? cancelDelete() : close();
    }
    // Tab stays inside the dialog: past the last control it comes back to the first.
    if (event.key === "Tab") {
      const all = [
        ...(dialog.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input:not(:disabled), select:not(:disabled)",
        ) ?? []),
      ];
      const edge = event.shiftKey ? all[0] : all[all.length - 1];
      if (all.length && document.activeElement === edge) {
        event.preventDefault();
        (event.shiftKey ? all[all.length - 1] : all[0])?.focus();
      }
      return;
    }
    // A disabled tile cannot take focus, so the arrow keys step over it.
    const tiles = [
      ...(dialog.current?.querySelectorAll<HTMLElement>("[data-library-tile]:not(:disabled)") ??
        []),
    ];
    const at = tiles.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const next = tileStep(event.key, at, tiles.length, COLUMNS);
    if (next === at) return;
    event.preventDefault();
    tiles[next]?.focus();
  };
  // Closed or gone (another section chosen): a wait that ends later places nothing.
  const open = useRef(true);
  const placing = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // A file of the owner's library is granted to this project before it is placed here.
  const place = async (file: StoredFile) => {
    setSaid(undefined);
    setDeleting(undefined);
    if (wordsFirst) return setSaid(wordsFirst);
    if (!file.here) {
      setWorking(`Bringing ${file.name} into this app…`);
      const granted = await grantFile(file.id);
      if (!open.current) return;
      setWorking(undefined);
      if (!granted) return setSaid(`${file.name} could not be used here. Try again in a moment.`);
    }
    choose?.({ asset: file.id });
  };

  // A file picked again is unpicked; one more than the places is refused, said, never dropped.
  const toggle = (key: string, room: number) => {
    setSaid(undefined);
    if (picks.includes(key)) return setPicks(picks.filter((k) => k !== key));
    if (picks.length >= room)
      return setSaid(`All ${room} places have a picture. Unpick one to choose another.`);
    setPicks([...picks, key]);
  };

  // The picked files, each granted to this project first, handed back in the order picked.
  const placeSeveral = async () => {
    // A second click in the same tick, before working shows, starts nothing.
    if (placing.current) return;
    setSaid(undefined);
    if (picks.some((key) => !alts[key]?.trim()))
      return setSaid("Say first what each picture shows.");
    const files = picks.map((key) => library?.files.find((f) => keyOf(f) === key));
    // A pick no longer listed (deleted meanwhile) is never sent as a stored file (T1861).
    if (files.some((file) => !file))
      return setSaid("A picked file is no longer in the library. Unpick it and choose again.");
    // Held from the first grant to the answer, so no click slips in between (T1861); always let go.
    setWorking("Placing the pictures…");
    placing.current = true;
    try {
      for (const file of files) {
        if (!file || typeof file === "string" || file.here) continue;
        setWorking(`Bringing ${file.name} into this app…`);
        const granted = await grantFile(file.id);
        if (!open.current) return;
        if (!granted) return setSaid(`${file.name} could not be used here. Try again in a moment.`);
      }
      setWorking("Placing the pictures…");
      const failed = await chooseSeveral?.(
        picks.map((key, index) => {
          const file = files[index];
          const alt = (alts[key] ?? "").trim();
          return typeof file === "string" ? { src: file, alt } : { asset: key, alt };
        }),
      );
      if (failed && open.current) setSaid(failed);
    } catch {
      if (open.current) setSaid("The pictures could not be placed. Try again in a moment.");
    } finally {
      placing.current = false;
      if (open.current) setWorking(undefined);
    }
  };

  const remove = async (file: StoredFile) => {
    setDeleting(undefined);
    setWorking(`Deleting ${file.name}…`);
    const gone = await deleteFile(file.id);
    if (!open.current) return;
    setWorking(undefined);
    if (!gone) setSaid(`${file.name} could not be deleted. Try again in a moment.`);
    void load();
  };

  const ownFiles = library && (library.hosted || kind === "image") ? library.files : [];
  const files = ownFiles.map((file) => ({
    ...(typeof file === "string" ? { name: file.slice("images/".length) } : file),
    file,
  }));
  const publicImages = Array.isArray(catalog) ? catalog : [];
  const visibleCatalog = publicView ? filterLibrary(publicImages, filters) : [];
  const visibleFiles = publicView ? [] : filterLibrary(files, filters);
  const source = publicView ? publicImages : files;
  const count = publicView ? visibleCatalog.length : visibleFiles.length;
  const partial = !publicView && library?.hosted === true && library.more;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="media-library-title"
        className="max-h-full w-full max-w-lg space-y-2 overflow-y-auto rounded border border-line bg-panel p-3 shadow-lg"
        data-photo-library
        data-library-mode={picking ? "choose" : "manage"}
        data-library-drop={over ? "over" : undefined}
        onKeyDown={keys}
        onDragOver={(event) => {
          if (!library?.hosted) return;
          event.preventDefault();
          if (!publicView) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={dropped}
      >
        <header className="sticky -top-3 z-10 -mx-3 -mt-3 flex items-center gap-2 rounded-t bg-panel p-3">
          <h3 id="media-library-title" className="text-sm font-medium">
            {title}
          </h3>
          {!publicView && library?.hosted && (
            <label className="ml-auto cursor-pointer rounded border border-line px-2 py-1 text-sm hover:bg-subtle focus-within:ring-2 focus-within:ring-accent has-[:disabled]:opacity-60">
              Upload
              <input
                type="file"
                multiple
                accept={
                  !picking
                    ? "image/*,.mp4,video/mp4"
                    : kind === "video"
                      ? ".mp4,video/mp4"
                      : "image/*"
                }
                className="sr-only"
                disabled={held}
                onChange={(event) => {
                  setSaid(undefined);
                  if (event.target.files) imports().add(event.target.files);
                  event.target.value = "";
                }}
              />
            </label>
          )}
          <button
            type="button"
            data-library-close
            className={`${!publicView && library?.hosted ? "" : "ml-auto "}rounded border border-line px-2 py-1 text-sm hover:bg-subtle`}
            onClick={close}
          >
            {picking ? "Cancel" : "Close"}
          </button>
        </header>
        {!picking && kind === "image" && (
          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">Image source</legend>
            <button
              type="button"
              aria-pressed={!publicView}
              className="rounded border border-line px-2 py-1 text-sm aria-pressed:bg-subtle aria-pressed:font-medium"
              onClick={() => {
                if (!publicView) return;
                setFilters(emptyLibraryFilters);
                setPublicView(false);
              }}
            >
              Your files
            </button>
            <button
              type="button"
              disabled={held}
              aria-pressed={publicView}
              className="rounded border border-line px-2 py-1 text-sm aria-pressed:bg-subtle aria-pressed:font-medium"
              onClick={() => {
                if (publicView) return;
                setFilters(emptyLibraryFilters);
                setDeleting(undefined);
                setOver(false);
                setPublicView(true);
                if (!catalog) void loadCatalog();
              }}
            >
              Public catalog
            </button>
          </fieldset>
        )}
        {source.length > 0 && (
          <LibraryFilterControls
            filters={filters}
            setFilters={setFilters}
            facets={libraryFacets(source)}
          />
        )}
        {(source.length > 0 || partial) && (
          <div className="flex flex-wrap items-center gap-2">
            <p aria-live="polite" className="text-xs text-quiet">
              {libraryResultText(
                count,
                source.length,
                partial,
                publicView ? "" : library?.hosted ? " in the media library" : " in the project",
              )}
            </p>
            {partial &&
              (library.next ? (
                <button
                  type="button"
                  className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle"
                  onClick={() => void older()}
                >
                  Show older files
                </button>
              ) : (
                <p className="text-xs text-quiet">Only your newest 500 files are shown.</p>
              ))}
          </div>
        )}
        {publicView && (
          <div>
            {!catalog ? (
              <p role="status" className="text-sm text-quiet">
                Reading the public catalog…
              </p>
            ) : "why" in catalog ? (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="text-sm text-red-700">
                  {catalog.why}
                </p>
                <button
                  type="button"
                  className="text-sm underline"
                  onClick={() => void loadCatalog()}
                >
                  Retry
                </button>
              </div>
            ) : catalog.length === 0 ? (
              <p className="text-sm text-quiet">The public catalog has no images yet.</p>
            ) : (
              <ul className="grid grid-cols-3 gap-2">
                {visibleCatalog.map((image) => (
                  <li key={image.id}>
                    <img
                      src={image.thumbnail}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-20 w-full rounded border border-line object-cover"
                    />
                    <p className="text-xs">{image.alt || image.subject || image.id}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {!publicView && !library && !said && (
          <p className="text-sm text-quiet">Reading the library…</p>
        )}
        {!publicView && library?.hosted && over && (
          <p className="rounded border border-dashed border-accent p-2 text-center text-sm">
            Drop the files to add them to the media library.
          </p>
        )}
        {!publicView && batchNow.length > 0 && <ImportList entries={batchNow} />}
        {kind === "video" && library?.hosted && (
          <p className="text-xs text-quiet">
            A video plays without its sound, at most 1080 high, 3 to 12 seconds long.
          </p>
        )}
        {choose && kind === "image" && subject && library?.hosted && (
          <SuggestedRow subject={subject} choose={choose} held={held} />
        )}
        {choose && kind === "image" && subject && library?.hosted && cutout && (
          <CutoutRow subject={subject} place={cutout} held={held} searched={source.length > 0} />
        )}
        {!publicView &&
          library &&
          (library.files.length === 0 || (!library.hosted && kind === "video")) && (
            <p className="text-sm text-quiet">
              {!library.hosted && kind === "video"
                ? "Videos are kept by the hosted service. Here, use Add a video."
                : library.hosted
                  ? choose
                    ? `No ${kind === "video" ? "videos" : "pictures"} yet. Upload one to use it here.`
                    : "No pictures or videos yet. Upload one to keep it here."
                  : "No pictures in public/images/ yet. Use Replace to add one."}
            </p>
          )}
        {slots && (
          <Several
            slots={slots}
            picks={picks}
            alts={alts}
            nameOf={(key) =>
              nameOf(
                library?.files.find((f) => keyOf(f) === key),
                key,
              )
            }
            setAlt={(key, alt) => setAlts({ ...alts, [key]: alt })}
            held={held}
            place={() => void placeSeveral()}
          />
        )}
        {/* Above the tiles and announced, so a picked file's uses are near and heard. */}
        <div aria-live="polite">
          {!publicView &&
            !picking &&
            picked &&
            library &&
            visibleFiles.some(({ file }) => keyOf(file) === picked) && (
              <Uses
                file={library.files.find((f) => (typeof f === "string" ? f : f.id) === picked)}
                places={(places ?? []).filter((p) => p.file === picked)}
                hosted={library.hosted}
                show={show}
              />
            )}
        </div>
        {library && visibleFiles.length > 0 && (library.hosted || kind === "image") && (
          <ul className="grid grid-cols-3 gap-2">
            {visibleFiles.map(({ file, name }) => {
              const key = typeof file === "string" ? file : file.id;
              const video = typeof file !== "string" && file.kind === "video";
              const failed = typeof file !== "string" && file.state === "failed";
              const made = typeof file === "string" || file.state === "ready";
              // Choosing, only a ready file of the slot's kind fills it; managing, every file shows.
              const fits = typeof file === "string" || file.kind === kind;
              const usable = made && (!picking || fits);
              const word = video ? "Video" : "Picture";
              const why = failed
                ? failedBecause((file as StoredFile).error)
                : !made
                  ? "Being made ready"
                  : picking && !fits
                    ? kind === "video"
                      ? "A picture cannot fill a video's place"
                      : "A video cannot fill a picture's place"
                    : undefined;
              const face = made ? (
                <span className="relative block">
                  <img src={thumbnail(file)} alt="" className="h-16 w-full rounded object-cover" />
                  {video && play}
                </span>
              ) : (
                <span
                  className="flex h-16 items-center justify-center text-xs text-quiet"
                  title={why}
                >
                  {failed ? "Could not be used" : "Being made ready"}
                </span>
              );
              return (
                <li key={key} className="space-y-1">
                  {slots ? (
                    <button
                      type="button"
                      data-library-tile
                      disabled={held || !made}
                      aria-pressed={picks.includes(key)}
                      aria-disabled={!usable || undefined}
                      aria-label={`${word}: ${name}${picks.includes(key) ? `, number ${picks.indexOf(key) + 1}` : ""}${why ? `. ${why}` : ""}`}
                      title={why}
                      className="relative block w-full rounded border border-line hover:ring-2 hover:ring-accent focus:ring-2 focus:ring-accent aria-pressed:ring-2 aria-pressed:ring-accent disabled:opacity-60 aria-disabled:opacity-60"
                      onClick={() => {
                        if (!usable) return setSaid(`${name}: ${why}.`);
                        toggle(key, slots.length);
                      }}
                    >
                      {face}
                      {picks.includes(key) && (
                        <span className="absolute top-1 left-1 rounded bg-accent px-1 text-xs text-white">
                          {picks.indexOf(key) + 1}
                        </span>
                      )}
                    </button>
                  ) : choose ? (
                    <button
                      type="button"
                      data-library-tile
                      // The file here now stays reachable by the arrow keys; a click on it changes nothing.
                      disabled={held || !made}
                      aria-current={key === current || undefined}
                      aria-disabled={!usable || key === current || undefined}
                      aria-label={`${usable && key !== current ? `Use ${word.toLowerCase()}` : word}: ${name}${key === current ? ". In use" : ""}${why ? `. ${why}` : ""}`}
                      title={why}
                      className="block w-full rounded border border-line hover:ring-2 hover:ring-accent focus:ring-2 focus:ring-accent disabled:opacity-60 aria-disabled:opacity-60"
                      onClick={() => {
                        if (key === current) return;
                        if (!usable) return setSaid(`${name}: ${why}.`);
                        if (typeof file !== "string") return void place(file);
                        if (wordsFirst) return setSaid(wordsFirst);
                        choose({ src: file });
                      }}
                    >
                      {face}
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-library-tile
                      aria-pressed={key === picked}
                      aria-label={`${word}: ${name}${why ? `. ${why}` : ""}`}
                      title={why}
                      className="block w-full rounded border border-line hover:ring-2 hover:ring-accent focus:ring-2 focus:ring-accent aria-pressed:ring-2 aria-pressed:ring-accent"
                      onClick={() => setPicked(key === picked ? undefined : key)}
                    >
                      {face}
                    </button>
                  )}
                  <p className="truncate text-xs" title={name}>
                    {key === current ? `${name} (here now)` : name}
                  </p>
                  {typeof file !== "string" && (
                    <button
                      type="button"
                      disabled={held}
                      className="text-xs text-red-700 underline disabled:opacity-60"
                      onClick={(event) => {
                        deleteFrom.current = event.currentTarget;
                        setDeleting(file);
                      }}
                    >
                      Delete
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {deleting && (
          <div role="alertdialog" aria-label="Delete this file" className="space-y-1 text-sm">
            <p>
              Delete {deleting.name} from the media library? This cannot be undone: every app and
              published site that shows it shows an empty frame in its place.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded border border-red-700 px-2 py-1 text-red-700 disabled:opacity-60"
                disabled={held}
                onClick={() => void remove(deleting)}
              >
                Delete
              </button>
              <button
                type="button"
                className="rounded border border-line px-2 py-1"
                onClick={cancelDelete}
              >
                Keep it
              </button>
            </div>
          </div>
        )}
        {!publicView && working && <p className="text-sm text-quiet">{working}</p>}
        {!publicView && said && (
          <p role="alert" className="text-sm text-red-700">
            {said}
          </p>
        )}
      </div>
    </div>
  );
}

function LibraryFilterControls({
  filters,
  setFilters,
  facets,
}: {
  filters: LibraryFilters;
  setFilters: (filters: LibraryFilters) => void;
  facets: ReturnType<typeof libraryFacets>;
}) {
  const fields = [
    ["role", "Role", facets.roles],
    ["style", "Style", facets.styles],
    ["orientation", "Orientation", facets.orientations],
  ] as const;
  const inputClass = "rounded border border-line bg-panel px-2 py-1 text-sm";
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex grow flex-col text-xs">
        Search
        <input
          type="search"
          value={filters.query}
          onChange={(event) => setFilters({ ...filters, query: event.target.value })}
          className={inputClass}
        />
      </label>
      {fields.map(([field, label, options]) => {
        if (!options.length && !filters[field]) return null;
        return (
          <label key={field} className="flex flex-col text-xs">
            {label}
            <select
              value={filters[field]}
              onChange={(event) => setFilters({ ...filters, [field]: event.target.value })}
              className={inputClass}
            >
              <option value="">Any</option>
              {options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
              {filters[field] && !options.some((option) => option === filters[field]) && (
                <option value={filters[field]}>{filters[field]}</option>
              )}
            </select>
          </label>
        );
      })}
      {Object.values(filters).some(Boolean) && (
        <button
          type="button"
          className="px-1 py-1 text-sm underline"
          onClick={() => setFilters(emptyLibraryFilters)}
        >
          Reset filters
        </button>
      )}
    </div>
  );
}

/** A use in words, with video for the stored film (the design's vocabulary). */
/** The batch being imported: each file's name and state, and why one failed. */
function ImportList({ entries }: { entries: ImportEntry[] }) {
  const failed = entries.filter((e) => e.state === "failed").length;
  const going = entries.some((e) => e.state !== "ready" && e.state !== "failed");
  return (
    <section aria-label="Files being added" className="space-y-1 rounded border border-line p-2">
      <ul className="space-y-0.5 text-sm" data-library-imports>
        {entries.map((e) => (
          <li key={e.key} data-import-state={e.state} className="flex gap-2">
            <span className="min-w-0 flex-1 truncate">{e.name}</span>
            <span className={e.state === "failed" ? "text-red-700" : "text-quiet"}>
              {STATE_WORDS[e.state]}
            </span>
            {e.why && <span className="sr-only">: {e.why}</span>}
          </li>
        ))}
      </ul>
      {entries
        .filter((e) => e.why)
        .map((e) => (
          <p key={e.key} role="alert" className="text-xs text-red-700">
            {e.name}: {e.why}
          </p>
        ))}
      <div className="flex gap-2">
        {failed > 0 && (
          <button
            type="button"
            className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle"
            onClick={() => imports().retry()}
          >
            Try the failed {failed === 1 ? "file" : `${failed} files`} again
          </button>
        )}
        {!going && (
          <button
            type="button"
            className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle"
            onClick={() => imports().clear()}
          >
            Clear this list
          </button>
        )}
      </div>
    </section>
  );
}

export const placeName = (at: string[]) =>
  slotName({ at, asset: "" }).replace(/^the film of /, "the video of ");

/**
 * A picked file managing: its kind, its state and every place the active revision shows it, each
 * a link to its section (media-library.md, step 2). Published use is the service's to say; until
 * it does, it is "not known here", never none.
 */
function Uses({
  file,
  places,
  hosted,
  show,
}: {
  file: StoredFile | string | undefined;
  places: MediaPlace[];
  hosted: boolean;
  show: ((at: string[]) => void) | undefined;
}) {
  if (file === undefined) return null;
  const name = typeof file === "string" ? file.slice("images/".length) : file.name;
  const word = typeof file !== "string" && file.kind === "video" ? "Video" : "Picture";
  const state =
    typeof file === "string" || file.state === "ready"
      ? "ready"
      : file.state === "failed"
        ? "could not be used"
        : "being made ready";
  return (
    <section aria-label={`About ${name}`} className="space-y-1 text-sm" data-library-uses>
      <p>
        {word}, {state}: {name}
      </p>
      <h4 className="text-xs font-medium">Used in this project</h4>
      {places.length === 0 ? (
        <p className="text-xs text-quiet">Not on any page of this version.</p>
      ) : (
        <ul className="space-y-0.5">
          {places.map((place) => (
            <li key={place.at.join(".")} className="text-xs">
              {/* Only a page's section has a form to open; the logo and the like are named. */}
              {place.at[0] === "pages" && place.at.length > 3 && show ? (
                <button
                  type="button"
                  className="text-accent underline"
                  onClick={() => show(place.at)}
                >
                  {placeName(place.at)}
                </button>
              ) : (
                placeName(place.at)
              )}
            </li>
          ))}
        </ul>
      )}
      {hosted && <p className="text-xs text-quiet">On published sites: not known here yet.</p>}
    </section>
  );
}

const keyOf = (file: string | StoredFile) => (typeof file === "string" ? file : file.id);
const nameOf = (file: string | StoredFile | undefined, key: string) =>
  file === undefined ? key : typeof file === "string" ? file.slice("images/".length) : file.name;

/** Choosing for several places: what goes where, in order, each with its words, before placing. */
function Several({
  slots,
  picks,
  alts,
  nameOf,
  setAlt,
  held,
  place,
}: {
  slots: string[];
  picks: string[];
  alts: Record<string, string>;
  nameOf: (key: string) => string;
  setAlt: (key: string, alt: string) => void;
  held: boolean;
  place: () => void;
}) {
  const count = picks.length;
  return (
    <section data-library-several aria-label="Pictures to place" className="space-y-2">
      <p aria-live="polite" className="text-xs text-muted">
        {count
          ? `${count} of ${slots.length} places picked, in this order:`
          : `Pick up to ${slots.length} pictures, in the order they go.`}
      </p>
      {count > 0 && (
        <ol className="space-y-1">
          {picks.map((key, index) => (
            <li key={key} className="text-xs">
              <span>
                {index + 1}. {nameOf(key)} → {slots[index]}
              </span>
              <input
                aria-label={`What ${nameOf(key)} shows`}
                placeholder="What it shows"
                value={alts[key] ?? ""}
                onChange={(event) => setAlt(key, event.target.value)}
                className="mt-0.5 block w-full rounded border border-line px-1 py-0.5"
              />
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        disabled={held || count === 0}
        onClick={place}
        className="rounded bg-accent px-2 py-1 text-xs text-white disabled:opacity-60"
      >
        {count === 1 ? "Place 1 picture" : `Place ${count} pictures`}
      </button>
    </section>
  );
}
