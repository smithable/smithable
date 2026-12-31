// Smithable app kit: a record as someone who may only read it sees it, and its values shown, for
// the form too (ModelForm.tsx).
import { useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { AiMarked, type PictureKind } from "./AiMark";
import { contactHref } from "./contact-href";
import { pictureSet, versioned } from "./file-address";
import { fileSize, formatValue } from "./format";
import type { AppUi, FieldUi, ModelUi } from "./model";
import { PictureDialog } from "./PictureDialog";
import { WINDOW_FIELDS } from "./show-window";
import { InTextZone } from "./text-zone";
import { w } from "./words";

export function RecordView({
  ui,
  app,
  record,
  bare,
  pictures: picturesLook,
  wide,
  onCancel,
  cancelLabel,
}: {
  ui: ModelUi;
  app: AppUi;
  /** The stored record, with its computed fields worked out. */
  record: Record<string, unknown>;
  /** Leaves out the fields with nothing in them: a visitor's page. */
  bare?: boolean;
  /** The record's first picture field large: aside the fields or on top. */
  pictures?: "aside" | "top";
  /** Whether a field takes the whole width of two columns. */
  wide: (field: FieldUi) => boolean;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  // The record's pictures large (record.pictures): its first picture field, out of the fields.
  // Without that look the field stays in its place, and on a phone it comes first.
  const pictureField = ui.fields.find(
    (f) => (f.kind === "picture" || f.kind === "pictures") && !f.computed,
  );
  const gallery = pictureField && picturesLook ? picturesOf(ui, pictureField, record) : [];
  // The show window is for those who keep the record: someone who only reads it is not told.
  const shownGroups = groups(ui)
    .filter((group) => !group.window)
    .map((group) => ({
      ...group,
      // The title is the page's heading already.
      fields: group.fields.filter(
        (f) =>
          f.name !== ui.titleField &&
          !(gallery.length && f === pictureField) &&
          !(bare && empty(f, record)),
      ),
    }))
    .filter((group) => !bare || group.fields.length);
  const big = gallery.length > 0;
  return (
    <Card
      data-kit="model-form"
      data-part="view"
      data-pictures={big ? picturesLook : undefined}
      className={big && picturesLook === "aside" ? "max-w-6xl" : big ? "max-w-4xl" : "max-w-3xl"}
    >
      <div
        className={cn(
          "p-card",
          big && picturesLook === "aside" ? "grid gap-8 lg:grid-cols-12" : "space-y-6",
        )}
      >
        {big && (
          <div className={picturesLook === "aside" ? "lg:col-span-7" : undefined}>
            <Gallery key={String(record.id)} pictures={gallery} />
          </div>
        )}
        <div
          className={cn("flex flex-col gap-6", big && picturesLook === "aside" && "lg:col-span-5")}
        >
          {shownGroups.map((group) => (
            <section
              key={group.name ?? ""}
              data-part="section"
              className={cn(
                "space-y-4",
                !big && pictureField && group.fields.includes(pictureField) && "max-sm:order-first",
              )}
            >
              {group.title && (
                <h2 className="text-base font-semibold" data-part="title">
                  {group.title}
                </h2>
              )}
              <dl
                className={
                  ui.formColumns === 2 ? "grid gap-6 sm:grid-cols-2" : "flex flex-col gap-5"
                }
              >
                {group.fields.map((field) => (
                  <div
                    key={field.name}
                    data-kit="field"
                    data-field={field.name}
                    className={cn(
                      wide(field) && "sm:col-span-2",
                      field === pictureField && "max-sm:order-first",
                    )}
                  >
                    <dt className="text-sm font-medium text-muted-foreground">{field.label}</dt>
                    <dd
                      className={cn(
                        "mt-1",
                        field.kind === "money" && "text-xl font-semibold tabular-nums",
                      )}
                    >
                      <InTextZone app={app}>{(app) => shown(ui, field, record, app)}</InTextZone>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          {onCancel && (
            <div data-part="actions" className="border-t pt-6">
              <Button type="button" variant="outline" onClick={onCancel}>
                {cancelLabel ?? w.back}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

/** The form's fields in their groups: the sections given, then the rest under no heading. */
export function groups(
  ui: ModelUi,
): { name?: string; title?: string; fields: FieldUi[]; window?: true }[] {
  // A show window's From and Until close the form, as their own group (show-window.md §5).
  if (ui.window) {
    const shown = ui.fields.filter((f) => WINDOW_FIELDS.includes(f.name));
    const rest = groups({
      ...ui,
      window: undefined,
      fields: ui.fields.filter((f) => !shown.includes(f)),
    });
    return [
      ...rest.filter((g) => g.fields.length),
      // Marked as the window's own, so a section the maker named "window" stays theirs.
      { name: "show-window", title: ui.windowTitle ?? w.onShow, fields: shown, window: true },
    ];
  }
  if (!ui.sections?.length) return [{ fields: ui.fields }];
  const placed = new Set(ui.sections.flatMap((s) => s.fields));
  const byName = new Map(ui.fields.map((f) => [f.name, f]));
  const sections = ui.sections.map((s) => ({
    name: s.name,
    title: s.title,
    fields: s.fields.flatMap((name) => byName.get(name) ?? []),
  }));
  const rest = ui.fields.filter((f) => !placed.has(f.name));
  return rest.length ? [...sections, { fields: rest }] : sections;
}

/** A record's pictures as addresses, for the gallery: one picture, or each of several. */
function picturesOf(ui: ModelUi, field: FieldUi, record: Record<string, unknown>) {
  const value = ui.filesPath ? record[field.name] : undefined;
  const base = `${ui.filesPath}/${String(record.id)}/${field.name}`;
  const list = (
    field.kind === "picture" ? (value ? [value] : []) : Array.isArray(value) ? value : []
  ) as ({
    alt?: string;
    generated?: boolean;
    kind?: PictureKind;
  } & Parameters<typeof pictureSet>[1] & {})[];
  return list.map((p, i) => {
    const address = field.kind === "picture" ? base : `${base}/${i}`;
    return {
      src: versioned(address, p),
      srcSet: pictureSet(address, p),
      alt: p.alt ?? "",
      generated: p.generated,
      kind: p.kind,
    };
  });
}

/**
 * The pictures large, the first shown; several get a strip of thumbnails, buttons that switch the
 * large one in place, the one shown marked. An AI's picture keeps its mark.
 */
function Gallery({ pictures }: { pictures: Picture[] }) {
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const shownPicture = pictures[at] ?? pictures[0];
  if (!shownPicture) return null;
  return (
    <div data-part="gallery" className="space-y-3">
      <button
        type="button"
        aria-label={w.openPicture(shownPicture.alt || w.pictureOf(at + 1, pictures.length))}
        onClick={() => dialog.current?.showModal()}
        className="block w-full rounded-[var(--picture-radius,var(--radius-lg))] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AiMarked generated={shownPicture.generated} kind={shownPicture.kind} full>
          <img
            data-photo="full"
            src={shownPicture.src}
            srcSet={shownPicture.srcSet}
            sizes="(min-width: 1024px) 50vw, 100vw"
            alt={shownPicture.alt}
            className="aspect-[4/3] w-full rounded-[var(--picture-radius,var(--radius-lg))] object-cover"
          />
        </AiMarked>
      </button>
      {pictures.length > 1 && (
        <ul className="flex snap-x gap-2 overflow-x-auto pb-1">
          {pictures.map((p, i) => (
            <li key={p.src} className="shrink-0 snap-start">
              <button
                type="button"
                aria-pressed={i === at}
                aria-label={w.pictureOf(i + 1, pictures.length)}
                onClick={() => setAt(i)}
                className={cn(
                  "block overflow-hidden rounded-[min(var(--picture-radius,var(--radius-md)),var(--radius-md))] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                  i === at ? "ring-2 ring-primary" : "opacity-80 hover:opacity-100",
                )}
              >
                <AiMarked generated={p.generated} kind={p.kind} tiny>
                  <img
                    data-photo="full"
                    src={p.src}
                    srcSet={p.srcSet}
                    sizes="5rem"
                    alt=""
                    loading="lazy"
                    className="h-16 w-20 object-cover"
                  />
                </AiMarked>
              </button>
            </li>
          ))}
        </ul>
      )}
      <PictureDialog
        dialog={dialog}
        pictures={pictures.map((image) => ({ image }))}
        open={at}
        show={(i) => setAt((i + pictures.length) % pictures.length)}
      />
    </div>
  );
}

type Picture = {
  src: string;
  srcSet?: string | undefined;
  alt: string;
  generated?: boolean | undefined;
  kind?: PictureKind | undefined;
};

/**
 * A record's pictures in their place among the fields. On a phone each is as wide as the card
 * (several a row to swipe, the next one peeking in); on a wider screen they keep their own
 * shape. Each opens whole over the page.
 */
function PictureRow({ pictures, single }: { pictures: Picture[]; single: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(0);
  const show = (i: number) => setOpen((i + pictures.length) % pictures.length);
  return (
    <>
      <ul
        data-part="pictures"
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 sm:snap-proximity"
      >
        {pictures.map((p, i) => (
          <li
            key={p.src}
            className={cn(
              "shrink-0 snap-start",
              pictures.length > 1 ? "w-[85%] sm:w-auto" : "w-full sm:w-auto",
            )}
          >
            <button
              type="button"
              aria-label={w.openPicture(p.alt || w.pictureOf(i + 1, pictures.length))}
              onClick={() => {
                show(i);
                dialog.current?.showModal();
              }}
              className="block w-full rounded-[var(--picture-radius,var(--radius-md))] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:w-fit"
            >
              <AiMarked generated={p.generated} kind={p.kind} className="w-full sm:w-fit">
                <img
                  data-photo="full"
                  src={p.src}
                  srcSet={p.srcSet}
                  sizes={
                    single ? "(min-width: 640px) 40rem, 100vw" : "(min-width: 640px) 24rem, 85vw"
                  }
                  alt={p.alt}
                  loading={i ? "lazy" : undefined}
                  className={cn(
                    "w-full [--photo-radius:var(--radius-md)]",
                    single
                      ? "max-h-[70vh] object-contain sm:max-h-96 sm:w-auto"
                      : "aspect-[3/2] object-cover sm:aspect-auto sm:h-56 sm:w-auto",
                  )}
                />
              </AiMarked>
            </button>
          </li>
        ))}
      </ul>
      <PictureDialog
        dialog={dialog}
        pictures={pictures.map((image) => ({ image }))}
        open={open}
        show={show}
      />
    </>
  );
}

/** An email address or a phone number as a link that writes or calls; a made-up one is no link. */
export function contactLink(field: FieldUi, value: unknown, id?: string) {
  if ((field.kind !== "email" && field.kind !== "phone") || typeof value !== "string" || !value)
    return undefined;
  const href = contactHref(
    field.kind === "email" ? `mailto:${value}` : `tel:${value.replace(/[^+\d]/g, "")}`,
    value,
  );
  return href ? (
    <a id={id} href={href} data-part="contact" className="underline underline-offset-4">
      {value}
    </a>
  ) : undefined;
}

/** Whether a field has nothing to show: a no and a zero are something. */
function empty(field: FieldUi, record: Record<string, unknown>) {
  const value = record[field.name];
  if (field.relation) {
    const related = record[field.relation.key] as Record<string, unknown> | null | undefined;
    return !related || Boolean(related.deletedAt);
  }
  return (
    value === null || value === undefined || value === "" || (Array.isArray(value) && !value.length)
  );
}

/** A stored value as someone who may only read sees it: pictures shown, Markdown formatted. */
export function shown(ui: ModelUi, field: FieldUi, record: Record<string, unknown>, app: AppUi) {
  const value = record[field.name];
  const base = `${ui.filesPath}/${String(record.id)}/${field.name}`;
  if (field.kind === "picture" || field.kind === "pictures") {
    const pictures = picturesOf(ui, field, record);
    return pictures.length ? (
      <PictureRow pictures={pictures} single={field.kind === "picture"} />
    ) : (
      "—"
    );
  }
  if (ui.filesPath && field.stored && value) return field.stored({ value, href: base });
  // A document is a link to it, with its size; several, a list of them.
  if (field.kind === "file" || field.kind === "files") {
    const list = (
      field.kind === "file" ? (value ? [value] : []) : Array.isArray(value) ? value : []
    ) as {
      name?: string;
      size?: number;
    }[];
    return ui.filesPath && list.length ? (
      <ul data-part="files" className="space-y-1">
        {list.map((f, i) => (
          <li key={`${base}/${i}`}>
            <a
              href={versioned(
                field.kind === "file" ? base : `${base}/${i}`,
                f as { file?: string },
              )}
              className="underline underline-offset-4"
            >
              {f.name}
            </a>{" "}
            <span className="text-muted-foreground">{fileSize(Number(f.size ?? 0))}</span>
          </li>
        ))}
      </ul>
    ) : (
      "—"
    );
  }
  if (field.view && typeof value === "string" && value) return field.view({ text: value });
  if (field.relation) {
    const related = record[field.relation.key] as Record<string, unknown> | null | undefined;
    // One in the trash shows as a dash (its value is then null).
    const title = related?.deletedAt ? null : related?.[field.relation.titleField];
    // Someone who has given no name is said to have none yet, never shown as nobody.
    if (field.kind === "user" && related && !title) return w.noNameYet;
    return formatValue(field, title ?? value, app);
  }
  if (field.kind === "text" && typeof value === "string" && value)
    return <p className="whitespace-pre-wrap">{value}</p>;
  return contactLink(field, value) ?? formatValue(field, value, app);
}
