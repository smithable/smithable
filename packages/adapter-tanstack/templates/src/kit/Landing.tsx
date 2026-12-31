// Smithable app kit: a landing page's layout and sections. Each section takes its texts as
// props, and the generated page composes them. To change one, copy this file into
// src/custom/components/ and edit the copy.
import { Link, type LinkProps } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  type LucideIcon,
  Mail,
  MapPin,
  Menu,
  Phone,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Badge } from "#/components/ui/badge";
import { buttonVariants } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { AiMarked, HeroMark, type PictureKind } from "./AiMark";
import { AppearancePicker } from "./AppearancePicker";
import { AppLink } from "./AppLink";
import { allows, type Rule, type Viewer } from "./access";
import { ConsentSettings } from "./Consent";
import { contactHref } from "./contact-href";
import { useDrawnPath } from "./drawn-path";
import { focusTarget } from "./focus";
import { dayText, numberText } from "./format";
import { PlaceFirst, useHeroPlace } from "./HeroPlace";
import { ModelTable, PicturePlaceholder } from "./ModelTable";
import {
  type AppUi,
  menuItemMarker,
  navigationMarker,
  type RecordUi,
  type Row,
  textMarker,
} from "./model";
import { PictureDialog } from "./PictureDialog";
import { MAIN } from "./SkipLink";
import { dateText, wallClock, whenOf } from "./time-text";
import { WordShade } from "./WordShade";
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

/** A menu entry that opens a short list of links under its heading. */
export interface LandingGroup {
  label: string;
  items: LandingLink[];
}

/** A hero's shortcut: a page, shown as a round icon with its title under it. */
export interface LandingShortcut extends LandingLink {
  icon: LucideIcon;
  /** A tiles hero's picture for it (the content file's, else its landing page's hero picture). */
  image?: LandingImage;
}

/** A footer of its own: a line of text and links (a page's address, or a full one). */
export interface LandingFooter {
  text?: string;
  links: { label?: string; link?: string }[];
  texts?: string;
  contactBand?: boolean;
}

/** The public site's frame (src/generated/site.ts): its menu and how to reach the business. */
export interface LandingSite {
  /** The landing page's address: the app's name leads there. */
  home?: LinkProps["to"];
  /** What the top bar leaves out: the whole bar, its menu, or Sign in (always at /sign-in). */
  hidden?: ("bar" | "menu" | "signIn")[];
  menu: (LandingLink | LandingGroup)[];
  /** The privacy page and the like: a footer line, not a menu entry. */
  legal?: LandingLink[];
  contact?: { address?: string; phone?: string; email?: string; hours?: string };
  /** What the app says it was built with, a line in the footer: none unless named. */
  builtWith?: { name: string; href: string };
}

const isGroup = (m: LandingLink | LandingGroup): m is LandingGroup => "items" in m;

/** One open list at a time, closed by Escape (back on its button) and once Tab has left it. */
const listKeys = {
  onKeyDown: (e: React.KeyboardEvent<HTMLDetailsElement>) => {
    if (e.key !== "Escape" || !e.currentTarget.open) return;
    e.currentTarget.open = false;
    e.currentTarget.querySelector("summary")?.focus();
  },
  onBlur: (e: React.FocusEvent<HTMLDetailsElement>) => {
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
  },
};

/**
 * A list opens below the bar, not over its foot, with a little room (T4207): it starts at the
 * bar's bottom edge and 0.5rem under it, whatever height the bar has (a long name wraps), where
 * the stylesheet's own offset (CSS only, before the script runs) is the bar's usual height.
 * One that would run off the screen's right edge is moved in, as it opens.
 */
function keepInside(e: React.ToggleEvent<HTMLDetailsElement>) {
  const list = e.currentTarget.lastElementChild as HTMLElement;
  list.style.marginLeft = "";
  const bar = e.currentTarget.closest("nav")?.parentElement;
  list.style.top = "";
  if (e.currentTarget.open && bar)
    list.style.top = `${bar.getBoundingClientRect().bottom - e.currentTarget.getBoundingClientRect().top + 8}px`;
  const out = list.getBoundingClientRect().right + 8 - document.documentElement.clientWidth;
  if (e.currentTarget.open && out > 0) list.style.marginLeft = `${-out}px`;
}

/**
 * The header's menu on one line. What does not fit the room the name and the buttons leave goes
 * under More, a group whole with its heading, measured and again at each change of width. Before
 * the script runs, the entries that do not fit wrap to a second line, which is cut off.
 */
