// Smithable app kit: a landing page's plain section, and what its kinds of section share: bands,
// headings, pictures, contact details and the texts in the language now.
import type { LinkProps } from "@tanstack/react-router";
import { Clock, Mail, MapPin, Phone } from "lucide-react";
import { cn } from "#/lib/utils";
import type { PictureKind } from "./AiMark";
import type { Rule } from "./access";
import { contactHref } from "./contact-href";
/* section-picture */
import { BesidePicture, type PlacedPicture, pictureSection } from "./LandingPicture";
/* end-section-picture */
import { textMarker } from "./model";
import { tx, w } from "./words";

export interface LandingLink {
  to: LinkProps["to"];
  /** A section on that page to scroll to ("contact"), for a button that leads to the page's own form. */
  hash?: string;
  label: string;
  page?: string;
  /** Who may open it, for a menu entry not every visitor sees (a members' page in the site frame). */
  access?: Rule;
}

/** A picture from public/, e.g. { src: "/images/hero.webp", alt: "A yoga class" }. */
export interface LandingImage {
  src: string;
  alt: string;
  /** Made by an AI: marked where it is shown whole (AiMark.tsx). */
  generated?: boolean;
  /** What it is (picture-kinds.md §2): the badge's default follows it. */
  kind?: PictureKind;
  /** Its copies in other widths ("/images/hero.webp 1536w, /images/hero-2400.webp 2400w"), when it has them. */
  srcSet?: string;
  /** A licensed cut-out (picture-providers.md §4): a split hero draws it whole, uncropped and unframed. */
  cutout?: true;
}

/** A section's hooks for custom styles: its name, the last part of where its texts are kept. */
export const sectionHooks = (texts: string | undefined) => ({
  "data-kit": "section",
  "data-section": texts?.split(".").at(-1),
});

/** Marks one of a section's texts with where it is kept, e.g. "pages.home.hero.title". */
export const mark = (texts: string | undefined, key: string) =>
  texts ? textMarker(`${texts}.${key}`) : {};

/**
 * A section's band: none, an open section on the page; muted, inverse or
 * primary, the section across the width on that surface of the theme, its content in the page's
 * measure. styles.css gives the text, cards, buttons and links inside the band's colors.
 */
export type Band = "none" | "muted" | "inverse" | "primary";

export type Banded = {
  /** The section across the width on a surface of the theme (none: an open section). */
  band?: Band;
  /** Its cards' look, a cards look by name (src/looks.css), or none: the theme's card, opaque. */
  cardLook?: string;
};

/** The minimum veil keeps white type legible even over white pixels. */
export function SectionBackdrop({ image }: { image: LandingImage }) {
  return (
    <>
      {/* Not marked: a picture under a scrim, like the photo hero (AiMark.tsx). */}
      <img
        data-photo="tone"
        src={image.src}
        srcSet={image.srcSet}
        sizes={image.srcSet && "100vw"}
        alt={image.alt}
        loading="lazy"
        className="absolute inset-0 -z-20 size-full object-cover"
      />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-linear-to-t from-black/90 via-black/75 to-black/70 sm:bg-linear-to-r sm:rtl:bg-linear-to-l"
      />
    </>
  );
}

export function pictureFrame(image?: LandingImage) {
  return image
    ? {
        "data-band": undefined,
        "data-section-photo": "",
        style: { backgroundColor: "black" },
        className:
          "relative isolate mx-auto my-(--section-gap) max-w-(--landing-width) overflow-hidden rounded-lg px-5 py-10 text-white sm:py-12 [&_p]:text-current",
      }
    : {};
}

/** A section's frame: its box (open, or boxed by the theme), or a band across the width. */
export const frame = (band: Band, padding: string, cardLook?: string) => ({
  "data-band": band === "none" ? undefined : band,
  "data-cards": cardLook,
  className: cn(
    "mx-auto my-(--section-gap) max-w-(--landing-width) rounded-lg border-(length:--section-border) px-5",
    band === "none" && "bg-(--section-background)",
    padding,
  ),
});

/**
 * A section's heading block (its eyebrow, title and lead) at the start or centered, as the
 * theme's headings.align says (--heading-align); a narrower block under it (the lead, a FAQ)
 * moves to the middle with it (--heading-inline).
 */
export const ALIGN = "[text-align:var(--heading-align,start)]";

/**
 * A display title's line height, as the theme's headings.leading says (--heading-leading). A
 * capital with a mark (Å, É) reaches into the line above at a tight one, so a title that has one
 * keeps the regular 1.25; one with a small marked letter (å) takes --heading-leading-marks, which
 * is regular when the theme sets its headings in capitals, where å shows as Å.
 */
