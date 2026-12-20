import { useEffect, useState } from "react";

/** What a setting's select says for "no override": the theme's own. */
export const OWN = "";

/** A row of Look: its label, a note, and the control. */
export function Row({
  label,
  note,
  htmlFor,
  children,
}: {
  label: string;
  /** Says a choice is the page's own (T4296). */
  note?: string | undefined;
  htmlFor: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>
        <label htmlFor={htmlFor}>{label}</label>
        {note && <span className="text-xs text-muted"> · {note}</span>}
      </span>
      {children}
    </div>
  );
}

/** The brand color: the draft takes every step of a drag at once; the preview rebuilds when it settles. */
export function BrandColor({
  id,
  note,
  value,
  onChange,
  label = "Brand color",
  fallback = "#2563eb",
  settle = false,
}: {
  id: string;
  note?: string | undefined;
  value: string;
  onChange: (color: string) => void;
  label?: string;
  fallback?: string;
  /** Applies when the picker is left, not at every step of a drag (a change written at once). */
  settle?: boolean;
}) {
  const [shown, setShown] = useState(value || fallback);
  useEffect(() => setShown(value || fallback), [value, fallback]);
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <span>
        <label htmlFor={id}>{label}</label>
        {note && <span className="text-xs text-muted"> · {note}</span>}
      </span>
      <span className="flex items-center gap-2">
        {value !== OWN && (
          <button
            type="button"
            className="rounded px-1 text-xs text-accent hover:bg-subtle"
            onClick={() => onChange(OWN)}
          >
            Theme's own
          </button>
        )}
        <span className="font-mono text-xs text-muted">{shown.toUpperCase()}</span>
        <input
          id={id}
          type="color"
          value={shown}
          className="size-8 cursor-pointer appearance-none rounded-full border border-line bg-transparent p-0 [&::-moz-color-swatch]:rounded-full [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-0"
          onChange={(event) => {
            const color = event.target.value;
            setShown(color);
            if (!settle) onChange(color);
          }}
          onBlur={() => {
            if (settle && shown !== (value || fallback)) onChange(shown);
          }}
        />
      </span>
    </div>
  );
}
