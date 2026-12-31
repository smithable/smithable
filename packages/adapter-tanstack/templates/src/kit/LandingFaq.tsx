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
  /** accordion: answers open on a click; list: every answer shown; rows: each beside its question. */
  layout?: "accordion" | "list" | "rows";
  /** The list's questions side by side on wide screens: 1, 2, or 4 with a rule between them. */
  columns?: 1 | 2 | 4;
  /** aside: the title beside the questions from a wide screen. */
  heading?: "above" | "aside";
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  /** A short line over the title, e.g. what the section is ("Questions"). */
  eyebrow?: string;
}) {
  if (layout !== "accordion") {
    const rows = layout === "rows";
    const ruled = !rows && columns === 4;
    const questions = (
      <dl
        className={cn(
          rows && ["max-w-5xl space-y-6 md:space-y-0", INLINE],
          // Beside its heading the list has two thirds of the width, which hold two.
          ruled && [
            "-ms-6 grid gap-x-6 gap-y-8 sm:grid-cols-2",
            heading !== "aside" && "lg:grid-cols-4",
          ],
          !rows && columns === 2 && "grid gap-x-10 gap-y-6 md:grid-cols-2",
          !rows && columns === 1 && ["max-w-3xl space-y-6", INLINE],
        )}
      >
        {items.map((item, i) => (
          <div
            key={item.question}
            className={
              rows
                ? "md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
                : ruled
                  ? "border-s border-divider ps-6"
                  : undefined
            }
          >
            <dt
              className={cn("font-semibold", rows && "md:py-3 md:pe-8")}
              {...mark(texts, `items.${i}.question`)}
            >
              {item.question}
            </dt>
            <dd
              className={cn(
                "mt-1 text-muted-foreground",
                rows && "md:mt-0 md:border-s md:border-divider md:py-3 md:ps-8",
              )}
              {...mark(texts, `items.${i}.answer`)}
            >
              {item.answer}
            </dd>
          </div>
        ))}
      </dl>
    );
    return (
      <Section
        id={id ?? "faq"}
        texts={texts}
        band={band}
        eyebrow={eyebrow}
        title={title}
        layout={layout}
        heading={heading}
      >
        {/* A rule stands before each question; the first of every line has its own cut off here. */}
        {ruled ? <div className="overflow-hidden">{questions}</div> : questions}
      </Section>
    );
  }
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
