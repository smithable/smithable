// The media library's first row when choosing a picture (picture-providers.md §5; T1850): licensed
// photographs of the slot's subject, each provider's credit beside them. Choosing one keeps a copy
// in the owner's library and hands its asset back like any stored file. No row without a subject,
// locally, or when the service offers none.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { keepSuggestion, readSuggestions, type Suggestion } from "./picture-suggestions";

export function SuggestedRow({
  subject,
  choose,
  held,
}: {
  subject: string;
  choose: (picked: { asset: string }) => void;
  held: boolean;
}) {
  const [found, setFound] = useState<Suggestion[]>([]);
  const [keeping, setKeeping] = useState<string>();
  const [refused, setRefused] = useState<string>();
  // A Keep that answers after the chooser closed, or after the slot changed, places nothing.
  // Each subject has its own token, gone on the next one or on closing: A, B and back to A is new.
  const live = useRef<object>(undefined);
  useLayoutEffect(() => {
    const mine = { subject };
    live.current = mine;
    setKeeping(undefined);
    return () => {
      if (live.current === mine) live.current = undefined;
    };
  }, [subject]);
  useEffect(() => {
    let active = true;
    readSuggestions(subject).then((s) => active && setFound(s));
    return () => {
      active = false;
    };
  }, [subject]);
  if (!found.length) return null;
  const keep = async (s: Suggestion) => {
    setRefused(undefined);
    setKeeping(s.id);
    const asked = live.current;
    const kept = await keepSuggestion(s);
    if (!asked || live.current !== asked) return;
    setKeeping(undefined);
    if ("why" in kept) return setRefused(kept.why);
    choose(kept);
  };
  const credits = [...new Map(found.map((s) => [s.credit.text, s.credit])).values()];
  return (
    <section aria-label="Suggested" className="space-y-2" data-library-suggested>
      <h3 className="text-sm font-medium">Suggested</h3>
      <ul className="grid grid-cols-3 gap-2">
        {found.map((s) => (
          <li key={`${s.style}/${s.id}`}>
            <button
              type="button"
              className="block w-full space-y-1 text-left"
              disabled={held || keeping !== undefined}
              aria-busy={keeping === s.id}
              onClick={() => void keep(s)}
            >
              <img
                src={s.preview}
                alt={s.alt}
                className="aspect-[4/3] w-full rounded object-cover"
              />
              {s.author && <span className="block truncate text-xs text-quiet">{s.author}</span>}
            </button>
            {s.sourceUrl && (
              <a href={s.sourceUrl} target="_blank" rel="noreferrer" className="text-xs underline">
                Source
              </a>
            )}
          </li>
        ))}
      </ul>
      {credits.map((c) => (
        <p key={c.text} className="text-xs text-quiet" data-library-credit>
          {c.url ? (
            <a href={c.url} target="_blank" rel="noreferrer" className="underline">
              {c.text}
            </a>
          ) : (
            c.text
          )}
        </p>
      ))}
      {refused && (
        <p role="alert" className="text-xs text-red-700">
          {refused}
        </p>
      )}
    </section>
  );
}
