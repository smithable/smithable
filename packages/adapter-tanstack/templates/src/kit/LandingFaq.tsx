// Smithable app kit: a landing page's questions and answers. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { ChevronDown } from "lucide-react";
import { cn } from "#/lib/utils";
import { type Banded, INLINE, mark, Section, translated } from "./LandingSection";

/** Questions that open in place; the browser handles the keyboard and the expanded state. */
function FaqView({
  id,
  texts,
  band = "none",
  eyebrow,
  title,
  items,
  layout = "accordion",
  columns = 1,
  heading,
}: Banded & {
  title?: string;
  items: { question?: string; answer?: string }[];
  /** accordion: answers open on a click; list: every answer shown. */
  layout?: "accordion" | "list";
  /** The list's questions side by side on wide screens: 1 or 2. */
  columns?: 1 | 2;
  /** aside: the title beside the questions from a wide screen. */
  heading?: "above" | "aside";
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  /** A short line over the title, e.g. what the section is ("Questions"). */
  eyebrow?: string;
}) {
  if (layout === "list")
    return (
      <Section
        id={id ?? "faq"}
        texts={texts}
        band={band}
        eyebrow={eyebrow}
        title={title}
        layout="list"
        heading={heading}
      >
        <dl
          className={
            columns === 2
              ? "grid gap-x-10 gap-y-6 md:grid-cols-2"
              : cn("max-w-3xl space-y-6", INLINE)
          }
        >
          {items.map((item, i) => (
            <div key={item.question}>
              <dt className="font-semibold" {...mark(texts, `items.${i}.question`)}>
                {item.question}
              </dt>
              <dd className="mt-1 text-muted-foreground" {...mark(texts, `items.${i}.answer`)}>
                {item.answer}
              </dd>
            </div>
          ))}
        </dl>
      </Section>
    );
  return (
    <Section
      id={id ?? "faq"}
      texts={texts}
      band={band}
      eyebrow={eyebrow}
      title={title}
      layout="accordion"
      heading={heading}
    >
      <div className={cn("max-w-3xl divide-y divide-divider border-y", INLINE)}>
        {items.map((item, i) => (
          <details key={item.question} className="group py-1">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-2 font-semibold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
              <span {...mark(texts, `items.${i}.question`)}>{item.question}</span>
              <ChevronDown
                aria-hidden
                className="size-5 shrink-0 transition-transform group-open:rotate-180"
              />
            </summary>
            <p className="pb-4 text-muted-foreground" {...mark(texts, `items.${i}.answer`)}>
              {item.answer}
            </p>
          </details>
        ))}
      </div>
    </Section>
  );
}

export function Faq(props: Parameters<typeof FaqView>[0]) {
  return FaqView(translated(props));
}
