// Smithable app kit: records shown as cards on a landing page. To change it, copy this file into
// src/custom/components/ and edit the copy.
import type { LucideIcon } from "lucide-react";
import { Badge } from "#/components/ui/badge";
import { buttonVariants } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { AiMarked, type PictureKind } from "./AiMark";
import { AppLink } from "./AppLink";
import { dayText } from "./format";
/* section-picture */
import type { PlacedPicture } from "./LandingPicture";
/* end-section-picture */
import { type Banded, CARD_COLUMNS, Section, translated } from "./LandingSection";
import { PicturePlaceholder } from "./ModelTable";
import { dateText, wallClock, whenOf } from "./time-text";
import { w } from "./words";

/** A day (YYYY-MM-DD) as a heading: "Monday 12 October", in the language's own words. */
const longDate = (day: string) => dayText(day, { weekday: "long", month: "long" });

/** Pictures side by side (records as a grid), two on a phone. */
const PICTURE_COLUMNS = {
  2: "",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-3 lg:grid-cols-4",
  5: "sm:grid-cols-3 lg:grid-cols-5",
  6: "sm:grid-cols-4 lg:grid-cols-6",
};

/** A dated card's day, large: the number over its month. Read out whole, with its weekday. */
function DayMark({ day }: { day: string }) {
  const { day: number, month } = whenOf(day);
  return (
    <time
      dateTime={day.slice(0, 10)}
      data-part="day"
      className="w-12 shrink-0 text-center leading-none"
    >
      <span className="sr-only">{longDate(day)}</span>
      <span
        aria-hidden
        className="block text-4xl font-(--heading-weight) tabular-nums [font-family:var(--font-heading,inherit)]"
      >
        {number}
      </span>
      <span aria-hidden className="mt-1.5 block text-sm text-muted-foreground">
        {w.monthsShort[month - 1]}
      </span>
    </time>
  );
}

/** Its weekday and time, to its end; an end on another day with that day. */
function timesText(from: string, until?: string): string {
  const timed = from.length > 10;
  const time = (at: string) => (timed ? ` ${wallClock(at.slice(11, 16))}` : "");
  const start = `${w.weekdaysShort[whenOf(from).weekday]}${time(from)}`;
  if (!until) return start;
  return until.slice(0, 10) === from.slice(0, 10)
    ? `${start}${timed ? `–${time(until).trim()}` : ""}`
    : `${start} – ${dateText(whenOf(until), { weekday: "short", time: timed })}`;
}

