// A landing section's own picture in its selection form (a hero's, a media-and-text section's):
// what it shows, Replace with the owner's file, Remove. Each is one setSectionPicture, tried on in
// the form like a layout (Cancel undoes it); an uploaded file goes in with the change and leaves
// with its undo. Another picture in the place of one asks for its own words first: the old ones say
// nothing of it, and are offered for a picture of the same thing (T4795).
import { type ContentImage, pictureAt, pictureFile } from "@smithable/core";
import { useEffect, useId, useRef, useState } from "react";
import { PhotoLibrary } from "./PhotoLibrary";
import { PictureCredit } from "./PictureCredit";
import { type Credits, readKeptCredits } from "./picture-suggestions";
import { MAX_BYTES, shrinkPicture } from "./shrink-picture";

export const PICTURE_TYPES: Record<string, string> = {
  "image/webp": "webp",
  "image/avif": "avif",
  "image/jpeg": "jpg",
  "image/png": "png",
};

/**
 * A new file's name under images/, never one that is there: the section's, and the moment, so a
 * replaced picture's smaller copies and the library's record of the old one are never written over.
 */
export const pictureName = (page: string, section: string, ext: string, now: number) =>
  `images/${`${page}-${section}`.toLowerCase().replace(/[^\w-]+/g, "-")}-${now.toString(36)}.${ext}`;

/** Why a chosen file is not sent, or undefined: by its type and size, before anything is read. */
export function fileRefusal(file: { type: string; size: number }): string | undefined {
  if (!PICTURE_TYPES[file.type]) return "A picture is a webp, jpg, png or avif file.";
  if (file.size > MAX_BYTES)
    return `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB; at most 2 MB.`;
  return undefined;
}

/** The waits before a thumbnail that did not load is asked for again: about half a minute in all. */
const RETRY_MS = [500, 1000, 2000, 4000, 8000, 15000];

/**
 * A picture's thumbnail that asks again when it does not load (T1691): in a hosted workspace a
 * stored picture's files are fetched just after the change that names it (media-storage.md §4),
 * so the form's first ask can come before they are there.
 */
function Thumbnail({ src, whole }: { src: string; whole?: boolean }) {
  const [tries, setTries] = useState({ src, n: 0, waiting: false });
  const at = tries.src === src ? tries : { src, n: 0, waiting: false };
  useEffect(() => {
    if (!at.waiting) return;
    const timer = setTimeout(() => setTries({ src, n: at.n + 1, waiting: false }), RETRY_MS[at.n]);
    return () => clearTimeout(timer);
  }, [src, at.n, at.waiting]);
  return (
    <img
      src={at.n ? `${src}${src.includes("?") ? "&" : "?"}try=${at.n}` : src}
      alt=""
      onError={() => {
        if (at.n < RETRY_MS.length) setTries({ src, n: at.n, waiting: true });
      }}
      className={`h-12 w-16 shrink-0 rounded border border-line ${whole ? "object-contain" : "object-cover"}`}
    />
  );
}

/**
 * The credit a kept cut-out carries, delisted since or not: undefined while it is read, null when
 * it cannot be.
 */
function useKeptCredit(asset: string | undefined): Credits | null | undefined {
  const [read, setRead] = useState<{ asset: string; credit: Credits | null }>();
  useEffect(() => {
    if (!asset) return;
    let active = true;
    readKeptCredits(asset).then((credit) => active && setRead({ asset, credit: credit ?? null }));
    return () => {
      active = false;
    };
  }, [asset]);
  return read && read.asset === asset ? read.credit : undefined;
}

type Picked = { asset: string } | { src: string };
type PictureFile = { path: string; data: string };

