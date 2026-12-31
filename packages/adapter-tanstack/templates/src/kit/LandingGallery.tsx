// Smithable app kit: a landing page's gallery. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { useRef, useState } from "react";
import { cn } from "#/lib/utils";
import { AiMarked } from "./AiMark";
import {
  type Banded,
  type LandingImage,
  type MediaLook,
  mark,
  mediaClasses,
  mediaSize,
  Section,
  translated,
} from "./LandingSection";
import { PictureDialog } from "./PictureDialog";
import { w } from "./words";

/** A gallery's pictures side by side, two on a phone. */
/** The gallery's columns from md to lg, for its pictures' sizes. */
const GALLERY_MIDDLE = { 2: 2, 3: 3, 4: 3, 5: 3, 6: 4 };

const GALLERY_COLUMNS = {
  2: "",
  3: "md:grid-cols-3",
  4: "md:grid-cols-3 lg:grid-cols-4",
  5: "md:grid-cols-3 lg:grid-cols-5",
  6: "md:grid-cols-4 lg:grid-cols-6",
};

/** Pictures in a grid; one opens large in a lightbox, with the arrow keys to move on. */
function GalleryView({
  id,
  texts,
  band = "none",
  eyebrow,
  title,
  text,
  items,
  columns = 3,
  fit,
  aspect,
  focal,
}: Banded &
  MediaLook & {
    title?: string;
    text?: string;
    items: { image?: LandingImage; caption?: string }[];
    /** Pictures side by side on wide screens: 2 to 6. */
    columns?: 2 | 3 | 4 | 5 | 6;
    /** Where a button that leads to this part points. */
    id?: string;
    texts?: string;
    /** A short line over the title, e.g. what the section is ("Our rooms"). */
    eyebrow?: string;
  }) {
  const pictures = items.filter((i): i is { image: LandingImage; caption?: string } =>
    Boolean(i.image),
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(0);
  const show = (i: number) => setOpen((i + pictures.length) % pictures.length);
  return (
    <Section
      id={id ?? "gallery"}
      texts={texts}
      band={band}
      eyebrow={eyebrow}
      title={title}
      text={text}
    >
      <ul className={cn("grid grid-cols-2 gap-3", GALLERY_COLUMNS[columns])}>
        {pictures.map((item, i) => (
          <li key={item.image.src}>
            <figure>
              <button
                type="button"
                className="relative block w-full overflow-hidden rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                aria-label={w.openPicture(item.image.alt)}
                onClick={() => {
                  show(i);
                  dialog.current?.showModal();
                }}
              >
                <AiMarked generated={item.image.generated} kind={item.image.kind}>
                  {/* The theme's frame and corners stand still around the picture that grows. */}
                  <span
                    data-part="picture-frame"
                    className="block overflow-hidden rounded-[var(--picture-radius,var(--radius-lg))] border-(length:--picture-frame)"
                  >
                    <img
                      data-photo="tone"
                      src={item.image.src}
                      alt={item.image.alt}
                      srcSet={item.image.srcSet}
                      sizes={
                        item.image.srcSet &&
                        `(min-width: 1024px) ${Math.ceil(100 / columns)}vw, (min-width: 768px) ${Math.ceil(100 / GALLERY_MIDDLE[columns])}vw, 50vw`
                      }
                      loading="lazy"
                      {...mediaSize(aspect)}
                      className={cn(
                        "aspect-[3/2] w-full object-cover motion-safe:transition-transform motion-safe:duration-(--motion-slow) motion-safe:hover:scale-(--picture-grow)",
                        mediaClasses({ fit, aspect, focal }),
                      )}
                    />
                  </span>
                </AiMarked>
              </button>
              {item.caption && (
                <figcaption
                  className="mt-2 text-sm text-muted-foreground"
                  {...mark(texts, `items.${items.indexOf(item)}.caption`)}
                >
                  {item.caption}
                </figcaption>
              )}
            </figure>
          </li>
        ))}
      </ul>
      <PictureDialog dialog={dialog} pictures={pictures} open={open} show={show} />
    </Section>
  );
}

export function Gallery(props: Parameters<typeof GalleryView>[0]) {
  return GalleryView(translated(props));
}
