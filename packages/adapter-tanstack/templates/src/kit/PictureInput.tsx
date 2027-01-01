// Smithable app kit: choosing a picture for a record. The browser scales it to at most 1600 px
// on the long side and encodes WebP, so a phone's 12 MB photo never travels; the server checks
// the file again (src/kit/uploads.ts). A wider picture is also sent 480 and 960 wide, for small
// screens and cards. The form keeps the picture as JSON text, as its other values are text, and
// stores { file, alt, width, height, smaller } on the record.

import { ChevronLeft, ChevronRight, ImagePlus, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Input, Label } from "#/components/ui/input";
import { AiMarked, type PictureKind } from "./AiMark";
import { versioned } from "./file-address";
import { stripFocus } from "./focus";
import type { FieldControlProps } from "./model";
import { refusalText } from "./refusal";
import { w } from "./words";

export interface PictureValue {
  file: string;
  alt: string;
  width: number;
  height: number;
  /** Made by an AI (a sample record's picture from the image library): marked where shown. */
  generated?: true;
  /** What it is (picture-kinds.md §2): the badge's default follows it. */
  kind?: PictureKind;
  /** The same picture narrower, each its own file (src/kit/uploads.ts, SmallerPicture). */
  smaller?: { file: string; width: number; height: number }[];
}

const MAX_SIDE = 1600;
/** The widths a wider picture is also sent at (src/kit/uploads.ts, PICTURE_WIDTHS). */
const WIDTHS = [480, 960];

/** A picture drawn at a size and encoded as WebP. */
function toWebp(bitmap: ImageBitmap, width: number, height: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(w.pictureNotRead))),
      "image/webp",
      0.82,
    ),
  );
}

/**
 * A picture as the address it is shown from until its record is saved, and never stored or sent: a
 * data: one, which the app's policy lets in (src/kit/security.ts); a blob: one it does not.
 */
function shownAt(webp: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(w.pictureNotRead));
    reader.readAsDataURL(webp);
  });
}

/**
 * Sends a chosen picture for a field: scaled down to at most MAX_SIDE on the long side, then a copy
 * at each of WIDTHS narrower than that, under the receipt the picture was given. A copy that fails
 * is left out; the picture is then shown at its own size.
 */
async function sendPicture(
  model: string,
  field: string,
  file: File,
): Promise<{ stored: Omit<PictureValue, "alt">; shown: string }> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(w.pictureNotRead);
  });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const webp = await toWebp(
      bitmap,
      Math.round(bitmap.width * scale),
      Math.round(bitmap.height * scale),
    );
    // One that stalls is given up: the form's save waits for it.
    const send = (body: Blob, query = "") =>
      fetch(`/files/${model}/${field}${query}`, {
        method: "POST",
        headers: { "Content-Type": "image/webp" },
        body,
        signal: AbortSignal.timeout(query ? 30_000 : 120_000),
      }).catch(() => {
        throw new Error(w.pictureNotAdded);
      });
    const response = await send(webp);
    if (response.status === 413) throw new Error(w.pictureTooLarge);
    if (!response.ok) throw new Error((await response.text()) || w.pictureRefused);
    const stored = (await response.json()) as Omit<PictureValue, "alt"> & { receipt?: string };
    const smaller: NonNullable<PictureValue["smaller"]> = [];
    for (const width of WIDTHS) {
      if (width >= stored.width || !stored.receipt) continue;
      try {
        const copy = await toWebp(
          bitmap,
          width,
          Math.round((stored.height * width) / stored.width),
        );
        const sent = await send(copy, `?smallerOf=${encodeURIComponent(stored.receipt)}`);
        if (sent.ok) smaller.push(await sent.json());
      } catch {
        // Left out: the picture is shown at its own size.
      }
    }
    return { stored: smaller.length ? { ...stored, smaller } : stored, shown: await shownAt(webp) };
  } finally {
    bitmap.close();
  }
}

/** The picture input for one field of `model`, bound for the form's `input` hook. */
export function bindPicture(model: string, field: string) {
  return (props: FieldControlProps) => <PictureInput {...props} model={model} field={field} />;
}