function SiteMenu({
  menu,
  grouped,
  onField,
  onHero,
  tight,
}: {
  menu: (LandingLink | LandingGroup)[];
  /** The site has groups, also where this visitor may open none of their pages. */
  grouped: boolean;
  onField: boolean;
  /** The bar stands on the hero: an open group keeps the bar's own color. */
  onHero: boolean;
  /** Not even More fits beside the name: out of sight, and still measured. */
  tight: boolean;
}) {
  const nav = useRef<HTMLElement>(null);
  const more = useRef<HTMLDetailsElement>(null);
  const [fits, setFits] = useState<number>();
  const count = menu.length;
  const entryNames = menu.map((m) => m.label).join("\n");
  // Other entries are measured anew.
  useEffect(() => {
    const bar = nav.current;
    if (!bar || !more.current) return;
    const entries = Array.from(bar.querySelectorAll<HTMLElement>('[data-part="menu-entry"]'));
    const width = (e: Element) => e.getBoundingClientRect().width;
    const measure = () => {
      const room = width(bar);
      if (!room || !more.current) return;
      const gap = Number.parseFloat(getComputedStyle(bar).columnGap) || 0;
      // Where each entry ends; half a pixel for rounding.
      let end = -gap - 0.5;
      const ends = entries.map((e) => (end += gap + width(e)));
      const beside = room - gap - width(more.current);
      setFits(end <= room ? entries.length : ends.filter((e) => e <= beside).length);
    };
    const seen = new ResizeObserver(measure);
    for (const part of [bar, more.current, ...entries]) seen.observe(part);
    return () => seen.disconnect();
  }, [entryNames]);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      for (const list of nav.current?.querySelectorAll("details") ?? [])
        if (!list.contains(e.target as Node)) list.open = false;
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  const shown = fits ?? count;
  const entry = (m: LandingLink, className?: string, onClick?: () => void) => (
    <Link
      to={m.to}
      {...(m.page ? menuItemMarker(m.page) : {})}
      onClick={onClick}
      className={cn("underline-offset-4 hover:underline", className)}
      // Over a field the header's own color, which core checks there; underlined instead.
      activeProps={{
        "aria-current": "page",
        // Underlined too: a colour alone does not say which page is open.
        className: onField ? "underline" : "text-primary-text underline",
      }}
    >
      {m.label}
    </Link>
  );
  const closeLists = () => {
    for (const list of nav.current?.querySelectorAll("details") ?? []) list.open = false;
  };
  // A line between two links, none after the last.
  const links = (items: LandingLink[], label?: string) => (
    <ul aria-label={label} className="divide-y divide-divider">
      {items.map((m) => (
        <li key={String(m.to)}>{entry(m, "flex min-h-11 items-center px-3 py-2", closeLists)}</li>
      ))}
    </ul>
  );
  const panel =
    "absolute top-[calc(100%+1.375rem)] z-30 max-h-[70vh] w-max min-w-48 max-w-80 overflow-y-auto rounded-lg border bg-card p-2 text-card-foreground whitespace-normal shadow-md";
  const listButton = cn(
    "flex h-11 cursor-pointer list-none items-center gap-1 underline-offset-4 [&::-webkit-details-marker]:hidden",
    // Wider than its word by the room the focus ring needs, and the ring inside: before the
    // script runs, what stands out of the row is cut off. Open, the button has no frame (the
    // underline and the turned arrow say it is open); the keyboard's place is then a thicker underline.
    grouped
      ? "relative -mx-2 px-2 -outline-offset-2 group-open:outline-hidden after:pointer-events-none after:absolute after:inset-x-2 after:bottom-1 after:h-0.5 group-open:after:bg-current group-open:focus-visible:after:h-1"
      : "hover:underline",
    grouped && !onHero && "group-open:text-primary-text",
  );
  // Under More, in the menu's order: each group under its heading, links that stand side by side
  // as one list, with space between sections.
  const rest: { label?: string; items: LandingLink[] }[] = [];
  for (const m of menu.slice(shown)) {
    const last = rest.at(-1);
    if (isGroup(m)) rest.push(m);
    else if (last && !last.label) last.items.push(m);
    else rest.push({ items: [m] });
  }
  const current = onField
    ? "has-[[aria-current=page]]:[&>summary]:underline"
    : "has-[[aria-current=page]]:[&>summary]:text-primary-text";
  return (
    <nav
      ref={nav}
      aria-label={w.site}
      className={cn(
        "relative hidden min-w-24 flex-1 justify-center gap-x-6 text-sm font-medium whitespace-nowrap md:flex",
        grouped && "justify-end",
        tight && "md:invisible md:absolute",
      )}
    >
      <ul
        className={cn(
          "flex h-11 flex-wrap content-start gap-x-6",
          // Tab scrolls an entry on a hidden line into the row; room for its focus ring.
          fits === undefined && "-mx-1 overflow-hidden px-1 has-[details[open]]:overflow-visible",
          fits === undefined && grouped && "-mx-3 px-3",
          // Out of the row with nothing to show, and its entries still measured.
          shown === 0 && "absolute",
        )}
      >
        {menu.map((m, i) => (
          <li
            key={isGroup(m) ? m.label : String(m.to)}
            data-part="menu-entry"
            // Out of the row, the tab order and a screen reader's list, and still measured.
            className={cn("flex h-11 items-center", i >= shown && "invisible absolute")}
          >
            {isGroup(m) ? (
              <details
                name="site-menu"
                data-part="menu-group"
                className={cn("group relative", current)}
                onToggle={keepInside}
                {...listKeys}
              >
                <summary className={listButton}>
                  {tx(m.label)}
                  <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
                </summary>
                <div className={cn(panel, "-left-2")}>{links(m.items, tx(m.label))}</div>
              </details>
            ) : (
              entry(m)
            )}
          </li>
        ))}
      </ul>
      <details
        ref={more}
        name="site-menu"
        data-part="menu-more"
        className={cn("group relative", shown === count && "invisible absolute", current)}
        onToggle={keepInside}
        {...listKeys}
      >
        <summary className={listButton}>
          {w.more}
          <ChevronDown aria-hidden className="size-4 group-open:rotate-180" />
        </summary>
        {grouped ? (
          <div className={cn(panel, "-right-2 space-y-4")}>
            {rest.map(({ label, items }) => (
              <div key={label ?? String(items[0]?.to)}>
                {label && (
                  <p
                    aria-hidden
                    className="px-3 pt-1 pb-1 text-xs font-semibold tracking-wide text-primary-text uppercase"
                  >
                    {tx(label)}
                  </p>
                )}
                {links(items, label && tx(label))}
              </div>
            ))}
          </div>
        ) : (
          <ul className="absolute top-full right-0 z-30 max-h-[70vh] min-w-48 overflow-y-auto rounded-md border bg-card p-1 text-card-foreground shadow-md">
            {rest[0]?.items.map((m) => (
              <li key={String(m.to)}>
                {entry(m, "flex min-h-11 items-center rounded-sm px-3", closeLists)}
              </li>
            ))}
          </ul>
        )}
      </details>
    </nav>
  );
}

/** The phone menu's room: from the bar, also when that grows, to the foot of the screen. */
const fillScreen = (menu: HTMLElement | null) => {
  const bar = menu?.parentElement;
  if (!menu || !bar) return;
  const seen = new ResizeObserver(() => {
    menu.style.maxHeight = `calc(100dvh - ${Math.max(0, menu.getBoundingClientRect().top)}px)`;
  });
  seen.observe(bar);
  return () => seen.disconnect();
};

