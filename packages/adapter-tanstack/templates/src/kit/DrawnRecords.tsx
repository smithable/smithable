// Smithable app kit: a section's records, drawn. Its drawing (src/generated/drawings/) stands in the
// place of its cards. The heading, the links, the pictures and the amounts stay the section's own. Where
// the drawing does not fit what this viewer is shown, the whole section is the ordinary one.
import { useState } from "react";
import { AiMarked } from "./AiMark";
import { AppLink } from "./AppLink";
import { type Fits, misfit, type Words } from "./drawing-fits";
import { RecordCards } from "./LandingRecordCards";

/** What a drawn section is given: what RecordCards is. */
export type Drawn = Parameters<typeof RecordCards>[0];
type Card = NonNullable<Drawn["cards"]>[number];
export function DrawnRecords({
  drawing,
  fits,
  draw,
  ...section
}: Drawn & { drawing: string; fits: Fits; draw: (card: Card) => React.ReactNode }) {
  const cards = section.cards ?? [];
  const [broken, setBroken] = useState<string>();
  const why =
    misfit(cards, fits) ??
    (cards.some((card) => card.picture?.src === broken)
      ? "A picture could not be loaded."
      : undefined);
  // No record to show: the section is not there, as an ordinary one is not.
  if (why && cards.length)
    return (
      <>
        {/* Said where the app is made, never to a visitor. */}
        {import.meta.env.DEV && (
          <i hidden data-sm-undrawn={why} data-sm-section={section.texts?.split(".").at(-1)} />
        )}
        <RecordCards {...section} />
      </>
    );
  const failed = (image: HTMLImageElement) => setBroken(image.getAttribute("src") ?? undefined);
  return (
    <RecordCards {...section}>
      {cards.length > 0 && (
        <ul
          className={`drawn-${drawing}`}
          data-drawing={drawing}
          onErrorCapture={(e) => e.target instanceof HTMLImageElement && failed(e.target)}
          ref={(list) => {
            // One that failed before the page was live told nobody.
            for (const image of list?.querySelectorAll("img") ?? [])
              if (image.complete && !image.naturalWidth && image.currentSrc) failed(image);
          }}
        >
          {cards.map((card) => (
            <li key={card.key} className="relative">
              {draw(card)}
              {card.href && (
                // The whole card opens it; the title is the link that is read and reached by key.
                <AppLink
                  href={card.href}
                  tabIndex={-1}
                  aria-hidden="true"
                  className="absolute inset-0 z-10"
                >
                  {null}
                </AppLink>
              )}
            </li>
          ))}
        </ul>
      )}
    </RecordCards>
  );
}

export function DrawnPicture({ card, className }: { card: Card; className: string }) {
  const { picture } = card;
  // The room is the drawing's, whether or not the picture carries a mark of its own.
  return (
    picture && (
      <div className={className}>
        <AiMarked generated={picture.generated} kind={picture.kind}>
          <img
            data-photo="full"
            src={picture.src}
            alt={picture.alt}
            width={picture.width}
            height={picture.height}
            loading="lazy"
          />
        </AiMarked>
      </div>
    )
  );
}

export function DrawnWords({
  card,
  part,
  className,
}: {
  card: Card;
  part: Words;
  className: string;
}) {
  const words = card[part];
  if (!words) return null;
  if (part !== "title") return <p className={className}>{words}</p>;
  return (
    <h3 className={className}>
      {card.href ? (
        <AppLink href={card.href} className="focus-visible:outline-hidden focus-visible:underline">
          {words}
        </AppLink>
      ) : (
        words
      )}
    </h3>
  );
}