export function leading(title: string | undefined) {
  const letters = title?.normalize("NFD") ?? "";
  if (/\p{Lu}\p{Mn}/u.test(letters)) return "leading-tight";
  return /\p{Mn}/u.test(letters)
    ? "leading-[var(--heading-leading-marks,1.25)]"
    : "leading-[var(--heading-leading,1.25)]";
}

export const INLINE = "[margin-inline:var(--heading-inline,0)]";

/** The short line over a section's title, in the primary color. */
export function Eyebrow({ texts, children }: { texts?: string; children: string }) {
  return (
    <p
      data-part="eyebrow"
      className={cn("mb-2 text-sm font-semibold label-text text-primary-text", ALIGN)}
      {...mark(texts, "eyebrow")}
    >
      {children}
    </p>
  );
}

/**
 * Cards side by side on wide screens (features, records as cards), by columns. Written out in
 * full: Tailwind makes only the classes it finds in the source.
 */
export const CARD_COLUMNS = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-2 lg:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
  5: "sm:grid-cols-3 lg:grid-cols-5",
  6: "sm:grid-cols-3 lg:grid-cols-6",
};

export type MediaLook = {
  fit?: "cover" | "contain";
  aspect?: "landscape" | "portrait" | "square";
  focal?: "center" | "top" | "bottom" | "left" | "right";
};

export const MEDIA_ASPECT = {
  landscape: "aspect-[3/2]",
  portrait: "aspect-[3/4]",
  square: "aspect-square",
} as const;

export const MEDIA_FOCAL = {
  center: "object-center",
  top: "object-top",
  bottom: "object-bottom",
  left: "object-left",
  right: "object-right",
} as const;

export const PHONE_FOCAL = {
  center: "max-sm:object-center",
  top: "max-sm:object-top",
  bottom: "max-sm:object-bottom",
  left: "max-sm:object-left",
  right: "max-sm:object-right",
} as const;

export const mediaClasses = ({ fit, aspect, focal }: MediaLook) =>
  cn(
    fit && (fit === "contain" ? "object-contain" : "object-cover"),
    aspect && MEDIA_ASPECT[aspect],
    focal && MEDIA_FOCAL[focal],
  );

export const mediaSize = (aspect: MediaLook["aspect"]) => ({
  width: 600,
  height: aspect === "portrait" ? 800 : aspect === "square" ? 600 : 400,
});

/** The keys whose texts a person reads: those go through tx; addresses, records and markers do not. */
const TEXT_KEYS = new Set([
  "address",
  "hours",
  "thanks",
  "role",
  "eyebrow",
  "title",
  "subtitle",
  "text",
  "label",
  "button",
  "caption",
  "question",
  "answer",
  "alt",
  "quote",
  "period",
  "note",
]);

/**
 * A section's props in the language now (docs/design/languages.md §4): each text through tx, the
 * records it shows (cards), its children and its marker for the preview as they are.
 */
export function translated<P>(props: P): P {
  const walk = (value: unknown, key?: string): unknown => {
    if (typeof value === "string") return key && TEXT_KEYS.has(key) ? tx(value) : value;
    if (Array.isArray(value)) return value.map((v) => walk(v, key));
    if (!value || typeof value !== "object" || "$$typeof" in value) return value;
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        k === "cards" || k === "children" ? v : walk(v, k),
      ]),
    );
  };
  return walk(props) as P;
}

/**
 * A section's heading in a column of its own at the start, its content beside it from lg; one
 * column up to there. Beside its content the heading starts at the start, also where the theme
 * centres headings.
 */
export function HeadingAside({
  head,
  gap,
  children,
}: {
  head: React.ReactNode;
  /** The space between the two while they are one column. */
  gap: string;
  children: React.ReactNode;
}) {
  return (
    <div
      data-heading="aside"
      className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-x-12 lg:[--heading-align:start] lg:[--heading-inline:0] lg:[&_h2]:text-balance"
    >
      <div>{head}</div>
      <div className={cn(gap, "lg:mt-0")}>{children}</div>
    </div>
  );
}

