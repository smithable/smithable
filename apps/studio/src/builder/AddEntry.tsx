import { useState } from "react";
import { usePendingEdit } from "./pending-edit";

/** A new entry of a named map (a kind of record, a page): its name, then its own keys. */
function AddEntry({ label, onAdd }: { label: string; onAdd: (name: string) => Promise<boolean> }) {
  const [name, setName] = useState("");
  usePendingEdit(Boolean(name));
  return (
    <div className="flex items-center gap-1">
      <input
        aria-label={`New entry in ${label}`}
        className="h-6 w-36 rounded-md border border-line bg-panel px-1.5 text-xs"
        placeholder="Name…"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button
        type="button"
        disabled={!name.trim()}
        className="text-xs font-medium text-accent disabled:opacity-50"
        onClick={() => void onAdd(name.trim()).then((ok) => ok && setName(""))}
      >
        Add
      </button>
    </div>
  );
}

export { AddEntry };
