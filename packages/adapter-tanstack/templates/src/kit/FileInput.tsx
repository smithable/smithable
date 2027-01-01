// Smithable app kit: choosing a document for a record (a contract, a CV, a receipt). The file
// travels as it is; the server reads its kind from its own first bytes and stores it
// (src/kit/uploads.ts). The form keeps it as JSON text, as its other values are text, and the
// record stores { file, name, type, size }.

import { ChevronDown, ChevronUp, FilePlus, FileText, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { versioned } from "./file-address";
import { stripFocus } from "./focus";
import { fileSize } from "./format";
import type { FieldControlProps } from "./model";
import { refusalText } from "./refusal";
import { w } from "./words";

export interface FileValue {
  file: string;
  name: string;
  type: string;
  size: number;
  /** A sound a person said an AI made (src/kit/SoundInput.tsx). */
  generated?: true;
}

/** What the browser may offer: the kinds the server takes (it checks again). */
const ACCEPT = ".pdf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.txt,.csv,.png,.jpg,.jpeg,.gif,.webp";

/** Sends a document to the field's upload address; what the record keeps of it, or why not. */
async function send(model: string, field: string, file: File): Promise<FileValue> {
  const response = await fetch(`/files/${model}/${field}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name),
    },
    body: file,
    // One that stalls is given up: the form's save waits for it.
    signal: AbortSignal.timeout(300_000),
  }).catch(() => {
    throw new Error(w.fileNotAdded);
  });
  if (response.status === 413) throw new Error(w.fileTooLarge);
  if (!response.ok) throw new Error((await response.text()) || w.fileNotAdded);
  return (await response.json()) as FileValue;
}

/** A document's name and size, a link once the record holds it. */
function Shown({ value, href }: { value: FileValue; href?: string }) {
  const text = (
    <>
      <FileText aria-hidden className="size-4 shrink-0" />
      <span className="truncate">{value.name}</span>
      <span className="shrink-0 text-muted-foreground">{fileSize(value.size)}</span>
    </>
  );
  return href ? (
    <a href={href} className="flex min-w-0 items-center gap-2 underline-offset-4 hover:underline">
      {text}
    </a>
  ) : (
    <span className="flex min-w-0 items-center gap-2">{text}</span>
  );
}

/** The document input for one field of `model`, bound for the form's `input` hook. */
export function bindFile(model: string, field: string) {
  return (props: FieldControlProps) => <FileInput {...props} model={model} field={field} />;
}

export function FileInput({
  accept = ACCEPT,
  choose: chooseLabel = w.chooseFile,
  player,
  id,
  name,
  value,
  record,
  onChange,
  model,
  field,
  // Not for the DOM.
  values: _values,
  set: _set,
  working,
  timeZone: _timeZone,
  "aria-describedby": describedBy,
  ...aria
}: FieldControlProps & {
  model: string;
  field: string;
  /** Other kinds than a document's, and the button's own words for them. */
  accept?: string;
  choose?: string;
  /** What plays the saved file, over its name (src/kit/SoundInput.tsx). */
  player?: (value: FileValue, href: string) => React.ReactNode;
}) {
  const current = parse(value);
  // The saved one is served from its record; one just chosen is not saved yet.
  const [saved] = useState(() => parse(value)?.file);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  async function choose(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    working?.(true);
    setFailure(undefined);
    try {
      onChange(JSON.stringify(await send(model, field, file)));
    } catch (error) {
      setFailure(refusalText(error, w.fileNotAdded));
    } finally {
      setBusy(false);
      working?.(false);
    }
  }
  const address =
    current && record !== undefined && current.file === saved
      ? `/files/${model}/${record}/${field}`
      : undefined;
  const href = address && versioned(address, current);
  // What a person reaches is the button: it is the field's control, named by its words and the label.
  const button = {
    id,
    "aria-labelledby": `${id} ${id}-label`,
    "aria-describedby": describedBy,
  };
  return (
    <div className="space-y-2" {...aria}>
      {current && address && player?.(current, address)}
      {current ? (
        <div className="flex flex-wrap items-center gap-3">
          <Shown value={current} href={href} />
          <Button
            {...button}
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => fileInput.current?.click()}
          >
            {w.replace}
          </Button>
          <Button
            id={`${id}-remove`}
            type="button"
            variant="ghost"
            aria-labelledby={`${id}-remove ${id}-label`}
            disabled={busy}
            onClick={() => onChange("")}
          >
            <X aria-hidden className="size-4" /> {w.remove}
          </Button>
        </div>
      ) : (
        <Button
          {...button}
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          <FilePlus aria-hidden className="size-4" /> {busy ? w.adding : chooseLabel}
        </Button>
      )}
      <input
        ref={fileInput}
        name={name}
        type="file"
        aria-hidden
        disabled={busy}
        accept={accept}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void choose(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </div>
  );
}

/** The documents input (several, in order) for one field of `model`. */
export function bindFiles(model: string, field: string, max: number) {
  return (props: FieldControlProps) => (
    <FilesInput {...props} model={model} field={field} max={max} />
  );
}

export function FilesInput({
  id,
  name,
  value,
  record,
  onChange,
  model,
  field,
  max,
  // Not for the DOM.
  values: _values,
  set: _set,
  working,
  timeZone: _timeZone,
  "aria-describedby": describedBy,
  ...aria
}: FieldControlProps & { model: string; field: string; max: number }) {
  const files = parseList(value);
  // A saved document is served by its place in the saved record, which moving does not change
  // until the record is saved.
  const [stored] = useState(() => new Map(parseList(value).map((f, i) => [f.file, i])));
  // Every change is made to the latest list, which a document may join before it is drawn.
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(files);
  const seen = useRef(value);
  if (seen.current !== value) {
    seen.current = value;
    latest.current = files;
  }
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  const set = (next: FileValue[]) => {
    latest.current = next;
    onChange(next.length ? JSON.stringify(next) : "");
  };
  async function add(chosen: FileList | null) {
    if (!chosen?.length) return;
    setBusy(true);
    working?.(true);
    setFailure(undefined);
    const failed: string[] = [];
    try {
      // A copy: the picker is emptied, and its own list with it, while these are on their way.
      for (const file of [...chosen]) {
        if (latest.current.length >= max) {
          failed.push(w.atMostFiles(max));
          break;
        }
        try {
          const sent = await send(model, field, file);
          set([...latest.current, sent]);
        } catch (error) {
          // The others go on; the ones left out are named.
          failed.push(`${file.name}: ${refusalText(error, w.fileNotAdded)}`);
        }
      }
      if (failed.length) setFailure(failed.join(" "));
    } finally {
      setBusy(false);
      working?.(false);
    }
  }
  const move = (from: number, to: number) => {
    const next = [...latest.current];
    const [taken] = next.splice(from, 1);
    if (taken) next.splice(to, 0, taken);
    set(next);
  };
  // The field's control is the button that adds, named by its words and the label; with no room for
  // more there is none, and the list is the field.
  const full = files.length >= max;
  const named = {
    id,
    "aria-labelledby": full ? `${id}-label` : `${id} ${id}-label`,
    "aria-describedby": describedBy,
  };
  return (
    <div ref={root} className="space-y-2" {...aria} {...(full && { role: "group", ...named })}>
      {files.length > 0 && (
        <ul className="space-y-1">
          {files.map((f, i) => {
            const at = stored.get(f.file);
            return (
              <li key={f.file} className="flex items-center gap-2">
                <Shown
                  value={f}
                  href={
                    at !== undefined && record !== undefined
                      ? versioned(`/files/${model}/${record}/${field}/${at}`, f)
                      : undefined
                  }
                />
                <span className="ml-auto flex shrink-0 gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={w.moveEarlier(f.name)}
                    disabled={i === 0}
                    data-part="earlier"
                    onClick={() => {
                      move(i, i - 1);
                      stripFocus(root.current, i - 1, "earlier");
                    }}
                  >
                    <ChevronUp aria-hidden className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={w.moveLater(f.name)}
                    disabled={i === files.length - 1}
                    data-part="later"
                    onClick={() => {
                      move(i, i + 1);
                      stripFocus(root.current, i + 1, "later");
                    }}
                  >
                    <ChevronDown aria-hidden className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={w.removeIt(f.name)}
                    data-part="remove"
                    onClick={() => {
                      set(latest.current.filter((_, j) => j !== i));
                      stripFocus(root.current, i);
                    }}
                  >
                    <X aria-hidden className="size-4" />
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {!full && (
        <Button
          {...named}
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          <FilePlus aria-hidden className="size-4" /> {busy ? w.adding : w.addFiles}
        </Button>
      )}
      <input
        ref={fileInput}
        name={name}
        type="file"
        aria-hidden
        disabled={busy}
        multiple
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void add(e.target.files);
          e.target.value = "";
        }}
      />
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </div>
  );
}

function parse(value: string): FileValue | undefined {
  try {
    const parsed = value ? (JSON.parse(value) as FileValue) : undefined;
    return parsed && typeof parsed.file === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function parseList(value: string): FileValue[] {
  try {
    const parsed = value ? (JSON.parse(value) as FileValue[]) : [];
    return Array.isArray(parsed) ? parsed.filter((f) => typeof f?.file === "string") : [];
  } catch {
    return [];
  }
}