function SectionView({
  texts,
  background,
  band = "none",
  cardLook,
  eyebrow,
  id,
  title,
  text,
  layout,
  heading,
  /* section-picture */
  picture,
  /* end-section-picture */
  children,
}: Banded & {
  id: string;
  /** The section's layout, named for stylesheets and checks to read (data-layout). */
  layout?: string;
  /** aside: from lg the title and its lead in a column of their own, the content beside them. */
  heading?: "above" | "aside";
  title?: string;
  text?: string;
  children: React.ReactNode;
  texts?: string;
  background?: LandingImage;
  /* section-picture */
  /** A picture with a place of its own: beside the section's content or behind it. */
  picture?: PlacedPicture;
  /* end-section-picture */
  /** A short line over the title, e.g. what the section is ("Popular dishes"). */
  eyebrow?: string;
}) {
  const head = (
    <>
      {eyebrow && <Eyebrow texts={texts}>{eyebrow}</Eyebrow>}
      {title && (
        <h2
          id={`${id}-title`}
          className={cn(
            "text-[calc(1.5rem*var(--heading-scale))] font-(--heading-weight) tracking-(--heading-tracking) [text-transform:var(--heading-case,none)] sm:text-[calc(2rem*var(--heading-scale))]",
            leading(title),
            ALIGN,
          )}
          {...mark(texts, "title")}
        >
          {title}
        </h2>
      )}
      {text && (
        <p
          className={cn("mt-3 max-w-2xl text-lg text-muted-foreground", ALIGN, INLINE)}
          {...mark(texts, "text")}
        >
          {text}
        </p>
      )}
    </>
  );
  return (
    <section
      id={id}
      {...sectionHooks(texts)}
      aria-labelledby={title ? `${id}-title` : undefined}
      data-layout={layout}
      {...frame(band, "py-10 sm:py-12", cardLook)}
      {...pictureFrame(background)}
      /* section-picture */
      {...pictureSection(picture, pictureFrame, frame(band, "py-10 sm:py-12").className)}
      /* end-section-picture */
    >
      {background && <SectionBackdrop image={background} />}
      {/* section-picture */}
      {picture?.at === "behind" && <SectionBackdrop image={picture} />}
      {/* end-section-picture */}
      {heading === "aside" && (title || eyebrow || text) ? (
        <HeadingAside head={head} gap={text ? "mt-8" : "mt-6"}>
          {children}
        </HeadingAside>
      ) : (
        <>
          {head}
          <div className={text ? "mt-8" : title ? "mt-6" : undefined}>{children}</div>
        </>
      )}
      {/* section-picture */}
      {picture && picture.at !== "behind" && <BesidePicture picture={picture} />}
      {/* end-section-picture */}
    </section>
  );
}

export function Section(props: Parameters<typeof SectionView>[0]) {
  return SectionView(translated(props));
}

/** The ways to reach the business, those it gives: each with its icon, and a link where it has one. */
export function ContactDetails({
  texts,
  address,
  phone,
  email,
  hours,
}: {
  /** Where they are kept, for the preview to change them in place. */
  texts?: string;
  address?: string;
  phone?: string;
  email?: string;
  hours?: string;
}) {
  return (
    <dl className="space-y-5">
      {address && (
        <div className="flex gap-3">
          <dt>
            <MapPin aria-hidden className="mt-0.5 size-5 text-primary-text" />
            <span className="sr-only">{w.address}</span>
          </dt>
          <dd>
            <p className="whitespace-pre-line" {...mark(texts, "address")}>
              {address}
            </p>
            {/* A plain link to Google Maps' search: nothing loads from
                Google before the click, so it needs no consent and no CSP entry. */}
            <a
              href={contactHref(
                `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`,
                address,
              )}
              className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 text-sm text-primary-text underline-offset-4 hover:underline"
              rel="noopener noreferrer"
              target="_blank"
            >
              {w.openInGoogleMaps}
            </a>
          </dd>
        </div>
      )}
      {phone && (
        <div className="flex gap-3">
          <dt>
            {/* Level with its link, 44 px high up to lg; so is the mail's. */}
            <Phone aria-hidden className="mt-3 size-5 text-primary-text lg:mt-0.5" />
            <span className="sr-only">{w.phone}</span>
          </dt>
          <dd>
            <a
              href={contactHref(`tel:${phone.replace(/[^+\d]/g, "")}`, phone)}
              className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0"
              {...mark(texts, "phone")}
            >
              {phone}
            </a>
          </dd>
        </div>
      )}
      {email && (
        <div className="flex gap-3">
          <dt>
            <Mail aria-hidden className="mt-3 size-5 text-primary-text lg:mt-0.5" />
            <span className="sr-only">{w.email}</span>
          </dt>
          <dd>
            <a
              href={contactHref(`mailto:${email}`, email)}
              className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0"
              {...mark(texts, "email")}
            >
              {email}
            </a>
          </dd>
        </div>
      )}
      {hours && (
        <div className="flex gap-3">
          <dt>
            <Clock aria-hidden className="mt-0.5 size-5 text-primary-text" />
            <span className="sr-only">{w.openingHours}</span>
          </dt>
          <dd className="whitespace-pre-line" {...mark(texts, "hours")}>
            {hours}
          </dd>
        </div>
      )}
    </dl>
  );
}

/** Added only when a finite section presentation is chosen; no control-density changes. */
export function SectionPresentation({
  rhythm,
  measure,
  children,
}: {
  rhythm?: "compact" | "standard" | "airy";
  measure?: "reading" | "wide";
  children: React.ReactNode;
}) {
  return (
    <div
      data-section-presentation=""
      data-rhythm={rhythm}
      data-measure={measure}
      className="contents"
    >
      {children}
    </div>
  );
}