export function PictureInput({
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
}: FieldControlProps & { model: string; field: string }) {
  const picture = parse(value);
  // The description may be edited while a picture uploads: the upload keeps the latest.
  // Every change is made to the latest value, which an upload may set before it is drawn.
  const latest = useRef(value);
  const seen = useRef(value);
  if (seen.current !== value) {
    seen.current = value;
    latest.current = value;
  }
  const set = (next: string) => {
    latest.current = next;
    onChange(next);
  };
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  const altId = useId();

  async function choose(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    working?.(true);
    setFailure(undefined);
    const described = parse(latest.current)?.alt;
    try {
      const { stored, shown } = await sendPicture(model, field, file);
      setPreview(shown);
      // The old picture's description is not the new one's; one typed meanwhile is.
      const alt = parse(latest.current)?.alt ?? "";
      set(JSON.stringify({ ...stored, alt: alt === described ? "" : alt }));
    } catch (error) {
      setFailure(`${file.name}: ${refusalText(error, w.pictureNotAdded)}`);
    } finally {
      setBusy(false);
      working?.(false);
    }
  }

  // A stored picture shows from its record's address; a picture just chosen from the browser's copy.
  const src =
    preview ??
    (picture && record !== undefined
      ? versioned(`/files/${model}/${record}/${field}`, picture)
      : undefined);
  // What a person reaches is the button: it is the field's control, named by its words and the label.
  const button = {
    id,
    "aria-labelledby": `${id} ${id}-label`,
    "aria-describedby": describedBy,
  };
  return (
    <div className="space-y-3" {...aria}>
      {picture ? (
        <div className="flex flex-wrap items-start gap-4">
          {src ? (
            <AiMarked generated={picture.generated} kind={picture.kind} className="shrink-0">
              <img
                data-photo="plain"
                src={src}
                alt={picture.alt}
                width={picture.width}
                height={picture.height}
                className="h-32 w-auto rounded-md border object-cover"
              />
            </AiMarked>
          ) : (
            <div className="flex h-32 w-32 items-center justify-center rounded-md border bg-muted text-sm text-muted-foreground">
              {picture.width}×{picture.height}
            </div>
          )}
          <div className="grow space-y-2">
            <Label htmlFor={altId}>{w.pictureDescription}</Label>
            <Input
              id={altId}
              value={picture.alt}
              maxLength={200}
              onChange={(e) =>
                set(JSON.stringify({ ...parse(latest.current), alt: e.target.value }))
              }
            />
            <div className="flex gap-2">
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
                onClick={() => set("")}
              >
                <X aria-hidden className="size-4" /> {w.remove}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <Button
          {...button}
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          <ImagePlus aria-hidden className="size-4" /> {busy ? w.adding : w.choosePicture}
        </Button>
      )}
      <input
        ref={fileInput}
        name={name}
        type="file"
        aria-hidden
        disabled={busy}
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void choose(e.target.files?.[0]);
          // Emptied, so the same picture can be chosen again.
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

function parse(value: string): PictureValue | undefined {
  try {
    const parsed = value ? (JSON.parse(value) as PictureValue) : undefined;
    return parsed && typeof parsed.file === "string" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The pictures input (several pictures, the first the cover) for one field of `model`. */
export function bindPictures(model: string, field: string, max: number) {
  return (props: FieldControlProps) => (
    <PicturesInput {...props} model={model} field={field} max={max} />
  );
}

/**
 * Several pictures as a strip: add (several at once), describe, move, remove; the first is the
 * cover. The form keeps them as JSON text, a list of { file, alt, width, height }.
 */
export function PicturesInput({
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
  const pictures = parseList(value);
  // A stored picture is served by its place in the saved record, which moving does not change
  // until the record is saved; a new one shows from the browser's copy.
  const [stored] = useState(() => new Map(parseList(value).map((p, i) => [p.file, i])));
  const [previews] = useState(() => new Map<string, string>());
  // Every change is made to the latest list, which a picture may join before it is drawn.
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(pictures);
  const seen = useRef(value);
  if (seen.current !== value) {
    seen.current = value;
    latest.current = pictures;
  }
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [dragged, setDragged] = useState<number>();
  const fileInput = useRef<HTMLInputElement>(null);
  // The picture being replaced, by its file: it may move while the new one uploads.
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacing = useRef<string>(undefined);
  const set = (next: PictureValue[]) => {
    latest.current = next;
    onChange(next.length ? JSON.stringify(next) : "");
  };
  const move = (from: number, to: number) => {
    const next = [...latest.current];
    const [moved] = next.splice(from, 1);
    if (moved) next.splice(to, 0, moved);
    set(next);
  };

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    working?.(true);
    setFailure(undefined);
    try {
      const failed: string[] = [];
      let full = false;
      for (const file of [...files]) {
        if (latest.current.length >= max) {
          full = true;
          break;
        }
        try {
          const { stored: saved, shown } = await sendPicture(model, field, file);
          previews.set(saved.file, shown);
          set([...latest.current, { ...saved, alt: "" }]);
        } catch (error) {
          // The others go on; the ones left out are named.
          failed.push(`${file.name}: ${refusalText(error, w.pictureNotAdded)}`);
        }
      }
      if (full) failed.push(w.atMostPictures(max));
      if (failed.length) setFailure(failed.join(" "));
    } finally {
      setBusy(false);
      working?.(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  /** A new picture in the old one's place, without the old description; one typed meanwhile stays. */
  async function replace(file: File | undefined) {
    const old = replacing.current;
    if (!file || !old) return;
    setBusy(true);
    working?.(true);
    setFailure(undefined);
    const described = latest.current.find((p) => p.file === old)?.alt;
    try {
      const { stored: saved, shown } = await sendPicture(model, field, file);
      previews.set(saved.file, shown);
      set(
        latest.current.map((p) =>
          p.file === old ? { ...saved, alt: p.alt === described ? "" : p.alt } : p,
        ),
      );
    } catch (error) {
      setFailure(`${file.name}: ${refusalText(error, w.pictureNotAdded)}`);
    } finally {
      setBusy(false);
      working?.(false);
      if (replaceInput.current) replaceInput.current.value = "";
    }
  }

  const src = (p: PictureValue) =>
    previews.get(p.file) ??
    (record !== undefined && stored.has(p.file)
      ? versioned(`/files/${model}/${record}/${field}/${stored.get(p.file)}`, p)
      : undefined);
  // The field's control is the button that adds, named by its words and the label; with no room for
  // more there is none, and the list is the field.
  const full = pictures.length >= max;
  const named = {
    id,
    "aria-labelledby": full ? `${id}-label` : `${id} ${id}-label`,
    "aria-describedby": describedBy,
  };
  return (
    <div ref={root} className="space-y-3" {...aria} {...(full && { role: "group", ...named })}>
      {pictures.length > 0 && (
        <ol className="grid gap-4 sm:grid-cols-2">
          {pictures.map((p, i) => (
            <li
              key={p.file}
              data-part="picture"
              draggable
              onDragStart={() => setDragged(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (dragged !== undefined && dragged !== i) move(dragged, i);
                setDragged(undefined);
              }}
              className="space-y-2 rounded-md border p-3"
            >
              <div className="relative">
                {src(p) ? (
                  // Opens large: a link, so it works where the form is read only.
                  <a href={src(p)} target="_blank" rel="noreferrer">
                    <AiMarked generated={p.generated} kind={p.kind}>
                      <img
                        data-photo="plain"
                        src={src(p)}
                        alt={p.alt}
                        width={p.width}
                        height={p.height}
                        className="aspect-[3/2] w-full rounded-md object-cover"
                      />
                    </AiMarked>
                  </a>
                ) : (
                  <div className="flex aspect-[3/2] items-center justify-center rounded-md bg-muted text-sm text-muted-foreground">
                    {p.width}×{p.height}
                  </div>
                )}
                {i === 0 && (
                  <span className="absolute top-2 left-2 rounded-md bg-background px-2 py-0.5 text-xs font-semibold">
                    {w.cover}
                  </span>
                )}
              </div>
              <Label htmlFor={`${id}-alt-${i}`}>{w.pictureDescription}</Label>
              <Input
                id={`${id}-alt-${i}`}
                aria-label={`${w.pictureDescription} · ${w.pictureDescriptionN(i + 1)}`}
                value={p.alt}
                maxLength={200}
                onChange={(e) =>
                  set(latest.current.map((q, j) => (j === i ? { ...q, alt: e.target.value } : q)))
                }
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || i === 0}
                  aria-label={w.movePictureEarlier(i + 1)}
                  data-part="earlier"
                  onClick={() => {
                    move(i, i - 1);
                    stripFocus(root.current, i - 1, "earlier");
                  }}
                >
                  <ChevronLeft aria-hidden className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || i === pictures.length - 1}
                  aria-label={w.movePictureLater(i + 1)}
                  data-part="later"
                  onClick={() => {
                    move(i, i + 1);
                    stripFocus(root.current, i + 1, "later");
                  }}
                >
                  <ChevronRight aria-hidden className="size-4" />
                </Button>
              </div>
              {/* Their own row: on a phone, beside the arrows, the form's sticky buttons lie over Replace. */}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  aria-label={w.replacePicture(i + 1)}
                  onClick={() => {
                    replacing.current = p.file;
                    replaceInput.current?.click();
                  }}
                >
                  {w.replace}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  aria-label={w.removePicture(i + 1)}
                  data-part="remove"
                  onClick={() => {
                    set(latest.current.filter((_, j) => j !== i));
                    stripFocus(root.current, i);
                  }}
                >
                  <X aria-hidden className="size-4" /> {w.remove}
                </Button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {!full && (
        <Button
          {...named}
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          <ImagePlus aria-hidden className="size-4" />{" "}
          {busy ? w.adding : pictures.length ? w.addPictures : w.choosePictures}
        </Button>
      )}
      <input
        ref={fileInput}
        name={name}
        type="file"
        aria-hidden
        disabled={busy}
        accept="image/*"
        multiple
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => add(e.target.files)}
      />
      <input
        ref={replaceInput}
        type="file"
        aria-label={w.replace}
        disabled={busy}
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => replace(e.target.files?.[0])}
      />
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </div>
  );
}

function parseList(value: string): PictureValue[] {
  try {
    const parsed = value ? (JSON.parse(value) as PictureValue[]) : [];
    return Array.isArray(parsed) ? parsed.filter((p) => typeof p?.file === "string") : [];
  } catch {
    return [];
  }
}