/** The words of a picture that takes another's place: asked for, the old ones a click away. */
export function NewPictureWords({
  label,
  alt: given,
  had,
  busy,
  use,
  cancel,
}: {
  label: string;
  /** What was typed for it before it was chosen. */
  alt: string;
  had: { alt?: string | undefined; caption?: string | undefined };
  busy: boolean;
  use: (words: { alt: string; caption?: string }) => void;
  cancel: () => void;
}) {
  const [alt, setAlt] = useState(given);
  const [caption, setCaption] = useState("");
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const id = useId();
  const field = "w-full rounded border border-line bg-panel px-2 py-1 text-sm";
  const same = (words: string | undefined, now: string, set: (words: string) => void) =>
    words &&
    now !== words && (
      <button
        type="button"
        className="block text-left text-xs text-accent hover:underline"
        onClick={() => set(words)}
      >
        Same as before: “{words}”
      </button>
    );
  return (
    <form
      className="space-y-2"
      data-section-picture
      aria-label={`${label}: the new picture's words`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && alt.trim())
          use({ alt: alt.trim(), ...(had.caption ? { caption: caption.trim() } : {}) });
      }}
    >
      <label htmlFor={`${id}-alt`} className="block text-xs text-muted">
        What the new picture shows
      </label>
      <input
        id={`${id}-alt`}
        ref={first}
        value={alt}
        className={field}
        onChange={(event) => setAlt(event.target.value)}
      />
      {same(had.alt, alt, setAlt)}
      {had.caption && (
        <>
          <label htmlFor={`${id}-caption`} className="block text-xs text-muted">
            Its caption (empty for none)
          </label>
          <input
            id={`${id}-caption`}
            value={caption}
            className={field}
            onChange={(event) => setCaption(event.target.value)}
          />
          {same(had.caption, caption, setCaption)}
        </>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy || !alt.trim()}
          className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle disabled:opacity-60"
        >
          Use the new picture
        </button>
        <button
          type="button"
          className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle"
          onClick={cancel}
        >
          {had.alt === undefined ? "Leave it without" : "Keep the old one"}
        </button>
      </div>
    </form>
  );
}

