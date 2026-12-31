// Smithable app kit: a landing page's hero. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { Link } from "@tanstack/react-router";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { useId } from "react";
import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { AiMarked, HeroMark } from "./AiMark";
import { numberText } from "./format";
import { PlaceFirst, useHeroPlace } from "./HeroPlace";
import {
  type LandingImage,
  type LandingLink,
  leading,
  MEDIA_ASPECT,
  MEDIA_FOCAL,
  type MediaLook,
  mark,
  mediaClasses,
  PHONE_FOCAL,
  sectionHooks,
  translated,
} from "./LandingSection";
import { ModelTable } from "./ModelTable";
import type { AppUi, RecordUi, Row } from "./model";
import { WordShade } from "./WordShade";
import { w } from "./words";

/** A hero's shortcut: a page, shown as a round icon with its title under it. */
export interface LandingShortcut extends LandingLink {
  icon: LucideIcon;
  /** A tiles hero's picture for it (the content file's, else its landing page's hero picture). */
  image?: LandingImage;
}

/**
 * A cover or photo hero's brand or paper wash (dark has a shade under the words alone, WordShade)
 * follows its text: over the text it is strong enough to read on any picture, white or black, and past it the picture clears. Up to the lg width, where the text may
 * take the whole width, it stands on the text's own box and clears above it, from --text-top, the
 * text's distance from the wash's top; from there on it runs from the start side to the end of the
 * text's measure (--text-end) and then clears along a smooth curve (styles.css, [data-wash]: its
 * color, --wash-from under the text and --wash-to at the far end), so that no crease shows on a
 * pale picture. Its strength under the text is what the text's color needs over a white or a black
 * picture (4.5:1): the brand's is the primary moved away from the
 * text's color, as strong as the theme's text needs (--wash-strength in its css, core's
 * brandWashStrength); paper is the page's background, as strong as the page's text needs
 * (--paper-strength, core's paperWashStrength).
 */
const HERO_WASH =
  "absolute inset-x-0 bottom-0 -z-10 lg:top-0 [--wash-x0:calc(100%_-_var(--text-top))] lg:[--wash-x0:var(--text-end)] [--text-end:max(45rem,calc(50%_-_var(--landing-width)/2_+_45rem))] [--wash-dir:to_top] lg:[--wash-dir:to_right] lg:rtl:[--wash-dir:to_left]";

/**
 * Up to lg the brand's wash and paper hide the picture behind the text, so it has room above:
 * the wash's side of that room (--text-top) and the text's, the same distance. The picture and
 * its film are drawn in that room and a little more (under the wash's fade), not across the whole
 * hero, so that the room shows them scaled to cover it, and not only the top of a taller crop. In
 * a hero as high as the window (height full) the text stands lower than the top, the room above
 * it is larger and they stay across the whole hero.
 */
const WASH_ROOM = {
  wash: "top-0 [--text-top:13rem] sm:[--text-top:17rem]",
  text: "max-lg:pt-52 sm:max-lg:pt-68",
  // On the section, so that the picture and its film over it keep the same box.
  media:
    "data-[height=auto]:max-lg:[&>:is(img,video)]:bottom-auto data-[height=auto]:max-lg:[&>:is(img,video)]:h-64 data-[height=auto]:sm:max-lg:[&>:is(img,video)]:h-84",
};

/** Below lg picture and film under brand or paper fade at the foot, clear of the film controls. */
const ROOM_FOOT =
  "max-lg:[&>:is(img,video)]:[mask-image:linear-gradient(to_top,transparent,black_6rem)]";

/** The arrow down over a picture: on a small dark disc of its own, like a film's pause button. */
const CUE = "[&_a]:bg-black/60 [&_a]:text-white [&_a:hover]:bg-black/70 [&_a:hover]:text-white";

