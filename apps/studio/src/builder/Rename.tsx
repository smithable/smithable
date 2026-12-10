import { useState } from "react";
import { useCodeModeOn } from "../code-jump";
import { usePendingEdit } from "./pending-edit";

/** An entry's new name, renamed through its operation (a field keeps its data). */
type RenameProps = { name: string; onRename: (to: string) => Promise<boolean> };

// The name the files use is for developers alone (T2055 item 6, T2072): without Code mode the
// field is not there, and nor is a half-typed name's pending edit.
export function Rename(props: RenameProps) {
  return useCodeModeOn() ? <RenameField {...props} /> : null;
}

function RenameField({ name, onRename }: RenameProps) {
  const [to, setTo] = useState(name);
  usePendingEdit(to !== name);
  return (
    <div className="flex items-center gap-1">
      <span className="text-xs text-quiet">Its name in the files:</span>
      <input
        aria-label={`New name for ${name}`}
        className="h-6 w-40 rounded-md border border-line bg-panel px-1.5 text-xs"
        value={to}
        onChange={(e) => setTo(e.target.value)}
      />
      <button
        type="button"
        className="h-6 rounded-md border border-line px-2 text-xs disabled:opacity-50"
        disabled={!to.trim() || to.trim() === name}
        onClick={() => void onRename(to.trim())}
      >
        Rename
      </button>
    </div>
  );
}
