// Smithable app kit: a landing page's text section, a heading and paragraphs. To change it, copy
// this file into src/custom/components/ and edit the copy.
import { cn } from "#/lib/utils";
import {
  ALIGN,
  type Banded,
  Eyebrow,
  frame,
  HeadingAside,
  INLINE,
  type LandingImage,
  leading,
  mark,
  pictureFrame,
  SectionBackdrop,
  sectionHooks,
  translated,
} from "./LandingSection";

/** A text section: a heading and paragraphs (a blank line between them in the content file). */
function TextSectionView({
  texts,
  background,
  band = "none",
  eyebrow,
  id,
  title,
  text,
  heading,
}: Banded & {
  id: string;
  /** aside: from lg the title in a column of its own, the paragraphs beside it. */
  heading?: "above" | "aside";
  title?: string;
  text?: string;
  texts?: string;
  background?: LandingImage;
  /** A short line over the title, e.g. what the section is ("Our story"). */
  eyebrow?: string;
}) {
  const aside = heading === "aside" && !!text && !!(title || eyebrow);
  const head = (
    <>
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
    </>
  );
  // The paragraphs read from the start; their column moves to the middle with the heading.
  const words = text && (
    <div
      className={cn(!aside && "mt-3", "max-w-2xl space-y-3 text-lg", INLINE)}
      {...mark(texts, "text")}
    >
      {text.split(/\n\s*\n/).map((paragraph, position) => (
        <p key={`${position}:${paragraph}`}>{paragraph}</p>
      ))}
    </div>
  );
  return (
    <section
      id={id}
      {...sectionHooks(texts)}
      aria-labelledby={title ? `${id}-title` : undefined}
      {...frame(band, "py-10")}
      {...pictureFrame(background)}
    >
      {background && <SectionBackdrop image={background} />}
      {aside ? (
        <HeadingAside head={head} gap="mt-3">
          {words}
        </HeadingAside>
      ) : (
        <>
          {head}
          {words}
        </>
      )}
    </section>
  );
}

export function TextSection(props: Parameters<typeof TextSectionView>[0]) {
  return TextSectionView(translated(props));
}
