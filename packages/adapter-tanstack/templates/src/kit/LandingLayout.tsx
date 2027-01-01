// Smithable app kit: the frame of a landing page, its header, menus and footer. To change it, copy
// this file into src/custom/components/ and edit the copy.
import { Link, type LinkProps } from "@tanstack/react-router";
import { ArrowLeft, ChevronDown, Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { buttonVariants } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { AppLink } from "./AppLink";
import { allows, type Viewer } from "./access";
import { ConsentSettings } from "./Consent";
import { contactHref } from "./contact-href";
import { useDrawnPath } from "./drawn-path";
import { type LandingLink, mark, translated } from "./LandingSection";
import { menuItemMarker, navigationMarker } from "./model";
import { now } from "./now";
import { SettingsButton } from "./Settings";
import { MAIN } from "./SkipLink";
import { tx, w } from "./words";

/** A menu entry that opens a short list of links under its heading. */
export interface LandingGroup {
  label: string;
  items: LandingLink[];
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
  /** The bar's one filled button. */
  button?: LandingLink;
  /** The privacy page and the like: a footer line, not a menu entry. */
  legal?: LandingLink[];
  contact?: { address?: string; phone?: string; email?: string; hours?: string };
  /** What the app says it was built with, a line in the footer: none unless named. */
  builtWith?: { name: string; href: string };
}

/** A link's own place in a list: two may lead to one page, each to its section. */
const linkKey = (m: LandingLink) => `${m.to}#${m.hash ?? ""}`;

/** Where a link leads; one to a section is current only while the address names that section. */
const target = (m: LandingLink) =>
  m.hash ? { to: m.to, hash: m.hash, activeOptions: { includeHash: true } } : { to: m.to };

const isGroup = (m: LandingLink | LandingGroup): m is LandingGroup => "items" in m;

/** One open list at a time, closed by Escape (back on its button) and once Tab has left it. */
const listKeys = {
  onKeyDown: (e: React.KeyboardEvent<HTMLDetailsElement>) => {
    if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.open) return;
    e.preventDefault();
    e.stopPropagation();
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
      {...target(m)}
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
        <li key={linkKey(m)}>{entry(m, "flex min-h-11 items-center px-3 py-2", closeLists)}</li>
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
          "flex h-11 content-start gap-x-6",
          // Once measured the entries that fit keep one line: half a pixel short, the last would
          // stand below the bar. Before that, Tab scrolls an entry on a hidden line into the row;
          // room for its focus ring.
          fits === undefined &&
            "-mx-1 flex-wrap overflow-hidden px-1 has-[details[open]]:overflow-visible",
          fits === undefined && grouped && "-mx-3 px-3",
          // Out of the row with nothing to show, and its entries still measured.
          shown === 0 && "absolute",
        )}
      >
        {menu.map((m, i) => (
          <li
            key={isGroup(m) ? m.label : linkKey(m)}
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
              <div key={label ?? linkKey(items[0] as LandingLink)}>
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
              <li key={linkKey(m)}>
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
  first,
  link,
  onChoose,
}: {
  menu: (LandingLink | LandingGroup)[];
  /** The site's filled button, over the links. */
  first?: React.ReactNode;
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
      {...target(m)}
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
      {first}
      {menu.map((m) =>
        isGroup(m) ? (
          <li key={m.label}>
            <details
              name="site-menu-phone"
              data-part="menu-group"
              className="group"
              onKeyDown={listKeys.onKeyDown}
            >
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
                  <li key={linkKey(l)}>
                    {one(l, "flex min-h-12 items-center px-2 py-2 font-medium")}
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ) : (
          <li key={linkKey(m)}>{one(m, row)}</li>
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
  const button = site?.button && opens(site.button) ? site.button : undefined;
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
  }, [grouped, signedIn, link?.label, button?.label]);
  useEffect(() => {
    if (!open) fit.current?.();
  }, [open]);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeByEscape = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || e.defaultPrevented || !open) return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
    menuButton.current?.focus();
  };
  // On a phone the menu button holds the link and signing out too; two buttons alone fold as well.
  const folds = barMenu.length > 0 || Boolean(link && onSignOut);
  const buttonRow = button && (
    <li className="py-3">
      <Link
        {...target(button)}
        data-part="site-button"
        onClick={() => setOpen(false)}
        className={cn(buttonVariants(), "h-auto min-h-11 w-full whitespace-normal")}
      >
        {button.label}
      </Link>
    </li>
  );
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
              {button && (
                <Link
                  {...target(button)}
                  data-part="site-button"
                  className={cn(
                    buttonVariants(),
                    "h-auto min-h-11 max-w-[45vw] py-1 whitespace-normal",
                    // A phone's bar keeps its room for the name: the button is first in the menu.
                    folds && "max-md:hidden",
                    tight && "md:hidden",
                    // On the brand's own wash the button takes the wash's text color.
                    clear &&
                      over === "brand" &&
                      "bg-primary-foreground! text-primary! dark:bg-foreground! dark:text-background!",
                  )}
                >
                  {button.label}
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
                  aria-label={open ? w.closeMenu : w.menu}
                  onClick={() => setOpen(!open)}
                  onKeyDown={closeByEscape}
                  className={cn(
                    buttonVariants({ variant: "ghost" }),
                    "min-h-11 min-w-11",
                    !tight && "md:hidden",
                  )}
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
                first={buttonRow}
                link={onSignOut ? link : undefined}
                onChoose={() => setOpen(false)}
              />
            </nav>
          )}
          {open && folds && !grouped && (
            <nav
              ref={phoneMenu}
              id="site-menu"
              aria-label={w.site}
              className="max-h-[calc(100dvh-5rem)] overflow-auto overscroll-contain border-t md:hidden"
              onKeyDown={closeByEscape}
            >
              <ul className="mx-auto max-w-(--landing-width) px-5 py-2 [overflow-wrap:anywhere]">
                {buttonRow}
                {barMenu.length > 0 &&
                  menuPages.map((m) => (
                    <li key={linkKey(m)}>
                      <Link
                        {...target(m)}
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
                      <li key={linkKey(m)}>
                        <Link
                          {...target(m)}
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
                {/* Keep the server's year when the visitor is across New Year in another zone. */}©{" "}
                <span suppressHydrationWarning>{now().getFullYear()}</span> {appName}
              </p>
              <LegalLinks links={site?.legal} />
              <BuiltWith by={site?.builtWith} />
              {account}
              <ConsentSettings className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 hover:underline" />
              <SettingsButton />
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
            <SettingsButton />
          </div>
        )}
      </footer>
    </div>
  );
}

export function LandingLayout(props: Parameters<typeof LandingLayoutView>[0]) {
  return LandingLayoutView(translated(props));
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
