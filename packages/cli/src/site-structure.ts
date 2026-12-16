// The structure reader of docs/design/from-website-looks.md §2: what a site's pages hold and how
// they link, without their words, and the same for the app made from it, so the two can be
// compared page by page. Every page the crawl read, on both tracks; no browser, no model.
import type { SpecIR } from "@smithable/core";
import { type HTMLElement, parse } from "node-html-parser";
import { type SiteReadPage, sameSiteAddress } from "./site-bundle.js";
import { blockFor } from "./website-layout.js";

/** What a block of a page is, read from its elements; the app's sections map to the same words. */
export type BlockKind = "hero" | "cards" | "pictureProse" | "gallery" | "form" | "list" | "prose";

/** Where a button leads. */
export type ButtonTarget =
  | { kind: "page"; path: string }
  | { kind: "phone" }
  | { kind: "mail" }
  | { kind: "anchor" };

export interface StructurePage {
  /** The page's path, from the root. */
  path: string;
  /** The site's "/" led to this page (a language's home). */
  home?: true;
  /** Headings h1 to h3 outside its navigation and footer. */
  headings: number;
  form: boolean;
  blocks: BlockKind[];
  buttons: ButtonTarget[];
}

const HEADINGS = "h1, h2, h3";
/** The most blocks read of one page: each costs a look through its parents. */
const BLOCK_CAP = 200;

/** Whether an element's own children are a row of three pictures or more, each bare or wrapped. */
const pictureRow = (element: HTMLElement) =>
  element.children.filter((c) => c.tagName === "IMG" || c.querySelector("img")).length >= 3;

function blockKind(block: HTMLElement, first: boolean): BlockKind {
  if (block.querySelector("form")) return "form";
  if (first && block.querySelector("h1")) return "hero";
  const pictures = block.querySelectorAll("img").length;
  // Three or more pictures side by side, or children alike (each with a heading or a picture) are cards, the block's own too.
  const alike = [block, ...block.querySelectorAll("*")].filter((element) => {
    const children = element.children.filter((child) => child.querySelector(`${HEADINGS}, img`));
    return children.length >= 3;
  });
  const row = [block, ...block.querySelectorAll("*")].some(pictureRow);
  if ((alike.length || row) && pictures >= 3 && !block.querySelector("p")) return "gallery";
  if (alike.length) return "cards";
  if (pictures && block.querySelector("p")) return "pictureProse";
  if (block.querySelectorAll("li").length >= 3) return "list";
  return "prose";
}

/** Whether a heading is in a section of its own inside `parent`. */
function apart(heading: HTMLElement, parent: HTMLElement): boolean {
  for (let at = heading.parentNode; at && at !== parent; at = at.parentNode)
    if (at.tagName === "SECTION") return true;
  return false;
}

/**
 * Whether `parent` is a wrapper around more blocks than this heading's: it holds a heading of the
 * same level or above, one in a section of its own, or, under a page's title, a section's title
 * when it is not itself a section. Headings right beside this one (a plain document) are its own.
 */
function wraps(parent: HTMLElement, heading: HTMLElement): boolean {
  const level = Number(heading.tagName[1]);
  const section = /^(SECTION|ARTICLE|HEADER)$/u.test(parent.tagName);
  return parent.querySelectorAll(HEADINGS).some((other) => {
    if (other === heading || (other.parentNode === parent && heading.parentNode === parent))
      return false;
    const below = Number(other.tagName[1]);
    return below <= level || (level === 1 && below === 2 && !section) || apart(other, parent);
  });
}

/**
 * A heading's block, widened to a parent whose other headings are only below it (cards under a
 * title), never to a wrapper around several blocks. None when the heading stands right in such a
 * wrapper (a title above the page's sections): it is a block alone.
 */
function outerBlock(heading: HTMLElement): HTMLElement | undefined {
  if (heading.parentNode && wraps(heading.parentNode, heading)) return undefined;
  let block = blockFor(heading);
  for (let step = 0; step < 3; step++) {
    const parent = block.parentNode;
    if (!parent?.tagName || /^(BODY|MAIN|HTML)$/u.test(parent.tagName)) break;
    if (parent.querySelector(HEADINGS) !== heading || wraps(parent, heading)) break;
    block = parent;
  }
  return block;
}

