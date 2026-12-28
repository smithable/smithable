// Choices side by side, the current one marked: the Look tab's segmented control.

import { cx } from "../ui";

/** Choices side by side, the current one marked; a click applies another. */
export function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className="flex flex-wrap gap-1">
      <legend className="sr-only">{label}</legend>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === value}
          onClick={() => v !== value && onChange(v)}
          className={cx(
            "h-8 rounded-md border px-3 text-xs font-medium",
            v === value
              ? "border-accent bg-accent-soft text-accent"
              : "border-line text-fg-soft hover:bg-surface",
          )}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}
