// Smithable app kit: a landing page's call to action. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { AiMarked } from "./AiMark";
import {
  type Banded,
  ContactDetails,
  frame,
  type LandingImage,
  type LandingLink,
  leading,
  mark,
  pictureFrame,
  SectionBackdrop,
  sectionHooks,
  translated,
} from "./LandingSection";

function CallToActionView({
  id,
  texts,
  background,
  band: givenBand = "none",
  field: givenField,
  title,
  text,
  link,
  layout = "standard",
  image,
  contact,
}: Banded & {
  title: string;
  text?: string;
  link?: LandingLink;
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  background?: LandingImage;
  /** The light field in place of the primary box, a field look by name: the page's text on it. */
  field?: string;
  /**
   * What stands beside the words from lg, under them before that: its picture, or its button with
   * the ways to reach the business. standard, and either without what it names: nothing.
   */
  layout?: "standard" | "picture" | "contact";
  /** The picture beside the words, shown whole (one behind them is the background). */
  image?: LandingImage;
  contact?: { address?: string; phone?: string; email?: string; hours?: string };
}) {
  const band = background ? "primary" : givenBand;
  const field = !!givenField && givenField !== "none" && !background && band === "none";
  const beside =
    layout === "picture" && image
      ? "picture"
      : layout === "contact" && contact && Object.values(contact).some(Boolean)
        ? "contact"
        : undefined;
  const button = link && (
    <Link
      to={link.to}
      hash={link.hash}
      className={cn(
        buttonVariants({ variant: band === "primary" || field ? "default" : "secondary" }),
        "mt-8 h-12 px-6 text-base",
        beside === "contact" && "lg:mt-0",
      )}
    >
      <span {...mark(texts, "button")}>{link.label}</span>
    </Link>
  );
  const words = (
    <>
      <h2
        className={cn(
          "text-[calc(1.5rem*var(--heading-scale))] font-(--heading-weight) tracking-(--heading-tracking) [text-transform:var(--heading-case,none)] sm:text-[calc(2rem*var(--heading-scale))]",
          leading(title),
        )}
        {...mark(texts, "title")}
      >
        {title}
      </h2>
      {text && (
        <p className="mt-3 max-w-2xl text-lg" {...mark(texts, "text")}>
          {text}
        </p>
      )}
      {beside !== "contact" && button}
    </>
  );
  return (
    <section
      {...sectionHooks(texts)}
      id={id}
      data-layout={beside}
      {...frame(band, field ? "py-16" : "py-12")}
      {...pictureFrame(background)}
      data-field-tone={field ? "light" : undefined}
    >
      {background && <SectionBackdrop image={background} />}
      {field && <div aria-hidden data-field-layer={givenField} />}
      {/* On the primary band the band is its box: the words on it, the button inverse. */}
      <div
        data-part="call-to-action"
        className={cn(
          band === "primary"
            ? "py-4"
            : field
              ? "px-6 py-12 sm:px-12"
              : "rounded-xl bg-primary px-6 py-12 text-primary-foreground sm:px-12",
          beside && "lg:grid lg:grid-cols-2 lg:items-center lg:gap-12",
        )}
      >
        {beside ? <div>{words}</div> : words}
        {beside === "picture" && image && (
          <figure className="mt-8 lg:mt-0">
            <AiMarked
              generated={image.generated}
              kind={image.kind}
              className="mx-auto w-fit max-w-full"
            >
              <img
                data-photo="full"
                src={image.src}
                srcSet={image.srcSet}
                sizes={image.srcSet && "(min-width: 1024px) 50vw, 100vw"}
                alt={image.alt}
                loading="lazy"
                className="mx-auto max-h-96 max-w-full rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))]"
              />
            </AiMarked>
          </figure>
        )}
        {/* The details' icons and links take the words' color, which reads on every surface here. */}
        {beside === "contact" && (
          <div className="[&_.text-primary-text]:text-current">
            {button}
            <div className="mt-6">
              <ContactDetails {...contact} />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export function CallToAction(props: Parameters<typeof CallToActionView>[0]) {
  return CallToActionView(translated(props));
}