/** A page's blocks in its own order, each with its kind, from its parsed HTML; what every page repeats is taken out. */
function blocksOf(root: HTMLElement): {
  body: HTMLElement;
  headings: HTMLElement[];
  blocks: [HTMLElement, BlockKind][];
} {
  // What is not shown, and what every page repeats: its navigation and its footer.
  for (const element of root.querySelectorAll(
    'script, style, template, [hidden], [aria-hidden="true"], nav, footer',
  ))
    element.remove();
  const body = root.querySelector("main") ?? root.querySelector("body") ?? root;
  const headings = body.querySelectorAll(HEADINGS);
  // A heading inside a block already taken (a card's title) is part of it, not a block.
  const covered = new Set<HTMLElement>();
  const found = new Map<HTMLElement, BlockKind>();
  for (const heading of headings) {
    if (found.size >= BLOCK_CAP) break;
    if (covered.has(heading)) continue;
    const block = outerBlock(heading);
    covered.add(heading);
    for (const inside of block?.querySelectorAll(HEADINGS) ?? []) covered.add(inside);
    const first = found.size === 0;
    if (block) found.set(block, blockKind(block, first));
    else found.set(heading, first && heading.tagName === "H1" ? "hero" : "prose");
  }
  // A form or a row of pictures with no heading, in none of those blocks, is one of its own.
  const alone = (element: HTMLElement) => {
    if (element.closest("header") || element.querySelector(HEADINGS)) return false;
    let around: HTMLElement | null = element;
    while (around && !found.has(around)) around = around.parentNode;
    return !around;
  };
  for (const form of body.querySelectorAll("form"))
    if (found.size < BLOCK_CAP && alone(form)) found.set(form, "form");
  const rows = new Set<HTMLElement>();
  for (const picture of body.querySelectorAll("img")) {
    // Up through what wraps one picture (a link, a figure, a list item) to what holds the row.
    let row = picture.parentNode;
    for (let step = 0; step < 5 && row && !rows.has(row); step++) {
      rows.add(row);
      if (pictureRow(row)) {
        if (found.size < BLOCK_CAP && !row.querySelector("p") && alone(row))
          found.set(row, "gallery");
        break;
      }
      row = row === body ? null : row.parentNode;
    }
  }
  // In the page's own order.
  const order = new Map([body, ...body.querySelectorAll("*")].map((element, at) => [element, at]));
  const blocks = [...found].sort(([a], [b]) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  return { body, headings, blocks };
}

/** What a page's relative links are relative to: its `<base>` when it names one, else itself. */
function baseOf(root: HTMLElement, page: string): string {
  const named = root.querySelector("base[href]")?.getAttribute("href") ?? "";
  return URL.canParse(named, page) ? new URL(named, page).href : page;
}

function target(href: string | undefined, page: string, base: string): ButtonTarget | undefined {
  if (!href) return undefined;
  if (/^tel:/iu.test(href)) return { kind: "phone" };
  if (/^mailto:/iu.test(href)) return { kind: "mail" };
  try {
    const to = new URL(href, base);
    if (!sameSiteAddress(to.href, page) || to.username || to.password) return undefined;
    if (href.startsWith("#") && pageKey(to.href) === pageKey(page)) return { kind: "anchor" };
    return { kind: "page", path: normalPath(to.pathname) + to.search };
  } catch {
    return undefined;
  }
}

/** A path without a trailing slash or an index file, so `/a/`, `/a` and `/a/index.html` meet. */
export function normalPath(path: string): string {
  const trimmed = path.replace(/\/index\.html?$/iu, "/").replace(/\/+$/u, "");
  return trimmed === "" ? "/" : trimmed;
}

/** A site page's identity in the sheet: its path, and its query when it has one (`/page?id=2`). */
export function pageKey(url: string): string {
  const { pathname, search } = new URL(url);
  return normalPath(pathname) + search;
}

/** The structure of each page read from a site. */
export function sourceStructure(
  pages: SiteReadPage[],
  /** The address the crawl was given. */
  start?: string,
): StructurePage[] {
  // Asked for "/" and no page there: it led to the first page read.
  const led =
    start !== undefined && pageKey(start) === "/" && !pages.some((p) => pageKey(p.url) === "/")
      ? pages[0]
      : undefined;
  const seen = new Set<string>();
  return pages.flatMap((page) => {
    const { html, url } = page;
    const path = pageKey(url);
    if (seen.has(path)) return [];
    seen.add(path);
    const root = parse(html, { comment: false });
    const base = baseOf(root, url);
    const { body, headings, blocks } = blocksOf(root);
    const buttons = body.querySelectorAll("a[href], form[action]").flatMap((element) => {
      const to = target(element.getAttribute("href") ?? element.getAttribute("action"), url, base);
      return to ? [to] : [];
    });
    return [
      {
        path,
        ...(page === led ? { home: true as const } : {}),
        headings: headings.length,
        form: Boolean(body.querySelector("form")),
        blocks: blocks.map(([, kind]) => kind),
        buttons,
      },
    ];
  });
}

/** How one block of a page looks, from a browser (site-look.ts, BLOCK_SAMPLE). */
export interface BlockLook {
  kind: BlockKind;
  /** Light text on a dark ground. */
  dark: boolean;
  /** A picture behind its text. */
  picture: boolean;
  /** What its cards stand out by; none when it has none, or they have neither. */
  edge: "shadow" | "border" | "none";
}

/** The attribute BLOCK_SAMPLE marks elements with: top, bottom, dark, picture and edge. */
export const LOOK_MARK = "data-smithable-look";

/**
 * The blocks of a page marked in a browser, by the same rules as its structure, and the empty space
 * between each two that follow each other, in pixels. A hero has a height of its own, so the space
 * at it is left out, as is one where the ground changes (each ground's own edge) or with something
 * else in it.
 */
export function blockLooks(html: string): { blocks: BlockLook[]; gaps: number[] } {
  const { body, blocks } = blocksOf(parse(html, { comment: false }));
  const read = (element: HTMLElement) => {
    const [top, bottom, dark, picture, edge] = (element.getAttribute(LOOK_MARK) ?? "").split(" ");
    return { top: Number(top), bottom: Number(bottom), dark, picture, edge };
  };
  const shown = blocks.filter(([element]) => element.hasAttribute(LOOK_MARK));
  // What is drawn itself: no marked element inside it.
  const drawn = body
    .querySelectorAll(`[${LOOK_MARK}]`)
    .filter((element) => !element.querySelector(`[${LOOK_MARK}]`))
    .map(read);
  const gaps = shown.slice(1).flatMap(([element, kind], at) => {
    const [before, kindBefore] = shown[at] as [HTMLElement, BlockKind];
    const { bottom: top, dark: darkBefore } = read(before);
    const { top: bottom, dark } = read(element);
    if (dark !== darkBefore || kind === "hero" || kindBefore === "hero" || bottom <= top) return [];
    return drawn.some((d) => d.bottom > top + 1 && d.top < bottom - 1) ? [] : [bottom - top];
  });
  return {
    blocks: shown.map(([element, kind]) => {
      const { dark, picture, edge } = read(element);
      return {
        kind,
        dark: dark === "1",
        picture: picture === "1",
        edge: edge === "shadow" || edge === "border" ? edge : "none",
      };
    }),
    gaps,
  };
}

const SECTION_BLOCKS: Partial<Record<string, BlockKind>> = {
  hero: "hero",
  features: "cards",
  pricing: "cards",
  testimonials: "cards",
  records: "cards",
  mediaText: "pictureProse",
  gallery: "gallery",
  contact: "form",
  faq: "list",
  text: "prose",
  callToAction: "prose",
};

/** The kind of block a section of the app is. */
export const sectionBlock = (kind: string): BlockKind => SECTION_BLOCKS[kind] ?? "prose";

/** The structure of the made app's landing pages, from its spec. */
export function appStructure(ir: SpecIR): StructurePage[] {
  const paths = new Map(ir.pages.map((page) => [page.id, normalPath(page.route)]));
  return ir.pages.flatMap((page) => {
    if (page.pattern.kind !== "landing") return [];
    const sections = page.pattern.sections.filter((section) => section.kind !== "footer");
    const buttons = sections.flatMap((section) =>
      [section.button, section.secondButton].flatMap((to) => {
        const path = to && paths.get(to);
        return path ? [{ kind: "page" as const, path }] : [];
      }),
    );
    return [
      {
        path: normalPath(page.route),
        headings: sections.length,
        form: sections.some((section) => section.kind === "contact"),
        blocks: sections.map((section) => sectionBlock(section.kind)),
        buttons,
      },
    ];
  });
}

/** The last word of a path, plural and separators set aside: `/our-services/` gives `service`. */
const stem = (path: string) =>
  ((path.split("?")[0] ?? "").toLowerCase().split("/").filter(Boolean).pop() ?? "")
    .replace(/\.html?$/u, "")
    .replace(/^our[-_]/u, "")
    .replace(/[-_]/gu, "")
    .replace(/s$/u, "");

/**
 * Each source page and the app page made from it, or none (§5 step 1): the one `made` names where
 * the build knows it, else the same path, else the same last word; the home to the only landing page. A source page is matched once, in the crawl's order, so the map is the same
 * for the same input.
 */
export function pageMap(
  source: StructurePage[],
  app: StructurePage[],
  made: Map<string, string> = new Map(),
): { source: string; app: string | null }[] {
  // An app page has no query: a source page is matched by its path alone. Same paths first, so
  // a page that is the app page's own is never beaten to it by a page with a similar word.
  const bare = (path: string) => path.split("?")[0] ?? path;
  const taken = new Set(made.values());
  const matched = source.map(({ path }) => {
    const known = made.get(path);
    if (known) return known;
    const found = app.find((page) => page.path === bare(path) && !taken.has(page.path));
    if (found) taken.add(found.path);
    return found?.path ?? null;
  });
  const map = source.map(({ path }, index) => {
    let found = matched[index] ?? null;
    if (!found && bare(path) !== "/") {
      found =
        app.find(
          (page) => page.path !== "/" && !taken.has(page.path) && stem(page.path) === stem(path),
        )?.path ?? null;
      if (found) taken.add(found);
    }
    return { source: path, app: found };
  });
  // The home is "/", or the page "/" led to ("/en"). Its app
  // page is the one at "/"; in an app that opens on something else (a catalog), the one landing
  // page, when no other page has it. With two there is nothing that says which.
  const home = map.find((entry, index) => bare(entry.source) === "/" || source[index]?.home);
  const [first, second] = app;
  const start = app.find((page) => page.path === "/") ?? (second ? undefined : first);
  if (home && !home.app && start && !taken.has(start.path)) home.app = start.path;
  return map;
}
