import { useState } from "react";
import { usePendingEdit } from "./pending-edit";
import { ReferencePicker } from "./ReferencePicker";
import type { ReferenceOption } from "./reference-options";
import { box } from "./TextBox";

/** Mapping keys refer to existing fields; the value remains the call's template or plain value. */
export function ReferenceKeyAdd({
  label,
  options,
  onAdd,
  valueOptions,
}: {
  label: string;
  options: ReferenceOption[];
  onAdd: (name: string, value: unknown) => Promise<boolean>;
  valueOptions?: (name: string) => ReferenceOption[];
}) {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  usePendingEdit(Boolean(name || value) || busy);
  return (
    <fieldset disabled={busy} className="space-y-2">
      <ReferencePicker
        label={`Field in ${label}`}
        options={options}
        value={name || undefined}
        onChange={async (value) => {
          setName(String(value ?? ""));
          setValue("");
          return true;
        }}
      />
      {valueOptions ? (
        <ReferencePicker
          label={`Date for ${name || label}`}
          options={valueOptions(name)}
          value={value || undefined}
          onChange={async (value) => {
            setValue(String(value ?? ""));
            return true;
          }}
        />
      ) : (
        <input
          aria-label={`Value in ${label}`}
          className={box}
          value={value}
          placeholder="Value or {path}"
          onChange={(event) => setValue(event.target.value)}
        />
      )}
      <button
        type="button"
        disabled={busy || !options.some((option) => option.value === name) || !value.trim()}
        className="text-xs underline"
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          let next: unknown = value;
          try {
            next = JSON.parse(value);
          } catch {
            /* A template or ordinary string stays text. */
          }
          try {
            if (await onAdd(name, next)) {
              setName("");
              setValue("");
            }
          } finally {
            setBusy(false);
          }
        }}
      >
        Add {label}
      </button>
    </fieldset>
  );
}
