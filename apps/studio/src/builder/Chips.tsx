import { useId, useState } from "react";
import { usePendingEdit } from "./pending-edit";

/** A list of plain values as chips: × takes one away, the box adds one (offering `choices`). */
export function Chips({
  label,
  items,
  choices,
  onChange,
}: {
  label: string;
  items: unknown[];
  choices: string[];
  onChange: (items: unknown[]) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState("");
  usePendingEdit(Boolean(adding));
  const listId = useId();
  const offered = choices.filter((c) => !items.includes(c));
  return (
    <div className="flex flex-wrap items-center gap-1">
      {items.map((item, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a list may hold one value twice
          key={`${i}:${String(item)}`}
          className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-xs"
        >
          {typeof item === "string" ? item : JSON.stringify(item)}
          <button
            type="button"
            aria-label={`Remove ${String(item)}`}
            className="text-quiet hover:text-red-700"
            onClick={() => void onChange(items.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        aria-label={`Add to ${label}`}
        className="h-6 w-28 rounded-md border border-line bg-panel px-1.5 text-xs"
        placeholder="Add…"
        list={offered.length ? listId : undefined}
        value={adding}
        onChange={(e) => setAdding(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !adding.trim()) return;
          void onChange([...items, adding.trim()]).then((ok) => ok && setAdding(""));
        }}
      />
      {offered.length > 0 && (
        <datalist id={listId}>
          {offered.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      )}
    </div>
  );
}