/** Records shown as cards, e.g. the classes a studio offers. */
function RecordCardsView({
  texts,
  band = "none",
  cardLook,
  eyebrow,
  id,
  title,
  text,
  cards = [],
  layout = "cards",
  columns,
  icon,
  door,
  heading: headingAt,
  /* section-picture */
  picture: placed,
  /* end-section-picture */
  children,
}: Banded & {
  id: string;
  title?: string;
  text?: string;
  /** The records drawn another way (a table, a calendar), in the cards' place. */
  children?: React.ReactNode;
  cards?: {
    key: string | number;
    title: string;
    /** A second line under the title, e.g. what a person does here. */
    line?: string;
    text?: string;
    /** An amount of money, formatted: a price. */
    amount?: string;
    /** A week's day for it, as YYYY-MM-DD in the app's time zone. */
    day?: string;
    /** Dates: when it is and when it ends, "2026-12-27T14:30" on the clock shown, or a day alone. */
    when?: string;
    until?: string;
    badge?: string;
    /** The badge's color by meaning; without one it is neutral. */
    tone?: "success" | "warning" | "danger";
    /** Where the card opens, e.g. its article. */
    href?: string;
    picture?: {
      src: string;
      alt: string;
      width: number;
      height: number;
      generated?: boolean;
      kind?: PictureKind;
    };
  }[];
  /**
   * cards: a grid of cards; list: rows with a small picture; grid: the pictures, titled; ledger:
   * ruled rows with the amount as a figure column (look-breadth §3), for prices and accounts;
   * dates: cards led by their day, for what is to come.
   */
  layout?: "cards" | "list" | "grid" | "ledger" | "week" | "dates";
  /** Cards or pictures side by side on wide screens, 2 to 6: cards 3 and a grid 4 when not said; a list or a ledger has none. */
  columns?: 2 | 3 | 4 | 5 | 6;
  /** The model's icon, for a model with pictures: the placeholder where a record has none. */
  icon?: LucideIcon;
  /** aside: the title beside the records from a wide screen. */
  heading?: "above" | "aside";
  /* section-picture */
  /** The section's own picture, beside the records or behind them. */
  picture?: PlacedPicture;
  /* end-section-picture */
  texts?: string;
  /** A short line over the title, e.g. what the section is ("Popular dishes"). */
  eyebrow?: string;
  /**
   * A catalog's door: a search box and filter chips that open the model's list (`to`) with
   * the same address state, e.g. /?q=sofa or /?category=furniture.
   */
  door?: {
    to: string;
    search?: { label: string; placeholder: string };
    chips?: { name: string; label: string; options: { value: string; label: string }[] }[];
  };
}) {
  if (cards.length === 0 && (!door || layout === "dates") && !children) return null;
  type CardItem = (typeof cards)[number];
  // Beside its heading a section has two thirds of the width: three side by side at most there.
  const beside = (own: 3 | 4) => headingAt === "aside" && (columns ?? own) > 3 && "lg:grid-cols-3";
  // The whole card or row opens it; the link is the title.
  const heading = (card: CardItem) =>
    card.href ? (
      <AppLink
        href={card.href}
        className="focus-visible:outline-hidden after:absolute after:inset-0 focus-visible:underline"
      >
        {card.title}
      </AppLink>
    ) : (
      card.title
    );
  // A record without a picture gets the placeholder when its model has pictures (it is given
  // an icon then) and another card shown has one, so the cards stay even; a model without
  // pictures, or a section of records without any, keeps text cards.
  const pictured = cards.some((card) => card.picture);
  const picture = (
    card: CardItem,
    className: string,
    linkImage = false,
    // A picture that meets the card's own edges takes its corners from the card.
    photo: "full" | "tone" = "full",
  ) => {
    if (!card.picture)
      return icon && pictured && <PicturePlaceholder icon={icon} className={className} />;
    const image = (
      <AiMarked generated={card.picture.generated} kind={card.picture.kind} className="shrink-0">
        <img
          data-photo={photo}
          src={card.picture.src}
          alt={card.picture.alt}
          width={card.picture.width}
          height={card.picture.height}
          loading="lazy"
          data-link-card-image={linkImage ? "" : undefined}
          className={className}
        />
      </AiMarked>
    );
    return linkImage ? <div className="shrink-0 overflow-hidden">{image}</div> : image;
  };
  const lineOf = (card: CardItem) =>
    card.line && <p className="text-sm text-muted-foreground">{card.line}</p>;
  const details = (card: CardItem) => (
    <>
      {card.amount && <p className="text-lg font-semibold tabular-nums">{card.amount}</p>}
      {card.text && <p className="flex-1 text-muted-foreground">{card.text}</p>}
      {card.badge && (
        <p className="mt-2">
          <Badge variant={card.tone}>{card.badge}</Badge>
        </p>
      )}
    </>
  );
  // With no title over them, the cards are the next level under the page's.
  const Under = title ? "h3" : "h2";
  return (
    <Section
      id={id}
      texts={texts}
      band={band}
      cardLook={cardLook}
      eyebrow={eyebrow}
      title={title}
      text={text}
      layout={children ? undefined : (layout ?? "cards")}
      heading={headingAt}
      /* section-picture */
      picture={placed}
      /* end-section-picture */
    >
      {door && (
        // On a phone the door stays short, so the first record's picture shows on the first
        // screen: the choices are one row to swipe, not lines of their own.
        <div data-part="door" className="mb-6 space-y-3 sm:mb-8 sm:space-y-4">
          {door.search && (
            <search>
              <form action={door.to} method="get" className="flex max-w-xl gap-2">
                <input
                  type="search"
                  name="q"
                  aria-label={door.search.label}
                  placeholder={door.search.placeholder}
                  className="h-control min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-base focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                />
                <button type="submit" className={buttonVariants()}>
                  {w.searchAction}
                </button>
              </form>
            </search>
          )}
          {door.chips?.map((chip) => (
            <nav
              key={chip.name}
              aria-label={chip.label}
              className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0"
            >
              {chip.options.map((option) => (
                <AppLink
                  key={option.value}
                  href={`${door.to}?${new URLSearchParams({ [chip.name]: option.value })}`}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-input px-4 text-sm font-medium focus-visible:outline-hidden hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {option.label}
                </AppLink>
              ))}
            </nav>
          ))}
        </div>
      )}
      {children ? (
        children
      ) : layout === "week" ? (
        // Each day with records under its heading, days side by side on a wide screen (up to seven).
        <div
          data-layout="week"
          className="grid gap-6 md:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]"
        >
          {[...new Set(cards.map((card) => card.day).filter((d): d is string => Boolean(d)))]
            .sort()
            .slice(0, 7)
            .map((day) => (
              <section key={day} data-part="day" aria-label={longDate(day)}>
                <Under className="border-b-2 border-foreground pb-2 text-sm font-semibold label-text">
                  {longDate(day)}
                </Under>
                <ul className="divide-y divide-divider">
                  {cards
                    .filter((card) => card.day === day)
                    .map((card) => (
                      <li
                        key={card.key}
                        className={cn("relative py-3", card.href && "hover:bg-hover")}
                      >
                        <p className="font-semibold">{heading(card)}</p>
                        {lineOf(card)}
                        {card.text && (
                          <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                            {card.text}
                          </p>
                        )}
                      </li>
                    ))}
                </ul>
              </section>
            ))}
        </div>
      ) : layout === "dates" ? (
        <ul className={cn("grid gap-4", CARD_COLUMNS[columns ?? 3], beside(3))}>
          {cards.map((card) => (
            <li key={card.key}>
              <Card
                className={cn("relative flex h-full gap-5 p-card", card.href && "hover:bg-hover")}
              >
                {card.when && <DayMark day={card.when} />}
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  {card.when && (
                    <p data-part="times" className="text-sm text-muted-foreground tabular-nums">
                      {timesText(card.when, card.until)}
                    </p>
                  )}
                  <Under className="text-lg">{heading(card)}</Under>
                  {lineOf(card)}
                  {details(card)}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      ) : layout === "ledger" ? (
        <ul data-layout="ledger" className="border-t-2 border-foreground">
          {cards.map((card) => (
            <li
              key={card.key}
              className={cn(
                "relative grid grid-cols-[1fr_auto] items-baseline gap-x-6 border-b border-divider py-4 last:border-border",
                card.href && "hover:bg-hover",
              )}
            >
              <div className="min-w-0">
                <Under className="text-lg">{heading(card)}</Under>
                {lineOf(card)}
                {card.text && (
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{card.text}</p>
                )}
                {card.badge && (
                  <p className="mt-2">
                    <Badge variant={card.tone}>{card.badge}</Badge>
                  </p>
                )}
              </div>
              {card.amount && (
                <p
                  data-part="figure"
                  className="text-right text-xl font-(--heading-weight) tabular-nums"
                >
                  {card.amount}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : layout === "list" ? (
        <ul className="divide-y divide-divider border-y">
          {cards.map((card) => (
            <li
              key={card.key}
              className={cn("relative flex items-start gap-4 py-4", card.href && "hover:bg-hover")}
            >
              {picture(
                card,
                "aspect-[3/2] w-28 shrink-0 rounded-[var(--picture-radius,var(--radius-md))] border-(length:--picture-frame) object-cover sm:w-40",
              )}
              <div className="flex flex-1 flex-col gap-1">
                <Under className="text-lg">{heading(card)}</Under>
                {lineOf(card)}
                {details(card)}
              </div>
            </li>
          ))}
        </ul>
      ) : layout === "grid" ? (
        <ul className={cn("grid grid-cols-2 gap-3", PICTURE_COLUMNS[columns ?? 4], beside(4))}>
          {cards.map((card) => (
            <li key={card.key} className="relative">
              <figure className="space-y-2">
                {picture(
                  card,
                  "aspect-square w-full rounded-[var(--picture-radius,var(--radius-lg))] border-(length:--picture-frame) object-cover",
                )}
                <figcaption>
                  <p className="font-semibold">{heading(card)}</p>
                  {lineOf(card)}
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      ) : (
        <ul className={cn("grid gap-4", CARD_COLUMNS[columns ?? 3], beside(3))}>
          {cards.map((card) => (
            <li key={card.key}>
              <Card
                data-link-card={card.href && card.picture ? "" : undefined}
                className={cn(
                  "relative flex h-full flex-col gap-2 overflow-hidden",
                  card.href && "hover:bg-hover",
                )}
              >
                {picture(card, "aspect-[3/2] w-full object-cover", Boolean(card.href), "tone")}
                <div className="flex flex-1 flex-col gap-2 p-card">
                  <Under className="text-lg">{heading(card)}</Under>
                  {lineOf(card)}
                  {details(card)}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function RecordCards(props: Parameters<typeof RecordCardsView>[0]) {
  return RecordCardsView(translated(props));
}
