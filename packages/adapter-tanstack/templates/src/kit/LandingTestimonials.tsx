// Smithable app kit: a landing page's quotes from customers. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { Card } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { type Banded, mark, Section, translated } from "./LandingSection";
import { w } from "./words";

function TestimonialsView({
  id,
  texts,
  band = "none",
  cardLook,
  eyebrow,
  title,
  items,
  layout = "cards",
}: Banded & {
  title?: string;
  items: { quote?: string; name?: string; role?: string }[];
  /** cards: side by side; carousel: a row that scrolls sideways; one: the first quote, large. */
  layout?: "cards" | "carousel" | "one";
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  /** A short line over the title, e.g. what the section is ("Reviews"). */
  eyebrow?: string;
}) {
  const quote = (item: (typeof items)[number], i: number, large = false) => (
    <figure className={cn("space-y-4", large && "mx-auto max-w-3xl text-center")}>
      <blockquote className={large ? "text-2xl leading-snug sm:text-3xl" : "text-lg"}>
        “<span {...mark(texts, `items.${i}.quote`)}>{item.quote}</span>”
      </blockquote>
      <figcaption className="text-sm">
        <span className="font-semibold" {...mark(texts, `items.${i}.name`)}>
          {item.name}
        </span>
        {item.role && (
          <span className="text-muted-foreground">
            , <span {...mark(texts, `items.${i}.role`)}>{item.role}</span>
          </span>
        )}
      </figcaption>
    </figure>
  );
  const first = items[0];
  return (
    <Section
      id={id ?? "testimonials"}
      texts={texts}
      band={band}
      cardLook={cardLook}
      eyebrow={eyebrow}
      title={title}
      layout={layout ?? "cards"}
    >
      {layout === "one" && first ? (
        quote(first, 0, true)
      ) : (
        <ul
          className={
            layout === "carousel"
              ? "flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2"
              : "grid gap-4 md:grid-cols-2 lg:grid-cols-3"
          }
          // A row that scrolls sideways: reachable with the keyboard's arrow keys.
          {...(layout === "carousel" ? { tabIndex: 0, "aria-label": title ?? w.testimonials } : {})}
        >
          {items.map((item, i) => (
            <li
              key={item.quote}
              className={
                layout === "carousel"
                  ? "w-[85%] shrink-0 snap-start sm:w-[45%] lg:w-[31%]"
                  : undefined
              }
            >
              <Card className="h-full p-card">{quote(item, i)}</Card>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function Testimonials(props: Parameters<typeof TestimonialsView>[0]) {
  return TestimonialsView(translated(props));
}