/** The phone menu's links with groups: each folds out in place, the one with this page open. */
function GroupedMenu({
  menu,
  link,
  onChoose,
}: {
  menu: (LandingLink | LandingGroup)[];
  /** The way into the app, for one signed in: Sign out has its place in the bar. */
  link?: LandingLink | undefined;
  onChoose: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const here = list.current?.querySelector("[aria-current=page]")?.closest("details");
    if (here) here.open = true;
  }, []);
  const one = (m: LandingLink, className: string) => (
    <Link
      to={m.to}
      {...(m.page ? menuItemMarker(m.page) : {})}
      onClick={onChoose}
      className={className}
      activeProps={{ "aria-current": "page", className: "text-primary-text" }}
    >
      {m.label}
    </Link>
  );
  const row = "flex min-h-13 items-center text-base font-semibold";
  return (
    <ul
      ref={list}
      className="mx-auto max-w-(--landing-width) divide-y divide-divider px-5 py-2 [overflow-wrap:anywhere]"
    >
      {menu.map((m) =>
        isGroup(m) ? (
          <li key={m.label}>
            <details name="site-menu-phone" data-part="menu-group" className="group">
              <summary
                className={cn(
                  row,
                  "cursor-pointer list-none justify-between gap-4 border-b-2 border-transparent group-open:border-primary-text group-open:text-primary-text [&::-webkit-details-marker]:hidden",
                )}
              >
                {tx(m.label)}
                <ChevronDown aria-hidden className="size-4 shrink-0 group-open:rotate-180" />
              </summary>
              <ul className="divide-y divide-divider pl-3">
                {m.items.map((l) => (
                  <li key={String(l.to)}>
                    {one(l, "flex min-h-12 items-center px-2 py-2 font-medium")}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ) : (
          <li key={String(m.to)}>{one(m, row)}</li>
        ),
      )}
      {link && <li>{one(link, row)}</li>}
    </ul>
  );
}

/** The page frame: the app's name, a link into the app, the sections and the footer. */
function LandingLayoutView({
  appName,
  logo,
  link: way,
  header: look,
  page,
  width,
  footer,
  site,
  viewer,
  onSignOut,
  children,
}: {
  appName: string;
  /** The app's mark, drawn before its name in the header (with an empty alt: the name says it). */
  logo?: string;
  link?: LandingLink;
  /**
   * The header's look: it stays at the top as the page scrolls unless
   * scrolling; over the hero, on the hero's own wash (dark, brand or paper) or its field until the hero
   * has passed; compact on scroll, drawn in to a smaller card once the page has left its top.
   */
  header?: {
    position?: "sticky" | "scrolling";
    over?: "dark" | "brand" | "paper" | "field";
    compact?: "scroll";
    /** Its material, a header look by name (src/looks.css): a bar of glass. */
    look?: string;
  };
  page?: string;
  /** How wide the content runs: contained (72rem) unless wide (80rem) or full. */
  width?: "wide" | "full";
  footer?: LandingFooter;
  site?: LandingSite;
  /** Who is signed in: the menu shows the pages they may open. */
  viewer?: Viewer | null;
  /** Signing out, for one signed in who sees the site frame (a member). */
  onSignOut?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const hides = (part: "bar" | "menu" | "signIn") => Boolean(site?.hidden?.includes(part));
  // Without the bar a page leads home by the name above its title, and one signed in has their
  // way in and Sign out in the footer.
  const noBar = hides("bar");
  const header = noBar ? undefined : look;
  // As text: an app without sign-in has no such route for the types to compare with.
  const toSignIn = (way?.to as string | undefined) === "/sign-in";
  const link = hides("signIn") && toSignIn ? undefined : way;
  const path = useDrawnPath();
  const home = noBar && site?.home !== path ? site?.home : undefined;
  // Over the hero: the bar stands on the hero's wash until the hero has scrolled under it.
  const over = header?.over;
  const [onHero, setOnHero] = useState(Boolean(over));
  useEffect(() => {
    if (!over) return;
    const hero = document.querySelector("[data-hero]");
    if (!hero) return setOnHero(false);
    const seen = new IntersectionObserver(
      (entries) => setOnHero(Boolean(entries.at(-1)?.isIntersecting)),
      {
        rootMargin: "-72px 0px 0px 0px",
      },
    );
    seen.observe(hero);
    return () => seen.disconnect();
  }, [over]);
  // Compact on scroll: a line above the first section; once it has scrolled away the bar draws
  // in to a smaller card in the same space (no layout moves), and back at the top it widens.
  // Only a sticky header stays to be drawn in; a scrolling one has gone with the page.
  const compactOn = header?.compact === "scroll" && header.position !== "scrolling";
  // The height of the bar and its line, without an open menu, kept while it is drawn in: whatever
  // lines its name takes in the card, the page under it does not move. 0 at the top.
  const [compact, setCompact] = useState(0);
  useEffect(() => {
    if (!compactOn) return;
    const top = document.querySelector("[data-compact-from]");
    const bar = document.querySelector<HTMLElement>(
      '[data-part="header"] > div:not([aria-hidden])',
    );
    if (!top || !bar) return;
    const seen = new IntersectionObserver((entries) =>
      setCompact((height) => (entries.at(-1)?.isIntersecting ? 0 : height || bar.offsetHeight + 1)),
    );
    seen.observe(top);
    return () => seen.disconnect();
  }, [compactOn]);
  // An open phone menu stands on the bar's own surface, not on the picture; so does the card.
  const small = compactOn && compact > 0 && !open;
  /* inverse-header */
  useEffect(() => {
    if (!small) return;
    const bar = document.querySelector<HTMLElement>('[data-part="header"][data-compact]');
    const landing = bar?.closest('[data-kit="landing"]');
    if (!bar || !landing) return;
    const bands = Array.from(landing.querySelectorAll('[data-band="inverse"]'));
    if (!bands.length) return;
    // Follow the centre of the bar in either direction. The band padding includes
    // two rem beyond the fade, so the switch is complete before the words reach it.
    const update = () => {
      const centre = bar.getBoundingClientRect().top + bar.offsetHeight / 2;
      const inset = 2 * Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const overBand = bands.some((band) => {
        const { top, bottom } = band.getBoundingClientRect();
        const edge = Number.parseFloat(getComputedStyle(band).paddingTop) - inset;
        return top + edge <= centre && centre < bottom - edge;
      });
      bar.toggleAttribute("data-on-inverse", overBand);
    };
    update();
    const size = new ResizeObserver(update);
    size.observe(landing);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      size.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      bar.removeAttribute("data-on-inverse");
    };
  }, [small, page]);
  /* end-inverse-header */
  const clear = onHero && !open && !small;
  const opens = (m: LandingLink) => !m.access || allows(m.access, viewer ?? null);
  const menu = (site?.menu ?? []).flatMap((m): (LandingLink | LandingGroup)[] => {
    if (!isGroup(m)) return opens(m) ? [m] : [];
    const items = m.items.filter(opens);
    return items.length ? [{ ...m, items }] : [];
  });
  const menuPages = menu.flatMap((m) => (isGroup(m) ? m.items : [m]));
  // The bar's own: the footer lists the pages either way.
  const barMenu = hides("menu") ? [] : menu;
  // With groups the account button (Sign in, or Sign out) stays in the bar on a phone, and a
  // computer's bar without room for the whole name, that button and More has the phone's menu.
  const grouped = !hides("menu") && Boolean(site?.menu?.some(isGroup));
  useEffect(() => {
    if (grouped) return;
    const wide = window.matchMedia("(min-width: 768px)");
    const close = () => {
      if (wide.matches) setOpen(false);
    };
    close();
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, [grouped]);
  const signedIn = Boolean(onSignOut);
  const row = useRef<HTMLDivElement>(null);
  const landingRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const phoneMenu = useRef<HTMLElement>(null);
  const sticky = !noBar && header?.position !== "scrolling";
  useEffect(() => {
    const landing = landingRef.current;
    const bar = headerRef.current;
    const line = row.current;
    if (!sticky || !landing || !bar || !line) return;
    const measure = () => {
      // The in-flow phone menu adds to the header's box. A compact bar opens at full size.
      const menuHeight = phoneMenu.current?.getBoundingClientRect().height ?? 0;
      const height =
        open && compactOn && compact ? compact : bar.getBoundingClientRect().height - menuHeight;
      landing.style.setProperty("--landing-anchor-margin", `${height}px`);
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(bar, { box: "border-box" });
    size.observe(line, { box: "border-box" });
    return () => {
      size.disconnect();
      landing.style.removeProperty("--landing-anchor-margin");
    };
  }, [sticky, open, compactOn, compact]);
  useEffect(() => {
    const brand = row.current?.firstElementChild as HTMLElement | undefined;
    const wordmark = brand?.querySelector<HTMLElement>('[data-part="wordmark"]');
    if (!grouped || !brand || !wordmark) return;
    const icon = brand.querySelector('[data-part="logo"]');
    const measure = () => {
      brand.style.removeProperty("--fitted-wordmark-size");
      if (wordmark.scrollWidth <= wordmark.clientWidth) return;
      const { columnGap, fontSize } = getComputedStyle(brand);
      const gap = icon ? Number.parseFloat(columnGap) : 0;
      const width = wordmark.scrollWidth + (icon?.getBoundingClientRect().width ?? 0);
      const fitted = (Number.parseFloat(fontSize) * (brand.clientWidth - gap)) / width;
      brand.style.setProperty("--fitted-wordmark-size", `${Math.floor(fitted * 100) / 100}px`);
    };
    const size = new ResizeObserver(measure);
    size.observe(brand);
    if (row.current) size.observe(row.current);
    document.fonts.addEventListener("loadingdone", measure);
    measure();
    return () => {
      size.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
      brand.style.removeProperty("--fitted-wordmark-size");
    };
  }, [appName, grouped, logo]);
  const [tight, setTight] = useState(false);
  const fit = useRef<() => void>(undefined);
  useEffect(() => {
    const bar = row.current;
    const [brand, middle] = bar?.children ?? [];
    const account = bar?.lastElementChild;
    const more = middle?.querySelector('[data-part="menu-more"]');
    if (!grouped || !bar || !brand || !account || !more) return setTight(false);
    // The buttons are read while the menu is in the row, and kept: they change after.
    let buttons: number | undefined;
    const measure = () => {
      // Opening the menu widens a compact bar: it keeps its button until the menu is closed.
      const button = menuButton.current;
      const opened = button?.ariaExpanded === "true";
      if (opened && button.offsetWidth) return;
      const { columnGap, paddingLeft, paddingRight } = getComputedStyle(bar);
      const room =
        bar.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
      const word = more.getBoundingClientRect().width;
      if (!word) return; // a phone
      if (getComputedStyle(middle as Element).position !== "absolute")
        buttons = account.getBoundingClientRect().width;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      const need =
        4 * rem + (buttons ?? 0) + Math.max(word, 6 * rem) + 2 * Number.parseFloat(columnGap);
      const folded = buttons !== undefined && need > room + 0.5;
      setTight(folded);
      // Opened on a phone that was turned: the whole menu is in the row.
      if (opened && !folded) setOpen(false);
    };
    fit.current = measure;
    const seen = new ResizeObserver(measure);
    for (const part of [bar, brand, middle as Element, more]) seen.observe(part);
    return () => {
      fit.current = undefined;
      seen.disconnect();
    };
    // Other buttons are measured anew.
  }, [grouped, signedIn, link?.label]);
  useEffect(() => {
    if (!open) fit.current?.();
  }, [open]);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeByEscape = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    setOpen(false);
    menuButton.current?.focus();
  };
  // On a phone the menu button holds the link and signing out too; two buttons alone fold as well.
  const folds = barMenu.length > 0 || Boolean(link && onSignOut);
  const contact = site?.contact;
  const contactBand = footer?.contactBand && contact !== undefined;
  // Columns when there is something to put in them; otherwise the one line it always had.
  const columns = menu.length > 0 || contact !== undefined || home !== undefined;
  const named = (
    <>
      {logo && (
        // Not marked: the decorative app logo. The brand name is given by the text.
        <img
          data-photo="plain"
          src={logo}
          alt=""
          data-part="logo"
          width={28}
          height={28}
          className={cn(
            "shrink-0 rounded-[4px] object-contain",
            grouped ? "size-[1.4em]" : "size-7",
          )}
        />
      )}
      <span data-part="wordmark" className={cn("min-w-0", grouped && "truncate")}>
        {appName}
      </span>
    </>
  );
  // In the grouped bar, More and the account buttons leave a single line for the brand.
  const nameClass = cn(
    "flex min-h-11 min-w-0 items-center gap-2 leading-[1.5625rem] font-bold [--landing-wordmark-size:calc(1.25rem*var(--wordmark-scale,1))]",
    // On phones, cap the initial boost for longer names in a face such as Instrument Serif.
    appName.length > 24
      ? "max-md:leading-5 max-md:[--landing-wordmark-size:calc(1rem*min(var(--wordmark-scale,1),1.34))]"
      : appName.length > 16 &&
          "max-md:[--landing-wordmark-size:calc(1.25rem*min(var(--wordmark-scale,1),1.34))]",
    !grouped && "text-[length:var(--landing-wordmark-size)] wrap-break-word",
    grouped &&
      "text-[length:max(0.875rem,var(--fitted-wordmark-size,var(--landing-wordmark-size)))] max-md:max-w-full max-md:flex-[1_1_min(8rem,var(--name))]",
  );
  const nameStyle = grouped
    ? ({ "--name": `calc(${appName.length}ch${logo ? " + 2.25rem" : ""})` } as React.CSSProperties)
    : undefined;
  const name = site?.home ? (
    <Link to={site.home} className={nameClass} style={nameStyle}>
      {named}
    </Link>
  ) : (
    <p className={nameClass} style={nameStyle}>
      {named}
    </p>
  );
  const footerAction =
    "inline-flex min-h-11 min-w-11 items-center text-left lg:min-h-0 lg:min-w-0 hover:underline";
  const account = noBar && onSignOut && (
    <>
      {link && (
        <Link to={link.to} className={footerAction}>
          {link.label}
        </Link>
      )}
      <button
        type="button"
        data-part="sign-out"
        onClick={onSignOut}
        className={cn(footerAction, "cursor-pointer")}
      >
        {w.signOut}
      </button>
    </>
  );
  const footerLinks = footer && footer.links.length > 0 && (
    <ul className="flex flex-wrap gap-x-6 gap-y-2">
      {footer.links.map((l, i) => (
        <li key={l.link ?? i}>
          <AppLink
            href={l.link}
            className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 underline-offset-4 hover:text-foreground hover:underline"
            {...mark(footer.texts, `items.${i}.label`)}
          >
            {l.label}
          </AppLink>
        </li>
      ))}
    </ul>
  );
  return (
    // A sticky header stays over the page as it scrolls; a part reached by its anchor stops below it.
    <div
      ref={landingRef}
      data-kit="landing"
      data-width={width}
      data-header={noBar ? "none" : over ? "over" : undefined}
      style={
        width
          ? ({ "--landing-width": width === "full" ? "100%" : "80rem" } as React.CSSProperties)
          : undefined
      }
      className={cn(
        "relative flex min-h-screen flex-col",
        sticky && "[&_[id]]:scroll-mt-[var(--landing-anchor-margin,5rem)]",
      )}
    >
      {!noBar && (
        <header
          ref={headerRef}
          {...(page ? navigationMarker(page) : {})}
          data-part="header"
          data-position={header?.position}
          data-over={over && clear ? over : undefined}
          data-compact={small ? "" : undefined}
          style={small ? { height: compact } : undefined}
          data-look={header?.look}
          className={cn(
            "border-b",
            // Never below the bar's own height and its line, also while it widens again.
            compactOn && !open && "flex min-h-[calc(4.5rem+1px)] items-center-safe",
            small && "border-transparent! bg-transparent!",
            over
              ? cn(
                  "inset-x-0 top-0 z-30 transition-[background-color,color,border-color] duration-(--motion-slow) ease-(--motion-ease)",
                  header?.position === "scrolling" ? "absolute" : "fixed",
                  clear
                    ? over === "dark"
                      ? "border-transparent bg-transparent text-white"
                      : over === "field" || over === "paper"
                        ? "border-transparent bg-transparent"
                        : "border-transparent bg-transparent text-primary-foreground dark:text-foreground"
                    : "bg-card",
                )
              : cn("bg-card", header?.position !== "scrolling" && "sticky top-0 z-30"),
          )}
        >
          {over && over !== "field" && (
            // The hero's wash under the bar, faded out as the bar takes its own surface: whole behind
            // the bar's words at every width, since the hero's own is under the hero's words alone.
            <div
              aria-hidden
              // The brand's color and strength, as the hero's own wash has them (styles.css).
              data-wash={over === "brand" ? "brand" : undefined}
              className={cn(
                "pointer-events-none absolute inset-0 -z-10 bg-linear-to-b transition-opacity duration-(--motion-slow) ease-(--motion-ease)",
                over === "dark"
                  ? "-bottom-8 from-black/65 via-black/65 via-[calc(100%_-_2rem)] to-transparent"
                  : over === "paper"
                    ? "-bottom-8 from-(--paper) via-(--paper) via-[calc(100%_-_2rem)] max-lg:via-[calc(100%_-_2rem)] to-transparent [--paper:color-mix(in_oklab,var(--background)_calc(var(--paper-strength,1)*100%),transparent)]"
                    : "-bottom-8 from-(--strip) via-(--strip) via-[calc(100%_-_2rem)] to-transparent [--strip:color-mix(in_oklab,var(--wash-color)_calc(var(--wash-from)*100%),transparent)]",
                clear ? "opacity-100" : "opacity-0",
              )}
            />
          )}
          <div
            ref={row}
            className={cn(
              "mx-auto flex min-h-18 max-w-(--landing-width) items-center justify-between gap-4 px-5",
              grouped && "max-md:flex-wrap max-md:gap-y-0 max-md:py-2",
              compactOn &&
                "grow border border-transparent transition-[max-width,min-height,margin,background-color,border-color,box-shadow] duration-(--motion-slow) ease-(--motion-ease)",
              // The bar and its card grow only for a name of more lines than they hold.
              small &&
                "mx-3 min-h-14 max-w-3xl rounded-xl border-border bg-card text-card-foreground shadow-md sm:mx-auto",
              small && grouped && "max-md:py-1",
            )}
          >
            {name}
            {barMenu.length > 0 && (
              <SiteMenu
                menu={barMenu}
                grouped={grouped}
                onField={(over === "field" || over === "paper") && clear}
                onHero={Boolean(over) && clear}
                tight={tight}
              />
            )}
            <div className={cn("flex shrink-0 items-center gap-2", grouped && "ml-auto")}>
              {link && (
                <Link
                  to={link.to}
                  className={cn(
                    buttonVariants({ variant: "outline" }),
                    // On a phone with a menu the link is in the menu; without one, a long app name in
                    // "Open …" wraps rather than push the bar wider than the screen.
                    "h-auto min-h-11 max-w-[45vw] py-1 whitespace-normal",
                    folds && (!grouped || onSignOut) && "hidden md:inline-flex",
                    tight && onSignOut && "md:hidden",
                    // On the hero's wash the button keeps only its outline, in the wash's text color.
                    clear &&
                      over !== "field" &&
                      over !== "paper" &&
                      (over === "dark"
                        ? "border-white/70 bg-transparent! text-white! hover:bg-white/10!"
                        : "border-primary-foreground/70 bg-transparent! text-primary-foreground! hover:border-primary-foreground! dark:border-foreground/70 dark:text-foreground! dark:hover:border-foreground!"),
                  )}
                >
                  {link.label}
                </Link>
              )}
              {onSignOut && (
                <button
                  type="button"
                  data-part="sign-out"
                  onClick={onSignOut}
                  className={cn(
                    buttonVariants({ variant: "ghost" }),
                    folds && !grouped && "max-md:hidden",
                  )}
                >
                  {w.signOut}
                </button>
              )}
              {folds && (
                <button
                  ref={menuButton}
                  type="button"
                  aria-expanded={open}
                  aria-controls="site-menu"
                  aria-label={w.menu}
                  onClick={() => setOpen(!open)}
                  onKeyDown={grouped ? closeByEscape : undefined}
                  className={cn(buttonVariants({ variant: "ghost" }), !tight && "md:hidden")}
                >
                  {open ? (
                    <X aria-hidden className="size-5" />
                  ) : (
                    <Menu aria-hidden className="size-5" />
                  )}
                </button>
              )}
            </div>
          </div>
          {open && grouped && (
            // Over the page and scrolled by itself, so the close button stays in reach.
            <nav
              id="site-menu"
              ref={fillScreen}
              aria-label={w.site}
              className={cn(
                "absolute inset-x-3 top-[calc(100%+0.5rem)] overflow-y-auto overscroll-contain rounded-xl border bg-card text-card-foreground shadow-lg",
                !tight && "md:hidden",
              )}
              onKeyDown={closeByEscape}
            >
              <GroupedMenu
                menu={barMenu}
                link={onSignOut ? link : undefined}
                onChoose={() => setOpen(false)}
              />
            </nav>
          )}
          {open && folds && !grouped && (
            <nav ref={phoneMenu} id="site-menu" aria-label={w.site} className="border-t md:hidden">
              <ul className="mx-auto max-w-(--landing-width) px-5 py-2 [overflow-wrap:anywhere]">
                {barMenu.length > 0 &&
                  menuPages.map((m) => (
                    <li key={String(m.to)}>
                      <Link
                        to={m.to}
                        {...(m.page ? menuItemMarker(m.page) : {})}
                        onClick={() => setOpen(false)}
                        className="block py-3 font-medium"
                      >
                        {m.label}
                      </Link>
                    </li>
                  ))}
                {link && (
                  <li>
                    <Link
                      to={link.to}
                      onClick={() => setOpen(false)}
                      className="block py-3 font-medium"
                    >
                      {link.label}
                    </Link>
                  </li>
                )}
                {onSignOut && (
                  <li>
                    <button
                      type="button"
                      data-part="sign-out"
                      onClick={onSignOut}
                      className="block w-full cursor-pointer py-3 text-left font-medium"
                    >
                      {w.signOut}
                    </button>
                  </li>
                )}
              </ul>
            </nav>
          )}
        </header>
      )}
      <main id={MAIN} tabIndex={-1} className="relative flex-1">
        {home && (
          <div className="mx-auto max-w-(--landing-width) px-5 pt-4">
            <Link
              to={home}
              data-part="home-link"
              className="-ms-2 inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft aria-hidden className="size-4 shrink-0 rtl:rotate-180" />
              {appName}
            </Link>
          </div>
        )}
        {compactOn && (
          <div
            aria-hidden
            data-compact-from=""
            className="pointer-events-none absolute inset-x-0 top-0 h-24"
          />
        )}
        {children}
      </main>
      <footer
        data-part="footer"
        className={cn(
          "border-t",
          contactBand && "bg-muted text-foreground [&_.text-muted-foreground]:text-foreground",
        )}
      >
        {columns ? (
          <div className="mx-auto max-w-(--landing-width) px-5 py-12 text-sm">
            <div
              className={cn(
                "grid gap-10 sm:grid-cols-2 lg:grid-cols-3",
                contactBand &&
                  contact?.hours &&
                  menu.length > 0 &&
                  (footer?.text || footerLinks) &&
                  "lg:grid-cols-4",
              )}
            >
              <div className="space-y-2">
                <p data-part="footer-name" className="text-base font-semibold">
                  {appName}
                </p>
                {contact?.address && <p className="text-muted-foreground">{contact.address}</p>}
                {contact?.phone && (
                  <p>
                    <a
                      href={contactHref(`tel:${contact.phone.replace(/\s/g, "")}`, contact.phone)}
                      className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 hover:underline"
                    >
                      {contact.phone}
                    </a>
                  </p>
                )}
                {contact?.email && (
                  <p>
                    <a
                      href={contactHref(`mailto:${contact.email}`, contact.email)}
                      className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 hover:underline"
                    >
                      {contact.email}
                    </a>
                  </p>
                )}
                {!contactBand && contact?.hours && (
                  <p className="text-muted-foreground">{contact.hours}</p>
                )}
              </div>
              {contactBand && contact?.hours && (
                <div className="space-y-2">
                  <h2 className="text-base font-semibold">{w.openingHours}</h2>
                  <p className="whitespace-pre-line">{contact.hours}</p>
                </div>
              )}
              {(menu.length > 0 || home) && (
                <nav aria-label={w.pages} className="space-y-2">
                  <p className="text-base font-semibold">{w.pages}</p>
                  <ul className="space-y-2">
                    {home && !menuPages.some((m) => m.to === home) && (
                      <li>
                        <Link
                          to={home}
                          className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 text-muted-foreground hover:text-foreground hover:underline"
                        >
                          {w.home}
                        </Link>
                      </li>
                    )}
                    {menuPages.map((m) => (
                      <li key={String(m.to)}>
                        <Link
                          to={m.to}
                          className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 text-muted-foreground hover:text-foreground hover:underline"
                        >
                          {m.label}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}
              {(footer?.text || footerLinks) && (
                <div className="space-y-3 text-muted-foreground">
                  {footer?.text && <p {...mark(footer.texts, "text")}>{footer.text}</p>}
                  {footerLinks && <nav aria-label={w.footer}>{footerLinks}</nav>}
                </div>
              )}
            </div>
            <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t pt-6 text-muted-foreground">
              <p>
                © {new Date().getFullYear()} {appName}
              </p>
              <LegalLinks links={site?.legal} />
              <BuiltWith by={site?.builtWith} />
              {account}
              <ConsentSettings className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 hover:underline" />
              <AppearancePicker icon />
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-(--landing-width) flex-col gap-4 px-5 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p
              data-part={footer?.text === undefined ? "footer-name" : undefined}
              {...mark(footer?.texts, "text")}
            >
              {footer?.text ?? appName}
            </p>
            {footerLinks && <nav aria-label={w.footer}>{footerLinks}</nav>}
            <LegalLinks links={site?.legal} />
            <BuiltWith by={site?.builtWith} />
            {account}
            <ConsentSettings className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 text-left hover:underline" />
            <AppearancePicker icon />
          </div>
        )}
      </footer>
    </div>
  );
}

/** The privacy page's link in the footer line. */
function LegalLinks({ links }: { links?: LandingLink[] }) {
  if (!links?.length) return null;
  return (
    <>
      {links.map((l) => (
        <Link
          key={String(l.to)}
          to={l.to}
          className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 hover:underline"
        >
          {l.label}
        </Link>
      ))}
    </>
  );
}

/** The footer's line about what the app was built with: a plain link, nothing loaded from there. */
function BuiltWith({ by }: { by?: LandingSite["builtWith"] }) {
  if (!by) return null;
  return (
    <a
      href={by.href}
      rel="noopener"
      data-part="built-with"
      className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 hover:underline"
    >
      {w.builtWith(by.name)}
    </a>
  );
}

/** A section's hooks for custom styles: its name, the last part of where its texts are kept. */
const sectionHooks = (texts: string | undefined) => ({
  "data-kit": "section",
  "data-section": texts?.split(".").at(-1),
});

/** Marks one of a section's texts with where it is kept, e.g. "pages.home.hero.title". */
const mark = (texts: string | undefined, key: string) =>
  texts ? textMarker(`${texts}.${key}`) : {};

/**
 * A section's band: none, an open section on the page; muted, inverse or
 * primary, the section across the width on that surface of the theme, its content in the page's
 * measure. styles.css gives the text, cards, buttons and links inside the band's colors.
 */
export type Band = "none" | "muted" | "inverse" | "primary";
type Banded = {
  /** The section across the width on a surface of the theme (none: an open section). */
  band?: Band;
  /** Its cards' look, a cards look by name (src/looks.css), or none: the theme's card, opaque. */
  cardLook?: string;
};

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

/** The minimum veil keeps white type legible even over white pixels. */
function SectionBackdrop({ image }: { image: LandingImage }) {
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

function pictureFrame(image?: LandingImage) {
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
const frame = (band: Band, padding: string, cardLook?: string) => ({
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
const ALIGN = "[text-align:var(--heading-align,start)]";

/**
 * A display title's line height, as the theme's headings.leading says (--heading-leading). A
 * capital with a mark (Å, É) reaches into the line above at a tight one, so a title that has one
 * keeps the regular 1.25; one with a small marked letter (å) takes --heading-leading-marks, which
 * is regular when the theme sets its headings in capitals, where å shows as Å.
 */
function leading(title: string | undefined) {
  const letters = title?.normalize("NFD") ?? "";
  if (/\p{Lu}\p{Mn}/u.test(letters)) return "leading-tight";
  return /\p{Mn}/u.test(letters)
    ? "leading-[var(--heading-leading-marks,1.25)]"
    : "leading-[var(--heading-leading,1.25)]";
}
const INLINE = "[margin-inline:var(--heading-inline,0)]";

/** The short line over a section's title, in the primary color. */
function Eyebrow({ texts, children }: { texts?: string; children: string }) {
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
    >
      {background && <SectionBackdrop image={background} />}
      {heading === "aside" && (title || eyebrow || text) ? (
        // One column up to lg. Beside its content the heading starts at the start, also where the
        // theme centres headings.
        <div
          data-heading="aside"
          className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-x-12 lg:[--heading-align:start] lg:[--heading-inline:0] lg:[&_h2]:text-balance"
        >
          <div>{head}</div>
          <div className={cn(text ? "mt-8" : "mt-6", "lg:mt-0")}>{children}</div>
        </div>
      ) : (
        <>
          {head}
          <div className={text ? "mt-8" : title ? "mt-6" : undefined}>{children}</div>
        </>
      )}
    </section>
  );
}

/** A text section: a heading and paragraphs (a blank line between them in the content file). */
function TextSectionView({
  texts,
  background,
  band = "none",
  eyebrow,
  id,
  title,
  text,
}: Banded & {
  id: string;
  title?: string;
  text?: string;
  texts?: string;
  background?: LandingImage;
  /** A short line over the title, e.g. what the section is ("Our story"). */
  eyebrow?: string;
}) {
  return (
    <section
      id={id}
      {...sectionHooks(texts)}
      aria-labelledby={title ? `${id}-title` : undefined}
      {...frame(band, "py-10")}
      {...pictureFrame(background)}
    >
      {background && <SectionBackdrop image={background} />}
      {eyebrow && <Eyebrow texts={texts}>{eyebrow}</Eyebrow>}
      {title && (
        <h2
          id={`${id}-title`}
          className={cn(
            "text-[calc(1.5rem*var(--heading-scale))] font-(--heading-weight) tracking-(--heading-tracking) [text-transform:var(--heading-case,none)]",
            leading(title),
            ALIGN,
          )}
          {...mark(texts, "title")}
        >
          {title}
        </h2>
      )}
      {/* The paragraphs read from the start; their column moves to the middle with the heading. */}
      {text && (
        <div className={cn("mt-3 max-w-2xl space-y-3 text-lg", INLINE)} {...mark(texts, "text")}>
          {text.split(/\n\s*\n/).map((paragraph, position) => (
            <p key={`${position}:${paragraph}`}>{paragraph}</p>
          ))}
        </div>
      )}
    </section>
  );
}

/** A day (YYYY-MM-DD) as a heading: "Monday 12 October", in the language's own words. */
const longDate = (day: string) => dayText(day, { weekday: "long", month: "long" });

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

/**
 * Cards side by side on wide screens (features, records as cards), by columns. Written out in
 * full: Tailwind makes only the classes it finds in the source.
 */
const CARD_COLUMNS = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-2 lg:grid-cols-3",
  4: "sm:grid-cols-2 lg:grid-cols-4",
  5: "sm:grid-cols-3 lg:grid-cols-5",
  6: "sm:grid-cols-3 lg:grid-cols-6",
};

/** Pictures side by side (records as a grid), two on a phone. */
const PICTURE_COLUMNS = {
  2: "",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-3 lg:grid-cols-4",
  5: "sm:grid-cols-3 lg:grid-cols-5",
  6: "sm:grid-cols-4 lg:grid-cols-6",
};

/** A gallery's pictures side by side, two on a phone. */
/** The gallery's columns from md to lg, for its pictures' sizes. */
const GALLERY_MIDDLE = { 2: 2, 3: 3, 4: 3, 5: 3, 6: 4 };
const GALLERY_COLUMNS = {
  2: "",
  3: "md:grid-cols-3",
  4: "md:grid-cols-3 lg:grid-cols-4",
  5: "md:grid-cols-3 lg:grid-cols-5",
  6: "md:grid-cols-4 lg:grid-cols-6",
};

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

function PricingView({
  id,
  texts,
  band = "none",
  cardLook,
  eyebrow,
  title,
  text,
  plans,
  link,
  highlight,
}: Banded & {
  title?: string;
  text?: string;
  /** The plan drawn forward, by its name. */
  highlight?: string;
  plans: {
    name?: string;
    price?: string;
    period?: string;
    text?: string;
    features?: string[];
    button?: string;
  }[];
  link?: LandingLink;
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  /** A short line over the title, e.g. what the section is ("Plans"). */
  eyebrow?: string;
}) {
  const forward = (name?: string) =>
    Boolean(highlight && name && name.trim().toLowerCase() === highlight.trim().toLowerCase());
  // With no title over them, the cards are the next level under the page's.
  const Under = title ? "h3" : "h2";
  return (
    <Section
      id={id ?? "pricing"}
      texts={texts}
      band={band}
      cardLook={cardLook}
      eyebrow={eyebrow}
      title={title}
      text={text}
    >
      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {plans.map((plan, i) => (
          <li key={plan.name}>
            <Card
              data-part={forward(plan.name) ? "highlight" : undefined}
              className={cn(
                "flex h-full flex-col gap-4 p-card",
                forward(plan.name) && "border-primary ring-2 ring-primary",
              )}
            >
              <Under className="text-lg" {...mark(texts, `items.${i}.name`)}>
                {plan.name}
              </Under>
              {plan.price && (
                <p>
                  <span
                    className="text-3xl font-bold tabular-nums"
                    {...mark(texts, `items.${i}.price`)}
                  >
                    {plan.price}
                  </span>{" "}
                  {plan.period && (
                    <span className="text-muted-foreground" {...mark(texts, `items.${i}.period`)}>
                      {plan.period}
                    </span>
                  )}
                </p>
              )}
              {plan.text && (
                <p className="text-muted-foreground" {...mark(texts, `items.${i}.text`)}>
                  {plan.text}
                </p>
              )}
              {plan.features && (
                <ul className="flex-1 space-y-2">
                  {plan.features.map((feature, j) => (
                    <li key={feature} className="flex gap-2">
                      <Check aria-hidden className="mt-0.5 size-5 shrink-0 text-primary-text" />
                      <span {...mark(texts, `items.${i}.features.${j}`)}>{feature}</span>
                    </li>
                  ))}
                </ul>
              )}
              {link && (
                <Link
                  to={link.to}
                  className={buttonVariants({
                    variant: forward(plan.name) ? "default" : "outline",
                  })}
                >
                  <span {...mark(texts, `items.${i}.button`)}>{plan.button ?? link.label}</span>
                </Link>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </Section>
  );
}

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

/**
 * Contact details (address with a map link, phone, email, opening hours one per line) and,
 * when the app has one, a form visitors send; `thanks` replaces it once sent.
 */
function ContactView({
  id,
  texts,
  band = "none",
  cardLook,
  eyebrow,
  title,
  text,
  address,
  phone,
  email,
  hours,
  thanks,
  form,
}: Banded & {
  title?: string;
  text?: string;
  address?: string;
  phone?: string;
  email?: string;
  hours?: string;
  thanks?: string;
  /**
   * The form; it calls `sent` once the message is stored, and stores it only when `human()`:
   * a field people never see stays empty, while form-filling bots fill it.
   */
  form?: (sent: () => void, human: () => boolean) => React.ReactNode;
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  /** A short line over the title, e.g. what the section is ("Visit us"). */
  eyebrow?: string;
}) {
  const [sent, setSent] = useState(false);
  const trap = useRef<HTMLInputElement>(null);
  // The thanks replace a form that may have been taller than the screen: on a phone they would
  // land out of view. Brought into view and focused, so a screen reader reads them too (T2093).
  const thanksRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sent) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    thanksRef.current?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    focusTarget(thanksRef.current, { preventScroll: true });
  }, [sent]);
  const hasDetails = Boolean(address || phone || email || hours);
  const details = Boolean(address || phone || email || hours) && (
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
            <Phone aria-hidden className="mt-0.5 size-5 text-primary-text" />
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
            <Mail aria-hidden className="mt-0.5 size-5 text-primary-text" />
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
  return (
    // A form without a heading of its own still says what it is.
    <Section
      id={id ?? "contact"}
      texts={texts}
      band={band}
      cardLook={cardLook}
      eyebrow={eyebrow}
      title={title ?? (form ? w.contactUs : undefined)}
      text={text}
    >
      {/* Details beside the form; a form alone is centred rather than left beside an empty column,
          while details alone keep to the start, as an address is read. */}
      <div
        className={cn(
          "grid gap-10",
          form && hasDetails ? "lg:grid-cols-2" : form ? "mx-auto max-w-2xl" : "max-w-2xl",
        )}
      >
        {details}
        {form &&
          (sent ? (
            <Card
              ref={thanksRef}
              tabIndex={-1}
              className="p-card focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <p role="status" className="text-lg" {...mark(texts, "thanks")}>
                {thanks ?? w.thankYou}
              </p>
            </Card>
          ) : (
            <div>
              {/* Off screen and out of the tab order: only a bot fills it in. */}
              <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
                <label>
                  {w.leaveThisEmpty}
                  <input ref={trap} tabIndex={-1} autoComplete="off" name="company-website" />
                </label>
              </div>
              {/* The form draws its own card. */}
              {form(
                () => setSent(true),
                () => !trap.current?.value,
              )}
            </div>
          ))}
      </div>
    </Section>
  );
}

/** Pictures in a grid; one opens large in a lightbox, with the arrow keys to move on. */
function GalleryView({
  id,
  texts,
  band = "none",
  eyebrow,
  title,
  text,
  items,
  columns = 3,
  fit,
  aspect,
  focal,
}: Banded &
  MediaLook & {
    title?: string;
    text?: string;
    items: { image?: LandingImage; caption?: string }[];
    /** Pictures side by side on wide screens: 2 to 6. */
    columns?: 2 | 3 | 4 | 5 | 6;
    /** Where a button that leads to this part points. */
    id?: string;
    texts?: string;
    /** A short line over the title, e.g. what the section is ("Our rooms"). */
    eyebrow?: string;
  }) {
  const pictures = items.filter((i): i is { image: LandingImage; caption?: string } =>
    Boolean(i.image),
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(0);
  const show = (i: number) => setOpen((i + pictures.length) % pictures.length);
  return (
    <Section
      id={id ?? "gallery"}
      texts={texts}
      band={band}
      eyebrow={eyebrow}
      title={title}
      text={text}
    >
      <ul className={cn("grid grid-cols-2 gap-3", GALLERY_COLUMNS[columns])}>
        {pictures.map((item, i) => (
          <li key={item.image.src}>
            <figure>
              <button
                type="button"
                className="relative block w-full overflow-hidden rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                aria-label={w.openPicture(item.image.alt)}
                onClick={() => {
                  show(i);
                  dialog.current?.showModal();
                }}
              >
                <AiMarked generated={item.image.generated} kind={item.image.kind}>
                  {/* The theme's frame and corners stand still around the picture that grows. */}
                  <span
                    data-part="picture-frame"
                    className="block overflow-hidden rounded-[var(--picture-radius,var(--radius-lg))] border-(length:--picture-frame)"
                  >
                    <img
                      data-photo="tone"
                      src={item.image.src}
                      alt={item.image.alt}
                      srcSet={item.image.srcSet}
                      sizes={
                        item.image.srcSet &&
                        `(min-width: 1024px) ${Math.ceil(100 / columns)}vw, (min-width: 768px) ${Math.ceil(100 / GALLERY_MIDDLE[columns])}vw, 50vw`
                      }
                      loading="lazy"
                      {...mediaSize(aspect)}
                      className={cn(
                        "aspect-[3/2] w-full object-cover motion-safe:transition-transform motion-safe:duration-(--motion-slow) motion-safe:hover:scale-(--picture-grow)",
                        mediaClasses({ fit, aspect, focal }),
                      )}
                    />
                  </span>
                </AiMarked>
              </button>
              {item.caption && (
                <figcaption
                  className="mt-2 text-sm text-muted-foreground"
                  {...mark(texts, `items.${items.indexOf(item)}.caption`)}
                >
                  {item.caption}
                </figcaption>
              )}
            </figure>
          </li>
        ))}
      </ul>
      <PictureDialog dialog={dialog} pictures={pictures} open={open} show={show} />
    </Section>
  );
}

type MediaLook = {
  fit?: "cover" | "contain";
  aspect?: "landscape" | "portrait" | "square";
  focal?: "center" | "top" | "bottom" | "left" | "right";
};
const MEDIA_ASPECT = {
  landscape: "aspect-[3/2]",
  portrait: "aspect-[3/4]",
  square: "aspect-square",
} as const;
const MEDIA_FOCAL = {
  center: "object-center",
  top: "object-top",
  bottom: "object-bottom",
  left: "object-left",
  right: "object-right",
} as const;
const PHONE_FOCAL = {
  center: "max-sm:object-center",
  top: "max-sm:object-top",
  bottom: "max-sm:object-bottom",
  left: "max-sm:object-left",
  right: "max-sm:object-right",
} as const;
const mediaClasses = ({ fit, aspect, focal }: MediaLook) =>
  cn(
    fit && (fit === "contain" ? "object-contain" : "object-cover"),
    aspect && MEDIA_ASPECT[aspect],
    focal && MEDIA_FOCAL[focal],
  );
const mediaSize = (aspect: MediaLook["aspect"]) => ({
  width: 600,
  height: aspect === "portrait" ? 800 : aspect === "square" ? 600 : 400,
});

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

function MediaTextView({
  id,
  texts,
  band = "none",
  eyebrow,
  title,
  text,
  image,
  items,
  caption,
  link,
  layout = "split",
  imageSide = "left",
  fit = "cover",
  aspect = "landscape",
  focal = "center",
  field,
}: Banded &
  MediaLook & {
    /** An inverse band's field, a field look by name, dark on the band; its edges fade from the page. */
    field?: string;
    id: string;
    texts?: string;
    eyebrow?: string;
    title?: string;
    text?: string;
    image?: LandingImage;
    caption?: string;
    link?: LandingLink;
    items?: { image: LandingImage }[];
    layout?: "split" | "stacked" | "collage";
    imageSide?: "left" | "right";
  }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(0);
  const collage = layout === "collage";
  const pictures: { image: LandingImage; caption?: string }[] = [
    ...(image ? [{ image, caption }] : []),
    ...(items ?? []),
  ];
  // Lazy images can use their rendered width; the fallback allows for the desktop overlap.
  const collageSizes =
    pictures.length < 2
      ? "auto, 100vw"
      : `auto, (min-width: 640px) calc(${Math.ceil(100 / pictures.length)}vw + 1rem), 50vw`;
  const show = (index: number) => setOpen((index + pictures.length) % pictures.length);
  const dark = !!field && field !== "none" && band === "inverse";
  return (
    <section
      id={id}
      {...sectionHooks(texts)}
      aria-labelledby={title ? `${id}-title` : undefined}
      data-layout={layout}
      {...frame(band, dark ? "py-20" : "py-12")}
      data-field-tone={dark ? "dark" : undefined}
    >
      {dark && <div aria-hidden data-field-layer={field} />}
      <div
        className={cn("grid items-center gap-8", image && layout === "split" && "lg:grid-cols-2")}
      >
        {/* Source and keyboard order stay text then picture, independent of visual side. */}
        <div className="min-w-0">
          {eyebrow && <Eyebrow texts={texts}>{eyebrow}</Eyebrow>}
          {title && (
            <h2
              id={`${id}-title`}
              className={cn(
                "text-[calc(1.5rem*var(--heading-scale))] font-(--heading-weight) tracking-(--heading-tracking) [text-transform:var(--heading-case,none)]",
                leading(title),
                ALIGN,
              )}
              {...mark(texts, "title")}
            >
              {title}
            </h2>
          )}
          {text && (
            <div className="mt-3 max-w-2xl space-y-3 text-lg" {...mark(texts, "text")}>
              {text.split(/\n\s*\n/).map((paragraph, position) => (
                <p key={`${position}:${paragraph}`}>{paragraph}</p>
              ))}
            </div>
          )}
          {link && (
            <Link
              to={link.to}
              hash={link.hash}
              className={cn(buttonVariants(), "mt-5")}
              {...mark(texts, "button")}
            >
              {link.label}
            </Link>
          )}
        </div>
        {collage && pictures.length > 0 && (
          <ul
            className={cn(
              "grid gap-3 sm:flex sm:items-start sm:gap-0 sm:pb-4",
              pictures.length > 1 && "grid-cols-2",
            )}
          >
            {pictures.map(({ image: photo, caption: note }, index) => (
              <li
                key={`${index}:${photo.src}`}
                className={cn(
                  "relative min-w-0 flex-1 focus-within:z-10",
                  index > 0 && "sm:-ms-4",
                  index % 2 === 1 && "sm:mt-4",
                )}
              >
                <figure>
                  <button
                    type="button"
                    aria-label={w.openPicture(photo.alt)}
                    className="block w-full overflow-hidden rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))] border-2 border-background bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
                    onClick={() => {
                      show(index);
                      dialog.current?.showModal();
                    }}
                  >
                    <AiMarked generated={photo.generated} kind={photo.kind}>
                      <img
                        data-photo="full"
                        src={photo.src}
                        alt={photo.alt}
                        srcSet={photo.srcSet}
                        sizes={photo.srcSet && collageSizes}
                        loading="lazy"
                        {...mediaSize(aspect)}
                        className={cn("block w-full", mediaClasses({ fit, aspect, focal }))}
                      />
                    </AiMarked>
                  </button>
                  {note && (
                    <figcaption
                      className="mt-2 text-sm text-muted-foreground"
                      {...mark(texts, "caption")}
                    >
                      {note}
                    </figcaption>
                  )}
                </figure>
              </li>
            ))}
          </ul>
        )}
        {!collage && image && (
          <figure
            className={cn(
              "min-w-0",
              layout === "split" && imageSide === "left" && "lg:order-first",
            )}
          >
            <button
              type="button"
              className="block w-full overflow-hidden rounded-[min(var(--picture-radius,var(--radius-lg)),var(--radius-lg))] bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
              aria-label={w.openPicture(image.alt)}
              onClick={() => dialog.current?.showModal()}
            >
              <AiMarked generated={image.generated} kind={image.kind}>
                <img
                  data-photo="full"
                  src={image.src}
                  alt={image.alt}
                  srcSet={image.srcSet}
                  sizes={
                    image.srcSet &&
                    (layout === "split" ? "(min-width: 1024px) 50vw, 100vw" : "100vw")
                  }
                  loading="lazy"
                  {...mediaSize(aspect)}
                  className={cn(
                    "block w-full [--photo-radius:var(--radius-lg)]",
                    mediaClasses({ fit, aspect, focal }),
                  )}
                />
              </AiMarked>
            </button>
            {caption && (
              <figcaption
                className="mt-2 text-sm text-muted-foreground"
                {...mark(texts, "caption")}
              >
                {caption}
              </figcaption>
            )}
          </figure>
        )}
      </div>
      <PictureDialog
        dialog={dialog}
        pictures={collage ? pictures : image ? [{ image, caption }] : []}
        open={collage ? open : 0}
        show={collage ? show : () => {}}
      />
    </section>
  );
}
export function MediaText(props: Parameters<typeof MediaTextView>[0]) {
  return MediaTextView(translated(props));
}

/** The keys whose texts a person reads: those go through tx; addresses, records and markers do not. */
const TEXT_KEYS = new Set([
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
function translated<P>(props: P): P {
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

export function LandingLayout(props: Parameters<typeof LandingLayoutView>[0]) {
  return LandingLayoutView(translated(props));
}

export function Section(props: Parameters<typeof SectionView>[0]) {
  return SectionView(translated(props));
}

export function TextSection(props: Parameters<typeof TextSectionView>[0]) {
  return TextSectionView(translated(props));
}

export function Hero(props: Parameters<typeof HeroView>[0]) {
  return HeroView(translated(props));
}

export function Features(props: Parameters<typeof FeaturesView>[0]) {
  return FeaturesView(translated(props));
}

export function RecordCards(props: Parameters<typeof RecordCardsView>[0]) {
  return RecordCardsView(translated(props));
}

export function Pricing(props: Parameters<typeof PricingView>[0]) {
  return PricingView(translated(props));
}

export function Testimonials(props: Parameters<typeof TestimonialsView>[0]) {
  return TestimonialsView(translated(props));
}

export function Faq(props: Parameters<typeof FaqView>[0]) {
  return FaqView(translated(props));
}

export function CallToAction(props: Parameters<typeof CallToActionView>[0]) {
  return CallToActionView(translated(props));
}

export function Contact(props: Parameters<typeof ContactView>[0]) {
  return ContactView(translated(props));
}

export function Gallery(props: Parameters<typeof GalleryView>[0]) {
  return GalleryView(translated(props));
}
