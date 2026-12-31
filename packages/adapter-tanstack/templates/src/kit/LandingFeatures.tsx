// Smithable app kit: a landing page's features, as cards. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { Card } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { AiMarked } from "./AiMark";
import {
  type Banded,
  CARD_COLUMNS,
  type LandingImage,
  mark,
  Section,
  translated,
} from "./LandingSection";

function FeaturesView({
  id,
  texts,
  background,
  band = "none",
  cardLook,
  eyebrow,
  title,
  text,
  items,
  columns = 3,
}: Banded & {
  title?: string;
  text?: string;
  items: { title?: string; text?: string; image?: LandingImage }[];
  /** Items side by side on wide screens: 2 to 6. */
  columns?: 2 | 3 | 4 | 5 | 6;
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  background?: LandingImage;
  /** A short line over the title, e.g. what the section is ("Why us"). */
  eyebrow?: string;
}) {
  // With no title over them, the cards are the next level under the page's.
  const Under = title ? "h3" : "h2";
  return (
    <Section
      id={id ?? "features"}
      texts={texts}
      band={band}
      // On a background picture the cards are its own dark scrim, never glass.
      cardLook={background ? undefined : cardLook}
      eyebrow={eyebrow}
      title={title}
      text={text}
      background={background}
    >
      <ul className={cn("grid gap-4", CARD_COLUMNS[columns])}>
        {items.map((item, i) => (
          <li key={item.title ?? item.text}>
            <Card
              className={cn(
                "h-full space-y-2 p-card",
                background && "border-white/30 bg-black/75 text-white",
              )}
            >
              {item.image && (
                <AiMarked generated={item.image.generated} kind={item.image.kind}>
                  <img
                    data-photo="full"
                    src={item.image.src}
                    alt={item.image.alt}
                    srcSet={item.image.srcSet}
                    sizes={item.image.srcSet && "(min-width: 768px) 33vw, 100vw"}
                    loading="lazy"
                    className="aspect-video w-full [--photo-radius:var(--radius-md)] object-cover"
                  />
                </AiMarked>
              )}
              {item.title && (
                <Under className="text-lg" {...mark(texts, `items.${i}.title`)}>
                  {item.title}
                </Under>
              )}
              {item.text && (
                <p className="text-muted-foreground" {...mark(texts, `items.${i}.text`)}>
                  {item.text}
                </p>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function Features(props: Parameters<typeof FeaturesView>[0]) {
  return FeaturesView(translated(props));
}
