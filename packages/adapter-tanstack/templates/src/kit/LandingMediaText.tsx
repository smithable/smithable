// Smithable app kit: a landing page's text with a picture beside it. To change it, copy this file
// into src/custom/components/ and edit the copy.
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { AiMarked } from "./AiMark";
import {
  ALIGN,
  type Banded,
  Eyebrow,
  frame,
  type LandingImage,
  type LandingLink,
  leading,
  type MediaLook,
  mark,
  mediaClasses,
  mediaSize,
  sectionHooks,
  translated,
} from "./LandingSection";
import { PictureDialog } from "./PictureDialog";
import { w } from "./words";

function MediaTextView({
  id,
  texts,
  band = "none",
  eyebrow,
  title,
  text,
  image,
  items,
  caption,
  link,
  layout = "split",
  imageSide = "left",
  fit = "cover",
  aspect = "landscape",
  focal = "center",
  field,
}: Banded &
  MediaLook & {
    /** An inverse band's field, a field look by name, dark on the band; its edges fade from the page. */
    field?: string;
    id: string;
    texts?: string;
    eyebrow?: string;
    title?: string;
    text?: string;
    image?: LandingImage;
    caption?: string;
    link?: LandingLink;
    items?: { image: LandingImage }[];
    layout?: "split" | "stacked" | "collage";
    imageSide?: "left" | "right";
  }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(0);
  const collage = layout === "collage";
  const pictures: { image: LandingImage; caption?: string }[] = [
    ...(image ? [{ image, caption }] : []),
    ...(items ?? []),
  ];
  // Lazy images can use their rendered width; the fallback allows for the desktop overlap.
  const collageSizes =
    pictures.length < 2
      ? "auto, 100vw"
      : `auto, (min-width: 640px) calc(${Math.ceil(100 / pictures.length)}vw + 1rem), 50vw`;
  const show = (index: number) => setOpen((index + pictures.length) % pictures.length);
  const dark = !!field && field !== "none" && band === "inverse";
  return (
    <section
      id={id}
      {...sectionHooks(texts)}
      aria-labelledby={title ? `${id}-title` : undefined}
      data-layout={layout}
      {...frame(band, dark ? "py-20" : "py-12")}
      data-field-tone={dark ? "dark" : undefined}
    >
      {dark && <div aria-hidden data-field-layer={field} />}
      <div
        className={cn("grid items-center gap-8", image && layout === "split" && "lg:grid-cols-2")}
      >
        {/* Source and keyboard order stay text then picture, independent of visual side. */}
        <div className="min-w-0">
          {eyebrow && <Eyebrow texts={texts}>{eyebrow}</Eyebrow>}
          {title && (
            <h2
              id={`${id}-title`}
              className={cn(
                "text-[calc(1.5rem*var(--heading-scale))] font-(--heading-weight) tracking-(--heading-tracking) [text-transform:var(--heading-case,none)]",
                leading(title),
                ALIGN,
              )}
              {...mark(texts, "title")}
            >
              {title}
            </h2>
          )}
          {text && (
            <div className="mt-3 max-w-2xl space-y-3 text-lg" {...mark(texts, "text")}>
              {text.split(/\n\s*\n/).map((paragraph, position) => (
                <p key={`${position}:${paragraph}`}>{paragraph}</p>
              ))}
            </div>
          )}
          {link && (
            <Link
              to={link.to}
              hash={link.hash}
              className={cn(buttonVariants(), "mt-5")}
              {...mark(texts, "button")}
            >
              {link.label}
            </Link>
          )}
        </div>
        {collage && pictures.length > 0 && (
          <ul
            className={cn(
              "grid gap-3 sm:flex sm:items-start sm:gap-0 sm:pb-4",
              pictures.length > 1 && "grid-cols-2",
            )}
          >
            {pictures.map(({ image: photo, caption: note }, index) => (
              <li
                key={`${index}:${photo.src}`}
                className={cn(
                  "relative min-w-0 flex-1 focus-within:z-10",
                  index > 0 && "sm:-ms-4",
                  index % 2 === 1 && "sm:mt-4",
                )}
              >
                <figure>
                  <button
                    type="button"
                    aria-label={w.openPicture(photo.alt)}
                    className="block w-full overflow-hidden rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))] border-2 border-background bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                    onClick={() => {
                      show(index);
                      dialog.current?.showModal();
                    }}
                  >
                    <AiMarked generated={photo.generated} kind={photo.kind}>
                      <img
                        data-photo="full"
                        src={photo.src}
                        alt={photo.alt}
                        srcSet={photo.srcSet}
                        sizes={photo.srcSet && collageSizes}
                        loading="lazy"
                        {...mediaSize(aspect)}
                        className={cn("block w-full", mediaClasses({ fit, aspect, focal }))}
                      />
                    </AiMarked>
                  </button>
                  {note && (
                    <figcaption
                      className="mt-2 text-sm text-muted-foreground"
                      {...mark(texts, "caption")}
                    >
                      {note}
                    </figcaption>
                  )}
                </figure>
              </li>
            ))}
          </ul>
        )}
        {!collage && image && (
          <figure
            className={cn(
              "min-w-0",
              layout === "split" && imageSide === "left" && "lg:order-first",
            )}
          >
            <button
              type="button"
              className="block w-full overflow-hidden rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))] bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
              aria-label={w.openPicture(image.alt)}
              onClick={() => dialog.current?.showModal()}
            >
              <AiMarked generated={image.generated} kind={image.kind}>
                <img
                  data-photo="full"
                  src={image.src}
                  alt={image.alt}
                  srcSet={image.srcSet}
                  sizes={
                    image.srcSet &&
                    (layout === "split" ? "(min-width: 1024px) 50vw, 100vw" : "100vw")
                  }
                  loading="lazy"
                  {...mediaSize(aspect)}
                  className={cn(
                    "block w-full [--photo-radius:var(--radius-lg)]",
                    mediaClasses({ fit, aspect, focal }),
                  )}
                />
              </AiMarked>
            </button>
            {caption && (
              <figcaption
                className="mt-2 text-sm text-muted-foreground"
                {...mark(texts, "caption")}
              >
                {caption}
              </figcaption>
            )}
          </figure>
        )}
      </div>
      <PictureDialog
        dialog={dialog}
        pictures={collage ? pictures : image ? [{ image, caption }] : []}
        open={collage ? open : 0}
        show={collage ? show : () => {}}
      />
    </section>
  );
}

export function MediaText(props: Parameters<typeof MediaTextView>[0]) {
  return MediaTextView(translated(props));
}
