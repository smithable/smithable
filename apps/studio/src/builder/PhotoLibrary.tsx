// The media library (docs/design/media-library.md, step 1; T1814): one overlay, opened from a
// section's settings to choose, or from the top bar to manage. The owner's library on the hosted
// service, with upload and delete; locally the project's own pictures (media-storage.md §6).
// Choosing hands the file back to the section's form, which runs setSectionPicture, or for a
// hero's video (kind video) setSectionFilm; a video is only ever stored (§7), so locally none is
// listed. Cancel or Escape leaves the form as it was and gives focus back to the opening control.
import { type MediaPlace, slotName } from "@smithable/core";
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  emptyLibraryFilters,
  filterLibrary,
  type LibraryFilters,
  libraryFacets,
} from "./library-filters";
import {
  type CatalogImage,
  deleteFile,
  failedBecause,
  grantFile,
  type Library,
  readCatalog,
  readLibrary,
  type StoredFile,
  thumbnail,
  untilReady,
  uploadFile,
} from "./photo-library";

/** The play badge's mark, over a video's still (T1814). */
const play = (
  <span
    aria-hidden="true"
    className="pointer-events-none absolute inset-0 flex items-center justify-center"
  >
    <span className="rounded-full bg-black/60 px-1.5 text-xs text-white">▶</span>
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

export function PhotoLibrary({
  title = "Media library",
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
  chooseSeveral?: (picked: (({ asset: string } | { src: string }) & { alt: string })[]) => void;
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
  const load = useCallback(async () => {
    const read = await readLibrary();
    if ("why" in read) setSaid(read.why);
    else setLibrary(read);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const held = busy || !!working;
  const dialog = useRef<HTMLDivElement>(null);
  // Focus goes in on open and back to the opening control on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLElement>("[data-library-close]")?.focus();
    return () => opener?.focus?.();
  }, []);
  const keys = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      // The delete confirmation closes first; the library on the next Escape.
      return deleting ? setDeleting(undefined) : close();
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
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const upload = async (file: File | undefined) => {
    setSaid(undefined);
    setDeleting(undefined);
    if (!file) return;
    if (wordsFirst) return setSaid(wordsFirst);
    setWorking(`Sending ${file.name}…`);
    const sent = await uploadFile(file, file);
    if ("why" in sent) {
      setWorking(undefined);
      return setSaid(sent.why);
    }
    setWorking(`Making ${file.name} ready…`);
    void load();
    const ready = await untilReady(sent.id);
    if (!open.current) return;
    setWorking(undefined);
    void load();
    if ("why" in ready) return setSaid(ready.why);
    // Managing, an upload only adds to the library; placing is the section's choice.
    if (choose) await place(ready);
  };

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
    setSaid(undefined);
    if (picks.some((key) => !alts[key]?.trim()))
      return setSaid("Say first what each picture shows.");
    const files = picks.map((key) => library?.files.find((f) => keyOf(f) === key));
    for (const file of files) {
      if (!file || typeof file === "string" || file.here) continue;
      setWorking(`Bringing ${file.name} into this app…`);
      const granted = await grantFile(file.id);
      if (!open.current) return;
      setWorking(undefined);
      if (!granted) return setSaid(`${file.name} could not be used here. Try again in a moment.`);
    }
    chooseSeveral?.(
      picks.map((key, index) => {
        const file = files[index];
        const alt = (alts[key] ?? "").trim();
        return typeof file === "string" ? { src: file, alt } : { asset: key, alt };
      }),
    );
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
        onKeyDown={keys}
      >
        <div className="flex items-center gap-2">
          <h3 id="media-library-title" className="text-sm font-medium">
            {title}
          </h3>
          {!publicView && library?.hosted && (
            <label className="ml-auto cursor-pointer rounded border border-line px-2 py-1 text-sm hover:bg-subtle focus-within:ring-2 focus-within:ring-accent has-[:disabled]:opacity-60">
              Upload
              <input
                type="file"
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
                  void upload(event.target.files?.[0]);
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
        </div>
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
              {library?.hosted ? "Your library" : "Project files"}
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
        {source.length > 0 && (
          <p aria-live="polite" className="text-xs text-quiet">
            {count === 0 ? "No matches." : `Showing ${count} of ${source.length}`}
          </p>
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
        {kind === "video" && library?.hosted && (
          <p className="text-xs text-quiet">
            A video plays without its sound, at most 1080 high, 3 to 12 seconds long.
          </p>
        )}
        {/* Room for a Suggested row above the owner's files (T1774), not built yet. */}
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
                      aria-label={`${usable && key !== current ? `Use ${word.toLowerCase()}` : word}: ${name}${key === current ? ". Here now" : ""}${why ? `. ${why}` : ""}`}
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
                      onClick={() => setDeleting(file)}
                    >
                      Delete
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {!publicView && library?.hosted && library.more && (
          <p className="text-xs text-quiet">Only your newest 500 files are shown.</p>
        )}
        {deleting && (
          <div role="alertdialog" aria-label="Delete this file" className="space-y-1 text-sm">
            <p>
              Delete {deleting.name} from your library? This cannot be undone: every app and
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
                onClick={() => setDeleting(undefined)}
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
