// Licensed cut-outs for a split hero (picture-providers.md §4): a row of its own in the media
// library, apart from the suggestions. Choosing one copies nothing: it opens what Keep would do
// (the picture on the theme's surfaces, its words and credit, what it replaces and what it takes
// of the storage), and only the Keep button copies it. A picture that changed since it was shown
// is refused by the service, and is shown again before it can be kept.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { PictureCredit } from "./PictureCredit";
import { type Credits, type Cutout, keepCutout, readCutouts } from "./picture-suggestions";

/** Where a cut-out would go, from the section's form. */
export interface CutoutPlace {
  /** The theme's page colours, light then dark, which show through the picture. */
  surfaces: string[];
  /**
   * The hero's picture now (its subject is what the cut-outs are asked by): its thumbnail's
   * address, and a cut-out's credit, without which it has no thumbnail.
   */
  replaces: { src?: string | undefined; credit?: Credits | undefined };
  choose: (picked: { asset: string; alt: string }) => void;
}

export const storageSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function CutoutRow({
  subject,
  place,
  held,
  searched,
}: {
  subject: string;
  place: CutoutPlace;
  held: boolean;
  /** The library's search and filters are shown above: said not to reach the cut-outs. */
  searched: boolean;
}) {
  const [found, setFound] = useState<Cutout[]>([]);
  const [reads, setReads] = useState(0);
  const [picked, setPicked] = useState<Cutout>();
  const [alt, setAlt] = useState("");
  const [keeping, setKeeping] = useState(false);
  const [refused, setRefused] = useState<string>();
  // As the suggestions: a Keep that answers after the chooser closed, or the slot changed, places
  // nothing.
  const live = useRef<object>(undefined);
  useLayoutEffect(() => {
    const mine = { subject };
    live.current = mine;
    // Nothing of another subject stays while this one's list is read.
    setFound([]);
    setRefused(undefined);
    setPicked(undefined);
    setKeeping(false);
    return () => {
      if (live.current === mine) live.current = undefined;
    };
  }, [subject]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a stale Keep asks for the list again
  useEffect(() => {
    let active = true;
    readCutouts(subject).then((list) => active && setFound(list));
    return () => {
      active = false;
    };
  }, [subject, reads]);
  if (!found.length && !refused) return null;
  const select = (cutout: Cutout) => {
    setRefused(undefined);
    setPicked(cutout);
    setAlt(cutout.alt);
  };
  const keep = async (cutout: Cutout) => {
    setRefused(undefined);
    if (!alt.trim()) return setRefused("Say first what the picture shows.");
    setKeeping(true);
    const asked = live.current;
    const kept = await keepCutout(cutout);
    if (!asked || live.current !== asked) return;
    setKeeping(false);
    if ("why" in kept) {
      setRefused(kept.why);
      // Never kept again from what was on the screen: read anew, and chosen anew.
      if (kept.stale) {
        setPicked(undefined);
        setFound([]);
        setReads((n) => n + 1);
      }
      return;
    }
    place.choose({ asset: kept.asset, alt: alt.trim() });
  };
  return (
    <section aria-label="Cut-outs" className="space-y-2" data-library-cutouts>
      <h3 className="text-sm font-medium">Cut-outs</h3>
      <p className="text-xs text-quiet">
        A subject without its background, beside the headline on the page's own color.
        {searched && " The search above covers only your own files."}
      </p>
      {picked ? (
        <CutoutConfirm
          picked={picked}
          place={place}
          alt={alt}
          setAlt={setAlt}
          held={held}
          keeping={keeping}
          keep={() => void keep(picked)}
          back={() => {
            setPicked(undefined);
            setRefused(undefined);
          }}
        />
      ) : (
        <ul className="grid grid-cols-3 gap-2">
          {found.map((cutout) => (
            <li key={`${cutout.style}/${cutout.id}`}>
              <button
                type="button"
                className="block w-full rounded border border-line hover:ring-2 hover:ring-accent focus:ring-2 focus:ring-accent disabled:opacity-60"
                disabled={held}
                aria-label={`Look at the cut-out: ${cutout.alt}`}
                onClick={() => select(cutout)}
              >
                <img src={cutout.preview} alt="" className="aspect-[4/3] w-full object-contain" />
              </button>
              <PictureCredit of={cutout} />
            </li>
          ))}
        </ul>
      )}
      {refused && (
        <p role="alert" className="text-xs text-red-700">
          {refused}
        </p>
      )}
    </section>
  );
}

/** What Keep would do with the chosen cut-out: nothing is copied before its button. */
export function CutoutConfirm({
  picked,
  place,
  alt,
  setAlt,
  held,
  keeping,
  keep,
  back,
}: {
  picked: Cutout;
  place: CutoutPlace;
  alt: string;
  setAlt: (alt: string) => void;
  held: boolean;
  keeping: boolean;
  keep: () => void;
  back: () => void;
}) {
  const altId = useId();
  return (
    <div className="space-y-2 rounded border border-line p-2" data-cutout-confirm>
      <div className="flex gap-2">
        {place.surfaces.map((surface, at) => (
          <figure key={at === 0 ? "light" : "dark"} className="min-w-0 flex-1 space-y-1">
            <div className="rounded border border-line p-2" style={{ background: surface }}>
              <img src={picked.large} alt={alt} className="h-32 w-full object-contain" />
            </div>
            <figcaption className="text-xs text-muted">
              {at === 0 ? "On the light page" : "On the dark page"}
            </figcaption>
          </figure>
        ))}
      </div>
      <label htmlFor={altId} className="block text-xs text-muted">
        What the new picture shows
      </label>
      <input
        id={altId}
        value={alt}
        disabled={held || keeping}
        onChange={(event) => setAlt(event.target.value)}
        className="w-full rounded border border-line bg-panel px-2 py-1 text-sm"
      />
      <PictureCredit of={picked} label="The new picture" />
      <div className="flex items-center gap-2 text-xs text-muted">
        {place.replaces.src && (
          <img src={place.replaces.src} alt="" className="h-10 w-14 rounded object-contain" />
        )}
        <span>Replaces the picture here now.</span>
      </div>
      {place.replaces.credit && (
        <PictureCredit of={place.replaces.credit} label="The picture here now" />
      )}
      <p className="text-xs text-muted">
        Keeping copies it into the media library: {storageSize(picked.bytes)} of your storage.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={held || keeping}
          aria-busy={keeping}
          className="rounded border border-accent px-2 py-1 text-sm hover:bg-subtle disabled:opacity-60"
          onClick={keep}
        >
          Keep and use
        </button>
        <button
          type="button"
          disabled={keeping}
          className="rounded border border-line px-2 py-1 text-sm hover:bg-subtle disabled:opacity-60"
          onClick={back}
        >
          Back
        </button>
      </div>
    </div>
  );
}