/** The words' colors over the picture; above it (styles.css, over-picture) they are the page's. */
const WASH_TEXT = {
  dark: "over-picture:text-white over-picture:[&_p]:text-current",
  // The page's own text, buttons and links; the quiet lines take its full color.
  paper: "text-foreground over-picture:[&_p]:text-current",
  brand:
    "over-picture:text-primary-foreground over-picture:[&_a]:bg-background over-picture:[&_a]:text-foreground over-picture:[&_a:hover]:bg-background/90 over-picture:[&_p]:text-current over-picture:dark:text-foreground over-picture:dark:[&_a]:bg-primary over-picture:dark:[&_a]:text-primary-foreground over-picture:dark:[&_a:hover]:bg-primary-hover",
};

function HeroView({
  id,
  texts,
  eyebrow,
  title,
  logoMark,
  subtitle,
  link,
  secondLink,
  image,
  more,
  shortcuts = [],
  layout: given = "split",
  imageSide = "right",
  overlay,
  field,
  cardLook,
  height,
  facts = [],
  stage,
  film,
  fit,
  aspect,
  focal,
  phoneFocal,
}: MediaLook & {
  title: string;
  logoMark?: string;
  subtitle?: string;
  link?: LandingLink;
  /** A second button beside the first, an outline one. */
  secondLink?: LandingLink;
  image?: LandingImage;
  /** Sections follow: a quiet arrow under the content says the page goes on. */
  more?: boolean;
  /** Up to four pages, as round icons over the hero's lower edge. */
  shortcuts?: LandingShortcut[];
  /**
   * split: text beside the picture; centered: text over it; plain: no picture; cover: the
   * picture across the width with the theme's primary washing over it under the text; photo:
   * the picture across the width, white text at the start; tiles: the picture large with white
   * text at its foot, the shortcuts as picture tiles. White text has a soft shade under its words
   * where the picture is too light for them (WordShade).
   */
  layout?: "split" | "centered" | "plain" | "cover" | "photo" | "inset" | "stage" | "tiles";
  /**
   * A cover or photo hero's wash: brand (the primary, the cover's own), dark (white text on the
   * picture itself, the photo's own) or paper (the page's background); each layout keeps its size and takes the wash
   * it is given (look-gap §4).
   */
  overlay?: "brand" | "dark" | "paper";
  /** A plain hero's field behind the text, a field look by name (src/looks.css), or none. */
  field?: string;
  /** A stage hero's preview card's look, a cards look by name (src/looks.css), or none. */
  cardLook?: string;
  /** auto: the content's height; full: the window's under the header; unsaid, the layout's own. */
  height?: "auto" | "full";
  /** On a phone, the point kept in view of a picture across the hero; unsaid, focal's. */
  phoneFocal?: MediaLook["focal"];
  /** A row of figures under the text: each model's count of the records the viewer may read. */
  facts?: { label: string; value: number }[];
  /**
   * A stage hero's list (look-breadth §3): the app's own list page drawn by the kit's table with
   * its first records, a picture of the list beside the headline, not a list to use.
   */
  stage?: {
    // Any model's list: the stage draws whichever list page the ux file names.
    // biome-ignore lint/suspicious/noExplicitAny: a record of any model, drawn as a picture
    ui: RecordUi<any>;
    app: AppUi;
    rows: Row[];
    label: string;
    columns?: string[];
    /** The list's own look on a wide screen: cards where its page shows cards. */
    view?: "table" | "cards";
  };
  /** The picture's side in a split hero on wide screens. */
  imageSide?: "left" | "right";
  /**
   * The picture's film (section-film.md), drawn over it: framed where the picture is shown whole
   * (split, inset), across the section otherwise. Only an app with a film fills it.
   */
  film?: (framed: boolean) => React.ReactNode;
  /** Where a button that leads to the hero points. */
  id?: string;
  texts?: string;
  /** A short line over the title, e.g. who the app is for ("For small studios"). */
  eyebrow?: string;
}) {
  const layout = given;
  const onField = !!field && field !== "none";
  // A field that fills the hero with the primary and sets the text on it (hero-shapes.css); the
  // registry's names for them (look-plugins.ts) all start so. Only a plain hero has a field.
  const washed = onField && !!field?.startsWith("shapes-");
  // Over a picture across the width: the brand's wash (the cover's own) or white text on the
  // picture itself (the photo's own); each layout keeps its size and takes the wash it is given (look-gap §4).
  const wash = overlay ?? (layout === "cover" ? "brand" : "dark");
  // Up to lg the brand's and paper clear above the text only, and need room there.
  const roomy = wash !== "dark";
  // A photo or cover hero whose height the look leaves to the kit (HeroPlace.tsx).
  const placed = !!image && !height && (layout === "photo" || layout === "cover");
  const place = useHeroPlace(placed, layout, shortcuts.length > 0, !!more);
  const room = roomy && !placed;
  const crop = [focal && MEDIA_FOCAL[focal], phoneFocal && PHONE_FOCAL[phoneFocal]];
  const after = useId();
  // A link to where the next section starts, so it works by keyboard and without JavaScript.
  const cue = more && (
    <a
      href={`#${after}`}
      aria-label={w.moreBelow}
      className={cn(
        "mx-auto flex size-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground lg:col-span-2",
        washed && "mx-0",
      )}
    >
      <ChevronDown aria-hidden className="size-6" />
    </a>
  );
  const end = more && <span id={after} tabIndex={-1} />;
  const shortcutList = shortcuts.length > 0 && (
    <nav aria-label={w.shortcuts} className="relative z-10 mx-auto -mt-12 max-w-4xl px-5">
      <ul className="grid grid-cols-2 gap-4 sm:flex sm:justify-center sm:gap-8">
        {shortcuts.map((s) => (
          <li key={String(s.to)} data-part="shortcut">
            <Link
              to={s.to}
              className="group flex flex-col items-center gap-2 rounded-lg text-center text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-20 items-center justify-center rounded-full border bg-card text-primary-text shadow-md transition group-hover:-translate-y-0.5 group-hover:shadow-lg">
                <s.icon aria-hidden className="size-8" />
              </span>
              <span className="max-w-32">{s.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
  // Without a picture every look is plain.
  const shown = image ? layout : "plain";
  // A picture shown whole carries its film in a frame of its own corners; its mark gives way to
  // the film's while the film plays (section-film.md §3).
  const framedFilm = (picture: React.ReactNode, corners: string, side?: string) =>
    film ? (
      <span className={cn("relative block overflow-hidden", corners, side)}>
        {picture}
        {film(true)}
      </span>
    ) : (
      picture
    );
  // The mark is the wrapper's last child (AiMark.tsx).
  const markGives = film && "not-print:[&:has(video[data-playing])>:last-child]:hidden";
  const across = film?.(false);
  // Where the picture is shown clear, for its mark: with white text on it, at every width; the
  // others are whole, so above the text up to lg and beside it from there.
  const clear = room && layout !== "tiles" && layout !== "centered" ? "top" : "always";
  // Over the wash; it gives way to the film's own while the film plays.
  const heroMark = image && (
    <HeroMark
      generated={image.generated}
      kind={image.kind}
      besidePause={!!film}
      className={film ? "not-print:[[data-hero]:has(video[data-playing])_&]:hidden!" : undefined}
    />
  );
  // On a field or the brand's wash the small text needs all of its colour to read.
  const onBrand = ((shown === "cover" || shown === "photo") && wash === "brand") || washed;
  // White words on the picture itself, with a shade under them where it is too light.
  const onPicture =
    shown === "centered" ||
    shown === "tiles" ||
    ((shown === "photo" || shown === "cover") && wash === "dark");
  const quiet = !onField && !onBrand && !onPicture && !(shown === "cover" || shown === "photo");
  // The second button: an outline one, in the hero's own text color on a picture or a wash.
  const second = secondLink && (
    <Link
      to={secondLink.to}
      hash={secondLink.hash}
      data-part="second-button"
      className={cn(
        buttonVariants({ variant: "outline" }),
        "h-12 px-6 text-base",
        onPicture &&
          "over-picture:border-white/70 over-picture:bg-transparent over-picture:text-white over-picture:hover:bg-black/30 over-picture:hover:text-white",
        // Over the cover's rule for its links (the first button's fill), so marked as important.
        onBrand &&
          "over-picture:border-primary-foreground/70 over-picture:bg-transparent! over-picture:text-primary-foreground! over-picture:hover:border-primary-foreground! over-picture:dark:border-foreground/70 over-picture:dark:text-foreground! over-picture:dark:hover:border-foreground!",
      )}
    >
      <span {...mark(texts, "secondButton")}>{secondLink.label}</span>
    </Link>
  );
  const text = (
    <div
      data-part="hero-text"
      className={onPicture ? "relative w-fit [--leave-fade:1]" : undefined}
    >
      {onPicture && <WordShade film={!!film} />}
      {/* In the hero's own text color, so it reads on a picture and on the cover's wash too. */}
      {eyebrow && (
        <p
          data-part="eyebrow"
          className={cn("mb-4 text-sm font-semibold label-text", quiet && "opacity-90")}
          {...mark(texts, "eyebrow")}
        >
          {eyebrow}
        </p>
      )}
      <h1
        className={cn(
          "max-w-3xl font-(--heading-weight) tracking-(--heading-tracking) [text-transform:var(--heading-case,none)]",
          (!image || washed) && !logoMark
            ? "wrap-anywhere text-[calc(2.75rem*var(--heading-scale))] sm:text-[calc(4.5rem*var(--heading-scale))] lg:text-[calc(5.5rem*var(--heading-scale))]"
            : "text-[calc(2.25rem*var(--heading-scale))] sm:text-[calc(3rem*var(--heading-scale))] lg:text-[calc(3.75rem*var(--heading-scale))]",
          // After the sizes: cn drops a line height that a font size follows.
          leading(title),
        )}
        {...(logoMark ? {} : mark(texts, "title"))}
      >
        {logoMark ? (
          <>
            {/* Not marked: the app logo, like the mark in the header. */}
            <img
              src={logoMark}
              alt=""
              data-photo="plain"
              className={cn(
                "max-w-full",
                // Its room is there before it loads, so that the words are placed once.
                placed
                  ? "h-40 object-scale-down object-left rtl:object-right"
                  : "h-auto max-h-40 object-contain",
              )}
            />
            <span className="sr-only">{title}</span>
          </>
        ) : (
          title
        )}
      </h1>
      {subtitle && (
        <p className="mt-6 max-w-2xl text-lg text-muted-foreground" {...mark(texts, "subtitle")}>
          {subtitle}
        </p>
      )}
      {(link || second) && (
        <div className={cn("mt-10 flex flex-wrap gap-3", shown === "centered" && "justify-center")}>
          {link && (
            <Link
              to={link.to}
              hash={link.hash}
              data-filled=""
              className={cn(buttonVariants(), "h-12 px-6 text-base")}
            >
              <span {...mark(texts, "button")}>{link.label}</span>
            </Link>
          )}
          {second}
        </div>
      )}
      {facts.length > 0 && (
        <dl data-part="facts" className="mt-10 flex flex-wrap gap-x-10 gap-y-4">
          {facts.map((fact) => (
            <div key={fact.label} className="flex flex-col-reverse">
              <dt className={cn("text-sm label-text", quiet && "opacity-80")}>{fact.label}</dt>
              <dd className="text-3xl font-(--heading-weight) tabular-nums">
                {fact.value >= 0 && fact.value < 10
                  ? `0${numberText(fact.value)}`
                  : numberText(fact.value)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
  // Without a picture every look is plain, so a missing picture never breaks the page.
  if (!image || layout === "plain")
    return (
      <section
        {...sectionHooks(texts)}
        data-hero=""
        id={id}
        data-height={height}
        data-layout="plain"
        data-field-tone={onField ? (washed ? "wash" : "light") : undefined}
        className={cn(
          "mx-auto max-w-(--landing-width) px-5 py-20 sm:py-28",
          more && "pb-6 sm:pb-6",
          // The shapes' strip below lg, under everything the hero holds (hero-shapes.css).
          washed && "max-lg:pb-(--room)!",
          washed && WASH_TEXT.brand,
        )}
      >
        {onField && (
          <div aria-hidden data-field-layer={field}>
            {washed && (
              <span>
                <i />
                <i />
                <i />
              </span>
            )}
          </div>
        )}
        {text}
        {shortcutList && <div className="mt-16 [&_nav]:mt-0 [&_nav]:px-0">{shortcutList}</div>}
        {cue && <div className="mt-8 sm:mt-12">{cue}</div>}
        {end}
      </section>
    );
  // Across the width: the primary covers the picture where the text is (HERO_WASH), so the text
  // keeps the theme's own contrast, checked like the rest. Dark mode's primary is a light
  // one, so there the wash is the dark background tinted with it and the text is the page's own.
  if (layout === "cover")
    return (
      <>
        <section
          {...sectionHooks(texts)}
          data-hero=""
          id={id}
          data-height={height}
          data-layout="cover"
          ref={place}
          data-placed={placed ? "" : undefined}
          data-above={placed ? "" : undefined}
          suppressHydrationWarning={placed}
          data-clear={clear}
          data-shortcuts={shortcutList ? "" : undefined}
          className={cn(
            "relative isolate overflow-hidden",
            room && WASH_ROOM.media,
            room && ROOM_FOOT,
          )}
        >
          {/* Marked below: over its wash (HeroMark). */}
          <img
            data-photo="tone"
            src={image.src}
            alt={image.alt}
            srcSet={image.srcSet}
            sizes={image.srcSet && "100vw"}
            width={1600}
            height={900}
            fetchPriority="high"
            className={cn(
              "absolute inset-0 -z-10 size-full object-cover",
              placed && "-z-20",
              ...crop,
            )}
          />
          {!placed && across}
          {heroMark}
          <div data-part="hero-words" className={placed ? undefined : "max-lg:relative"}>
            {/* Below lg it runs on past the text, to the foot of a hero taller than it. */}
            {roomy && (
              <div
                aria-hidden
                data-wash={wash}
                className={cn("max-lg:-bottom-[100svh]", WASH_ROOM.wash, HERO_WASH)}
              />
            )}
            <div
              className={cn(
                "mx-auto max-w-(--landing-width) px-5 [&>*]:max-w-2xl",
                !placed && "py-24 sm:py-32",
                room && WASH_ROOM.text,
                WASH_TEXT[wash],
                !placed && shortcutList && "pb-28 sm:pb-36",
              )}
            >
              {text}
            </div>
          </div>
          {/* Its button comes after the words' own, as it stands under them (HeroPlace.tsx). */}
          {placed && across}
          {placed && <PlaceFirst />}
        </section>
        {shortcutList}
        {cue && <div className="mt-8">{cue}</div>}
        {end}
      </>
    );
  // Shortcuts sit over the hero's lower edge; the arrow down, if any, then comes after them.
  const framed = (hero: React.ReactNode) =>
    shortcutList ? (
      <>
        {hero}
        {shortcutList}
        {cue && <div className="mt-8">{cue}</div>}
        {end}
      </>
    ) : (
      hero
    );
  // The large picture with the text at its foot, and the shortcuts as picture tiles: two
  // stacked beside it, a third across under both; a tile without a picture is its page's title on
  // the primary, so the hero works before there are pictures.
  if (layout === "tiles") {
    const tiles = shortcuts.slice(0, 3);
    // Its shortcuts are its tiles: not again as round icons under it, as framed() would add.
    return (
      <section
        {...sectionHooks(texts)}
        data-hero=""
        id={id}
        data-height={height}
        data-layout="tiles"
        data-clear={clear}
        className="mx-auto max-w-(--landing-width) px-5 py-6 sm:py-10"
      >
        <div className="grid gap-4 lg:grid-cols-3 lg:grid-rows-2">
          <div className="relative isolate flex min-h-[28rem] items-end overflow-hidden rounded-[var(--radius-xl)] lg:col-span-2 lg:row-span-2 lg:min-h-[36rem]">
            {/* Marked below: over its film (HeroMark). */}
            <img
              data-photo="tone"
              src={image.src}
              alt={image.alt}
              srcSet={image.srcSet}
              sizes={image.srcSet && "(min-width: 1024px) 66vw, 100vw"}
              width={1200}
              height={900}
              fetchPriority="high"
              className={cn("absolute inset-0 -z-10 size-full object-cover", ...crop)}
            />
            {across}
            {heroMark}
            <div className="relative w-full">
              <div className="p-6 pb-10 text-white sm:p-10 [&_h1]:max-w-2xl [&_p]:text-current">
                {text}
              </div>
            </div>
          </div>
          <nav aria-label={w.shortcuts} className="contents">
            <ul className="contents">
              {tiles.map((s, i) => (
                <li
                  key={String(s.to)}
                  data-part="tile"
                  className={cn("min-h-40", tiles.length === 3 && i === 2 && "lg:col-span-3")}
                >
                  <Link
                    to={s.to}
                    data-link-card={s.image ? "" : undefined}
                    className="relative isolate flex h-full min-h-40 items-end overflow-hidden rounded-[var(--radius-xl)] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {s.image ? (
                      // A tile is a card: an AI's picture carries the small mark, over its scrim.
                      // The layer is the picture's own, marked or not: the label stands over it.
                      <span className="absolute inset-0 -z-10">
                        <AiMarked
                          generated={s.image.generated}
                          kind={s.image.kind}
                          className="size-full"
                        >
                          <img
                            data-photo="tone"
                            src={s.image.src}
                            alt=""
                            srcSet={s.image.srcSet}
                            sizes={s.image.srcSet && "(min-width: 1024px) 33vw, 100vw"}
                            width={800}
                            height={600}
                            loading="lazy"
                            data-link-card-image=""
                            className="size-full object-cover"
                          />
                          <span
                            aria-hidden
                            className="absolute inset-0 bg-linear-to-t from-black/85 via-black/35 to-transparent"
                          />
                        </AiMarked>
                      </span>
                    ) : (
                      <span aria-hidden className="absolute inset-0 -z-10 bg-primary" />
                    )}
                    <span
                      className={cn(
                        "p-5 text-lg font-semibold",
                        s.image ? "text-white" : "text-primary-foreground",
                      )}
                    >
                      {s.label}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        {cue && <div className="mt-8">{cue}</div>}
        {end}
      </section>
    );
  }
  // Across the width at a large size: the text is white, in light and dark mode alike, and it and
  // the buttons stand at the start (at the foot on a phone).
  if (layout === "photo")
    return framed(
      <section
        {...sectionHooks(texts)}
        data-hero=""
        id={id}
        data-height={height}
        data-layout="photo"
        ref={place}
        data-placed={placed ? "" : undefined}
        data-above={placed ? "" : undefined}
        suppressHydrationWarning={placed}
        data-clear={clear}
        data-shortcuts={shortcutList ? "" : undefined}
        className={cn(
          "relative isolate overflow-hidden",
          !placed &&
            "flex min-h-[26rem] items-end sm:min-h-[38rem] lg:min-h-[80vh] lg:items-center",
          room && WASH_ROOM.media,
          room && ROOM_FOOT,
        )}
      >
        {/* Marked below: over its wash (HeroMark). */}
        <img
          data-photo="tone"
          src={image.src}
          alt={image.alt}
          srcSet={image.srcSet}
          sizes={image.srcSet && "100vw"}
          width={1600}
          height={900}
          fetchPriority="high"
          className={cn(
            "absolute inset-0 -z-10 size-full object-cover",
            placed && "-z-20",
            ...crop,
          )}
        />
        {!placed && across}
        {heroMark}
        <div data-part="hero-words" className={cn("w-full", !placed && "max-lg:relative")}>
          {roomy && <div aria-hidden data-wash={wash} className={cn(WASH_ROOM.wash, HERO_WASH)} />}
          <div
            className={cn(
              "mx-auto w-full max-w-(--landing-width) px-5 [&>*]:max-w-2xl",
              !placed && "py-10 sm:py-24",
              room && WASH_ROOM.text,
              WASH_TEXT[wash],
              !placed && shortcutList && "pb-28 sm:pb-36",
            )}
          >
            {text}
            {!placed && !shortcutList && cue && (
              <div
                className={cn(
                  "mt-8 sm:mt-12",
                  wash === "paper" ? "[&_a]:text-foreground" : CUE,
                  // Over the brand's rule for its links; in dark mode the arrow wears that one.
                  wash === "brand" &&
                    "not-dark:[&_a]:bg-black/60! not-dark:[&_a]:text-white! not-dark:[&_a:hover]:bg-black/70!",
                )}
              >
                {cue}
              </div>
            )}
            {!placed && !shortcutList && end}
          </div>
        </div>
        {placed && !shortcutList && more && (
          <div data-part="cue" className={cn("absolute inset-x-0 bottom-3", CUE)}>
            {cue}
            {end}
          </div>
        )}
        {/* Its button comes after the words' own, as it stands under them (HeroPlace.tsx). */}
        {placed && across}
        {placed && <PlaceFirst />}
      </section>,
    );
  // Over the picture, in its middle.
  if (layout === "centered")
    return framed(
      <section
        {...sectionHooks(texts)}
        data-hero=""
        id={id}
        data-height={height}
        data-layout="centered"
        data-clear={clear}
        data-shortcuts={shortcutList ? "" : undefined}
        className="relative isolate overflow-hidden"
      >
        {/* Marked below: over its film (HeroMark). */}
        <img
          data-photo="tone"
          src={image.src}
          alt={image.alt}
          srcSet={image.srcSet}
          sizes={image.srcSet && "100vw"}
          width={1200}
          height={800}
          fetchPriority="high"
          className={cn("absolute inset-0 -z-10 size-full object-cover", ...crop)}
        />
        {across}
        {heroMark}
        <div
          className={cn(
            "mx-auto flex max-w-4xl flex-col items-center px-5 py-16 text-center text-white sm:py-36 [&_h1]:mx-auto [&_p]:mx-auto [&_p]:text-current",
            shortcutList && "pb-28 sm:pb-40",
          )}
        >
          {text}
          {!shortcutList && cue && <div className={cn("mt-8 sm:mt-12", CUE)}>{cue}</div>}
          {!shortcutList && end}
        </div>
      </section>,
    );
  // The app's own list beside the headline (look-breadth §3), on the card's surface (glass where
  // the theme's cards are), as a picture: nothing in it opens or is chosen.
  if (layout === "stage" && stage)
    return framed(
      <section
        {...sectionHooks(texts)}
        data-hero=""
        id={id}
        data-height={height}
        data-layout="stage"
        data-cards={cardLook}
        className={cn(
          "mx-auto grid max-w-(--landing-width) items-center gap-10 px-5 py-12 sm:py-20 lg:grid-cols-12",
          shortcutList && "pb-20 sm:pb-28",
        )}
      >
        <div className="lg:col-span-5">{text}</div>
        <div
          data-part="stage"
          role="img"
          aria-label={w.previewOf(stage.label)}
          className="pointer-events-none overflow-hidden rounded-[var(--radius-xl)] border-(length:--card-border) border-(--card-border-color) bg-(--card-surface) p-4 shadow-card [backdrop-filter:var(--card-blur)] lg:col-span-7"
        >
          <p aria-hidden className="mb-3 text-sm font-semibold">
            {stage.label}
          </p>
          <div aria-hidden inert>
            <ModelTable
              ui={stage.ui}
              app={stage.app}
              rows={stage.rows}
              {...(stage.columns ? { columns: stage.columns } : {})}
              {...(stage.view ? { view: stage.view } : {})}
            />
          </div>
        </div>
        {!shortcutList && more && (
          <div className="lg:col-span-12">
            {cue}
            {end}
          </div>
        )}
      </section>,
    );
  // The picture as a tall card on the page beside the text (look-gap §4): in the card's surface,
  // with its edge and shadow; on a phone the card comes first, wider than tall.
  if (layout === "inset")
    return framed(
      <section
        {...sectionHooks(texts)}
        data-hero=""
        id={id}
        data-height={height}
        data-layout="inset"
        className={cn(
          "mx-auto grid max-w-(--landing-width) items-center gap-10 px-5 py-12 sm:py-20 lg:grid-cols-12",
          shortcutList && "pb-20 sm:pb-28",
        )}
      >
        <div
          className={cn(
            "rounded-[var(--radius-xl)] border-(length:--card-border) border-(--card-border-color) bg-(--card-surface) p-3 shadow-card lg:col-span-5",
            imageSide === "right" ? "lg:order-2" : "",
          )}
        >
          <AiMarked generated={image.generated} kind={image.kind} full className={markGives}>
            {framedFilm(
              <img
                data-photo="full"
                src={image.src}
                alt={image.alt}
                srcSet={image.srcSet}
                sizes={image.srcSet && "(min-width: 1024px) 42vw, 100vw"}
                width={960}
                height={1200}
                fetchPriority="high"
                className={cn(
                  "w-full rounded-[var(--picture-radius,var(--radius-lg))] object-cover",
                  aspect ? MEDIA_ASPECT[aspect] : "aspect-[4/3] lg:aspect-[4/5]",
                  mediaClasses({ fit, focal }),
                )}
              />,
              "rounded-[var(--picture-radius,var(--radius-lg))]",
            )}
          </AiMarked>
        </div>
        <div className="lg:col-span-7">{text}</div>
        {!shortcutList && more && (
          <div className="lg:order-3 lg:col-span-12">
            {cue}
            {end}
          </div>
        )}
      </section>,
    );
  // A licensed cut-out is the hero's foreground, never its backdrop (picture-providers.md §4): the whole
  // subject, centred in the picture's own box on the theme's surface, with no crop, focal point,
  // film, frame, radius or shadow, whatever the look says. Beside the text on wide screens, above it
  // on narrow ones, in the same bounds.
  if (image.cutout)
    return framed(
      <section
        {...sectionHooks(texts)}
        data-hero=""
        id={id}
        data-height={height}
        data-layout="split"
        data-cutout=""
        className={cn(
          "mx-auto grid max-w-(--landing-width) items-center gap-10 px-5 py-12 sm:py-20 lg:grid-cols-2",
          shortcutList && "pb-20 sm:pb-28",
        )}
      >
        <div
          className={cn("flex items-center justify-center", imageSide === "right" && "lg:order-2")}
        >
          <AiMarked generated={image.generated} kind={image.kind} full className="w-full">
            <img
              data-photo="plain"
              src={image.src}
              alt={image.alt}
              srcSet={image.srcSet}
              sizes={image.srcSet && "(min-width: 1024px) 50vw, 100vw"}
              width={1200}
              height={800}
              fetchPriority="high"
              className="aspect-[3/2] w-full bg-transparent object-contain object-center"
            />
          </AiMarked>
        </div>
        {text}
        {!shortcutList && more && (
          <div className="lg:order-3 lg:col-span-2">
            {cue}
            {end}
          </div>
        )}
      </section>,
    );
  // Beside the text on wide screens, above it on narrow ones; the first thing loaded.
  return framed(
    <section
      {...sectionHooks(texts)}
      data-hero=""
      id={id}
      data-height={height}
      data-layout="split"
      className={cn(
        "mx-auto grid max-w-(--landing-width) items-center gap-10 px-5 py-12 sm:py-20 lg:grid-cols-2",
        shortcutList && "pb-20 sm:pb-28",
      )}
    >
      <AiMarked
        generated={image.generated}
        kind={image.kind}
        full
        className={cn(imageSide === "right" && "lg:order-2", markGives)}
      >
        {framedFilm(
          <img
            data-photo="full"
            src={image.src}
            alt={image.alt}
            srcSet={image.srcSet}
            sizes={image.srcSet && "(min-width: 1024px) 50vw, 100vw"}
            width={1200}
            height={800}
            fetchPriority="high"
            className={cn(
              "aspect-[3/2] w-full rounded-[var(--picture-radius,var(--radius-xl))] border-(length:--picture-frame) object-cover",
              mediaClasses({ fit, aspect, focal }),
              imageSide === "right" && "lg:order-2",
            )}
          />,
          "rounded-[var(--picture-radius,var(--radius-xl))]",
          imageSide === "right" ? "lg:order-2" : undefined,
        )}
      </AiMarked>
      {text}
      {/* After the picture too (it moves to the right with order-2), across both columns. */}
      {!shortcutList && more && (
        <div className="lg:order-3 lg:col-span-2">
          {cue}
          {end}
        </div>
      )}
    </section>,
  );
}

export function Hero(props: Parameters<typeof HeroView>[0]) {
  return HeroView(translated(props));
}
