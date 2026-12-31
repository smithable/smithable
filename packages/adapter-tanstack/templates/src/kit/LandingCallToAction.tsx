// Smithable app kit: a landing page's call to action. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import {
  type Banded,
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
}) {
  const band = background ? "primary" : givenBand;
  const field = !!givenField && givenField !== "none" && !background && band === "none";
  return (
    <section
      {...sectionHooks(texts)}
      id={id}
      {...frame(band, field ? "py-16" : "py-12")}
      {...pictureFrame(background)}
      data-field-tone={field ? "light" : undefined}
    >
      {background && <SectionBackdrop image={background} />}
      {field && <div aria-hidden data-field-layer={givenField} />}
      {/* On the primary band the band is its box: the words on it, the button inverse. */}
      <div
        data-part="call-to-action"
        className={
          band === "primary"
            ? "py-4"
            : field
              ? "px-6 py-12 sm:px-12"
              : "rounded-xl bg-primary px-6 py-12 text-primary-foreground sm:px-12"
        }
      >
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
        {link && (
          <Link
            to={link.to}
            hash={link.hash}
            className={cn(
              buttonVariants({ variant: band === "primary" || field ? "default" : "secondary" }),
              "mt-8 h-12 px-6 text-base",
            )}
          >
            <span {...mark(texts, "button")}>{link.label}</span>
          </Link>
        )}
      </div>
    </section>
  );
}

export function CallToAction(props: Parameters<typeof CallToActionView>[0]) {
  return CallToActionView(translated(props));
}