export function SectionPicture({
  page,
  section,
  image,
  caption,
  label = "Picture",
  change,
  busy,
  surfaces,
}: {
  page: string;
  section: string;
  image: ContentImage | undefined;
  /** The caption the picture has, empty for none; not given where its place takes none. */
  caption?: string | undefined;
  label?: string;
  change: (
    args: { src?: string; asset?: string; alt?: string; caption?: string; cutout?: true },
    file?: PictureFile,
  ) => void;
  busy: boolean;
  /** Given where a licensed cut-out may go (a split hero without a film): the theme's colours. */
  surfaces?: string[] | undefined;
}) {
  const [alt, setAlt] = useState(image?.alt ?? "");
  const [refused, setRefused] = useState<string>();
  // A file being read: nothing else is sent meanwhile.
  const [reading, setReading] = useState(false);
  const held = busy || reading;
  // Another picture chosen for this place, held until its words are given.
  const [next, setNext] = useState<{ picked: Picked; file?: PictureFile; alt: string }>();
  const [choosing, setChoosing] = useState(false);
  const chooser = useRef<HTMLButtonElement>(null);
  // A file chosen in the panel goes in with the words given here, as an upload does.
  const chosen = (picked: Picked) => {
    setRefused(undefined);
    if (!alt.trim()) return setRefused("Say first what the picture shows.");
    setChoosing(false);
    place(picked);
  };
  const place = (picked: Picked, file?: PictureFile) => {
    const words = alt.trim();
    const typed = words !== image?.alt;
    if (!typed || caption) setNext({ picked, file, alt: typed ? words : "" });
    else change({ ...picked, alt: words }, file);
  };
  const altId = useId();
  const replace = async (chosen: File | undefined) => {
    setRefused(undefined);
    if (!chosen) return;
    if (!alt.trim()) return setRefused("Say first what the picture shows.");
    setReading(true);
    const file = await shrinkPicture(chosen);
    const why = fileRefusal(file);
    if (why) {
      setReading(false);
      return setRefused(why);
    }
    const reader = new FileReader();
    reader.onerror = () => {
      setReading(false);
      setRefused("This file could not be read. Choose it again, or try another.");
    };
    reader.onload = () => {
      setReading(false);
      const data = String(reader.result).split(",")[1] ?? "";
      const src = pictureName(page, section, PICTURE_TYPES[file.type] as string, Date.now());
      place({ src }, { path: `public/${src}`, data });
    };
    reader.readAsDataURL(file);
  };
  const cut = image?.library?.cutout ? image.asset : undefined;
  const credit = useKeptCredit(cut);
  // A cut-out is shown here only with its credit (licensed-cutouts.md).
  const thumbnail =
    image && !(cut && !credit)
      ? `/api/${image.asset && image.widths?.length ? pictureAt(image, Math.min(...image.widths)) : pictureFile(image)}`
      : undefined;
  if (next)
    return (
      <NewPictureWords
        label={label}
        alt={next.alt}
        had={{ alt: image?.alt, caption }}
        busy={busy}
        use={(words) => {
          setNext(undefined);
          change({ ...next.picked, ...words }, next.file);
        }}
        cancel={() => setNext(undefined)}
      />
    );
  return (
    <fieldset className="space-y-2" data-section-picture>
      <legend className="text-xs text-muted">{label}</legend>
      <div className={`flex items-center gap-2 ${image ? "flex-wrap" : ""}`}>
        {thumbnail ? (
          <Thumbnail src={thumbnail} whole={image?.library?.cutout === true} />
        ) : (
          // A credit's line stands above the buttons, which keep their one line.
          <span className={`text-sm text-quiet ${image ? "w-full" : ""}`}>
            {!image
              ? "No picture: the section shows its text alone."
              : credit === null
                ? "Its credit could not be read, so the picture is not shown here."
                : "Reading the picture's credit…"}
          </span>
        )}
        <label className="ml-auto cursor-pointer rounded border border-line px-2 py-1 text-sm hover:bg-subtle focus-within:ring-2 focus-within:ring-accent has-[:disabled]:opacity-60">
          {image ? "Replace" : "Add a picture"}
          <input
            type="file"
            accept=".webp,.avif,.png,.jpg,.jpeg"
            className="sr-only"
            disabled={held}
            onChange={(event) => {
              void replace(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
        <button
          type="button"
          disabled={held}
          aria-haspopup="dialog"
          className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle disabled:opacity-60"
          ref={chooser}
          onClick={() => setChoosing(true)}
        >
          Choose media
        </button>
        {image && (
          <button
            type="button"
            disabled={held}
            className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle disabled:opacity-60"
            onClick={() => change({})}
          >
            Remove
          </button>
        )}
      </div>
      <label htmlFor={altId} className="block text-xs text-muted">
        What it shows
      </label>
      <div className="flex gap-1">
        <input
          id={altId}
          value={alt}
          className="min-w-0 flex-1 rounded border border-line bg-panel px-2 py-1 text-sm"
          disabled={held}
          onChange={(event) => setAlt(event.target.value)}
        />
        {image && alt.trim() && alt.trim() !== image.alt && (
          <button
            type="button"
            disabled={held}
            className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle disabled:opacity-60"
            // The same file, stored or the project's, with new words: never no file, which removes it.
            onClick={() =>
              change({
                ...(image.asset !== undefined ? { asset: image.asset } : { src: image.src }),
                alt: alt.trim(),
              })
            }
          >
            Save
          </button>
        )}
      </div>
      {choosing && (
        <PhotoLibrary
          title={`Choose a picture for ${page} › ${section} › ${label ?? "Picture"}`}
          current={image?.asset ?? image?.src}
          choose={chosen}
          subject={image?.library?.subject}
          cutout={
            surfaces &&
            image && {
              surfaces,
              replaces: { src: thumbnail, credit: credit ?? undefined },
              choose: (picked) => {
                setRefused(undefined);
                setChoosing(false);
                change({ ...picked, cutout: true });
              },
            }
          }
          close={() => setChoosing(false)}
          returnTo={chooser}
          busy={held}
          wordsFirst={alt.trim() ? undefined : "Say first what the picture shows."}
        />
      )}
      {refused && (
        <p role="alert" className="text-xs text-red-700">
          {refused}
        </p>
      )}
      {credit && <PictureCredit of={credit} />}
      {cut && (
        <p className="text-xs text-quiet">
          A cut-out goes only with the layout Picture beside text, and without a film. Replace it
          with an ordinary picture to have the other layouts and the film back, or remove it for the
          layouts alone.
        </p>
      )}
      <p className="text-xs text-quiet">
        Your own file replaces it: webp, jpg, png or avif, at most 2 MB.
      </p>
    </fieldset>
  );
}
