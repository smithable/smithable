// The look reader of docs/design/from-website-looks.md §2: a page's look as its computed styles
// say, in light and dark, with its type per role. Reads as `theme --from` does: as a visitor,
// with Smithable's own user agent, robots.txt obeyed, private addresses refused. It needs a
// browser (Playwright); the caller says what happens without one.
import { setTimeout as sleep } from "node:timers/promises";
import { allowedByRobots, get } from "./from-page.js";
import { sameSiteAddress } from "./site-fetch-policy.js";
import { type BlockLook, blockLooks, LOOK_MARK, pageKey } from "./site-structure.js";
import { VERSION } from "./version.js";

/** What a page looks like in one color scheme, as its computed styles say. */
export interface Look {
  background: string;
  foreground: string | null;
  primary: string | null;
  link: string | null;
  card: string | null;
  border: string | null;
  /** The share of the page's cards that have a shadow. */
  shadowShare: number;
  radius: number | null;
  bodyFont: string | null;
  headingFont: string | null;
}

/** Shared by the samples below: colours through a canvas, what shows, and the most used of a kind. */
const COLOR_HELPERS = `  // Any CSS color (rgb, Tailwind 4's oklch, color-mix, …) through a one-pixel canvas.
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const parse = (c) => {
    if (!c || c === "transparent") return null;
    pixel.clearRect(0, 0, 1, 1);
    // Clear first: a color the canvas cannot read leaves this, and reads as none.
    pixel.fillStyle = "rgba(0, 0, 0, 0)";
    pixel.fillStyle = c;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
    return a < 128 ? null : [r, g, b];
  };
  const hex = (rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const backgroundOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c) return c;
    }
    return [255, 255, 255];
  };
  const tally = (items) => {
    const counts = new Map();
    for (const [key, weight] of items) counts.set(key, (counts.get(key) ?? 0) + weight);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  };
`;

/** Shared by the samples below: the page's text, run by run. */
const TEXT_RUNS = `  // Each run of text once, with the nearest role around it and the style of what holds it.
  const textRuns = (selector) => {
    const runs = [];
    const walker = document.createTreeWalker(document.body, 4);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const letters = node.data.replace(/\\s+/g, "").length;
      const holder = node.parentElement;
      const el = letters ? holder.closest(selector) : null;
      if (!el) continue;
      const style = getComputedStyle(holder);
      const r = holder.getBoundingClientRect();
      if (r.width && r.height && style.visibility !== "hidden") runs.push({ el, holder, style, letters });
    }
    return runs;
  };
`;

/** Runs in the page (as text: the CLI has no DOM types): the look of what is on screen. */
export const LOOK_SAMPLE = `(() => {
${COLOR_HELPERS}  const W = innerWidth;
  const H = innerHeight;
  const points = [];
  for (let x = 0.1; x < 1; x += 0.2) for (let y = 0.15; y < 3; y += 0.35) points.push([x * W, y * H]);
  const backgrounds = tally(points.flatMap(([x, y]) => {
    scrollTo(0, Math.max(0, y - H / 2));
    const el = document.elementFromPoint(x, y - scrollY);
    return el ? [[hex(backgroundOf(el)), 1]] : [];
  }));
  scrollTo(0, 0);
  // The page's own background when it says one; bands and pictures over it are its sections'.
  const own = parse(getComputedStyle(document.body).backgroundColor) ?? parse(getComputedStyle(document.documentElement).backgroundColor);
  const background = own ? hex(own) : backgrounds[0] ?? "#ffffff";
  const texts = [...document.querySelectorAll("p, li, td, dd, blockquote")].filter(visible);
  const foreground = tally(texts.flatMap((el) => {
    const c = parse(getComputedStyle(el).color);
    return c ? [[hex(c), el.textContent.trim().length]] : [];
  }))[0] ?? null;
  const chroma = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
  // Links styled as buttons count too: any link with a fill of its own.
  const buttons = [...document.querySelectorAll('button, [role="button"], input[type="submit"], a')]
    .filter(visible)
    .flatMap((el) => {
      const s = getComputedStyle(el);
      const c = parse(s.backgroundColor);
      if (!c || hex(c) === background) return [];
      const r = el.getBoundingClientRect();
      return [{ color: hex(c), chroma: chroma(c), area: r.width * r.height, radius: s.borderTopLeftRadius }];
    })
    .sort((a, b) => b.chroma - a.chroma || b.area - a.area);
  const link = tally([...document.querySelectorAll("a")].filter(visible).flatMap((el) => {
    const c = parse(getComputedStyle(el).color);
    return c && chroma(c) > 40 ? [[hex(c), 1]] : [];
  }))[0] ?? null;
  const cards = [...document.querySelectorAll("div, article, section, li, aside")].filter(visible).flatMap((el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width < 160 || r.height < 80 || r.width > W * 0.9) return [];
    const border = parseFloat(s.borderTopWidth) > 0 && parse(s.borderTopColor);
    const shadow = s.boxShadow !== "none";
    if (!border && !shadow) return [];
    return [{ fill: hex(backgroundOf(el)), border: border ? hex(border) : null, shadow, radius: s.borderTopLeftRadius }];
  });
  const inputs = [...document.querySelectorAll("input:not([type=hidden]), select, textarea")].filter(visible).map((el) => getComputedStyle(el).borderTopLeftRadius);
  const radii = tally([...buttons.map((b) => b.radius), ...cards.map((c) => c.radius), ...inputs]
    .map((r) => parseFloat(r)).filter((r) => r > 0 && r < 40).map((r) => [Math.round(r), 1]));
  const family = (el) => (el ? getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim() : null);
  return {
    background,
    foreground,
    primary: buttons[0]?.color ?? null,
    link,
    card: tally(cards.map((c) => [c.fill, 1]))[0] ?? null,
    border: tally(cards.flatMap((c) => (c.border ? [[c.border, 1]] : [])))[0] ?? null,
    shadowShare: cards.length ? cards.filter((c) => c.shadow).length / cards.length : 0,
    radius: radii[0] ?? (buttons.length || cards.length ? 0 : null),
    bodyFont: family(document.body),
    headingFont: family(document.querySelector("h1, h2")),
  };
})()`;

/**
 * Switches a page's dark mode on the way most class-switched sites do (Tailwind's `.dark` on
 * <html>, or `data-theme="dark"`), with transitions off so the colors read are the final ones.
 */
export const DARK_CLASS = `(() => {
  const style = document.createElement("style");
  style.textContent = "*, *::before, *::after { transition: none !important; }";
  document.head.append(style);
  document.documentElement.classList.add("dark");
  document.documentElement.setAttribute("data-theme", "dark");
})()`;

/** In the page: two colours' contrast, and whether a text needs more. Never rounded: 4.4976 is under 4.5. */
export const CONTRAST = `  const luminance = (c) => {
    const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  const needs = (size, weight) => (size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5);
`;

/**
 * Runs in the page: the colours the rules choose from, in the order they trust them, and the
 * contrast of every text whose background is known (not over a picture, a gradient or glass).
 */
export const COLOR_SAMPLE = `(async () => {
${COLOR_HELPERS}${TEXT_RUNS}${CONTRAST}  const hue = (c) => c && Math.max(...c) - Math.min(...c) > 40;
  const first = (items) => tally(items)[0] ?? null;
  const logo = async () => {
    const at = [...document.querySelectorAll('header img, header svg, [class*="logo" i] img, img[class*="logo" i], img[alt*="logo" i], [class*="logo" i] svg')].find(visible);
    if (!at) return null;
    if (at.tagName.toLowerCase() === "svg")
      return first([at, ...at.querySelectorAll("*")].flatMap((el) => {
        const c = parse(getComputedStyle(el).fill);
        return hue(c) ? [[hex(c), 1]] : [];
      }));
    const picture = new Image();
    picture.crossOrigin = "anonymous";
    picture.src = at.currentSrc || at.src;
    await Promise.race([picture.decode(), new Promise((_, no) => setTimeout(no, 3000))]);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    context.drawImage(picture, 0, 0, 64, 64);
    const { data } = context.getImageData(0, 0, 64, 64);
    // Alike pixels together (an edge's blends apart), then the middle of the most used kind.
    const kinds = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const c = [data[i], data[i + 1], data[i + 2]];
      if (data[i + 3] < 200 || !hue(c)) continue;
      const key = c.map((v) => v >> 4).join();
      const kind = kinds.get(key) ?? { count: 0, sum: [0, 0, 0] };
      kinds.set(key, kind);
      kind.count++;
      kind.sum = kind.sum.map((v, n) => v + c[n]);
    }
    const top = [...kinds.values()].sort((a, b) => b.count - a.count)[0];
    return top ? hex(top.sum.map((v) => v / top.count)) : null;
  };
  const alpha = (c) => {
    pixel.clearRect(0, 0, 1, 1);
    pixel.fillStyle = "rgba(0, 0, 0, 0)";
    pixel.fillStyle = c;
    pixel.fillRect(0, 0, 1, 1);
    return pixel.getImageData(0, 0, 1, 1).data[3];
  };
  // Each picture measured once: a long page has thousands of texts.
  const pictures = [...document.querySelectorAll("img, video, canvas")].map((p) => ({ p, b: p.getBoundingClientRect() }));
  // The plain colour behind an element, or nothing where a picture, a gradient or glass is.
  const behind = (el) => {
    const r = el.getBoundingClientRect();
    const over = pictures.filter(({ p, b }) =>
      b.width && b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top && !p.contains(el) && !el.contains(p));
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== "none" || Number(s.opacity) < 1 || over.some(({ p }) => e.contains(p))) return null;
      const a = alpha(s.backgroundColor);
      if (a === 255) return parse(s.backgroundColor);
      if (a > 0) return null;
    }
    return [255, 255, 255];
  };
  const named = parse(document.querySelector('meta[name="theme-color"]:not([media*="dark"])')?.content);
  const buttons = [...document.querySelectorAll('button, [role="button"], input[type="submit"], a')].filter(visible).flatMap((el) => {
    const c = parse(getComputedStyle(el).backgroundColor);
    return hue(c) ? [[hex(c), 1]] : [];
  });
  const texts = textRuns("body");
  const saturated = [...document.body.querySelectorAll("*")].slice(0, 5000).filter(visible).flatMap((el) => {
    const c = parse(getComputedStyle(el).backgroundColor);
    return hue(c) ? [[hex(c), 1]] : [];
  });
  for (const { style } of texts) {
    const c = parse(style.color);
    if (hue(c)) saturated.push([hex(c), 1]);
  }
  const generic = (el) =>
    el ? getComputedStyle(el).fontFamily.split(",").map((f) => f.trim()).findLast((f) => /^(serif|sans-serif|monospace)$/.test(f)) ?? null : null;
  const letters = (runs) => first(runs.flatMap(({ holder, style, letters }) => {
    const c = holder.closest("a, button") ? null : parse(style.color);
    return c ? [[hex(c), letters]] : [];
  }));
  const contrast = { checked: 0, failing: 0, lowest: null };
  for (const holder of [...new Set(texts.map((run) => run.holder))].slice(0, 1500)) {
    const s = getComputedStyle(holder);
    const ink = alpha(s.color) === 255 ? parse(s.color) : null;
    const paper = ink && !holder.closest(":disabled, [aria-disabled=true]") ? behind(holder) : null;
    if (!paper) continue;
    const value = ratio(ink, paper);
    contrast.checked++;
    if (value < needs(parseFloat(s.fontSize), Number(s.fontWeight))) contrast.failing++;
    contrast.lowest = Math.min(contrast.lowest ?? value, value);
  }
  return {
    themeColor: hue(named) ? hex(named) : null,
    logo: await logo().catch(() => null),
    button: first(buttons),
    saturated: first(saturated),
    heading: letters(textRuns("h1, h2, h3")),
    text: letters(textRuns("p, li, td, dd, blockquote")),
    generic: { body: generic(document.body), heading: generic(document.querySelector("h1, h2")) },
    contrast: { ...contrast, lowest: contrast.lowest && Math.round(contrast.lowest * 100) / 100 },
  };
})()`;

export const VISITOR_AGENT = `Mozilla/5.0 (compatible; Smithable/${VERSION}; +https://smithable.ai)`;

/** One role's type: the most used size (px), line height as a ratio of it, weight, and every size seen. */
export interface TypeRole {
  size: number;
  /** The size in the middle: half the role's letters are this size or smaller. */
  middle: number;
  leading: number;
  weight: number;
  sizes: number[];
}

/** The type of a page per role; a role the page does not use is missing. */
export type TypeSheet = Partial<Record<"body" | "h1" | "h2" | "h3" | "small", TypeRole>>;

/** What the colour rules read (from-website-looks.md §2, "where a figure cannot decide", and §2.1). */
export interface ColorSheet {
  /** The `theme-color` the page names, when it is a colour with a hue. */
  themeColor: string | null;
  /** The logo's most used saturated colour. */
  logo: string | null;
  /** The background most buttons with a hue have. */
  button: string | null;
  /** The saturated colour most elements have, as text or background. */
  saturated: string | null;
  /** The colour most heading letters have. */
  heading: string | null;
  /** The colour most paragraph letters have, links aside. */
  text: string | null;
  /** The generic family each font stack ends in (`serif`, `sans-serif`, `monospace`). */
  generic: { body: string | null; heading: string | null };
  /**
   * Elements with text of their own on a known plain background, how many do not stand out enough
   * (4.5:1, large text 3:1), and the lowest ratio.
   */
  contrast: { checked: number; failing: number; lowest: number | null };
}

/** A page on a phone-sized touch screen (from-website-looks.md §2.6). */
export interface PhoneSheet {
  /** How far it scrolls sideways, in pixels. */
  sideways: number;
  /** Links, buttons and fields under 44 px in a direction; a link inside a sentence is not one. */
  targets: number;
  /** Size of the running text, half its letters this or smaller, as the phone shows it. */
  text: number | null;
  /** A menu or header whose parts run over the screen's edge. */
  menuOver: boolean;
}

export interface PageLook {
  path: string;
  light: Look;
  /** Whether its first screen has a title with a button of its own, and whether a logo shows. */
  first?: { hero: boolean; logo: boolean };
  /** The bytes of the heaviest picture it loaded; missing when it loaded none. */
  heaviest?: number;
  /** Its blocks in their order, and the empty space (px) between each two that follow each other. */
  blocks?: BlockLook[];
  gaps?: number[];
  /** The page on a phone. */
  phone?: PhoneSheet;
  /** Missing when the page has no dark mode of its own. */
  dark?: Look;
  type: TypeSheet;
  /** The light page's colours for the rules. */
  colors?: ColorSheet;
  /** The same of its dark mode, when it has one. */
  darkColors?: ColorSheet;
}

/**
 * Runs in the page: a hero is a large title on the first screen with a button beside or below it
 * (a link with a fill or a border of its own), not the menu's or a notice's that floats over it. It
 * is in the title's own section (where the title has none, in no other), and no form's that asks for
 * an email address alone: that signs up for news.
 */
export const FIRST_SAMPLE = `(() => {
${COLOR_HELPERS}  const top = (el) => el.getBoundingClientRect().top + scrollY;
  const floats = (el) => {
    for (let e = el; e; e = e.parentElement) if (/^(fixed|sticky)$/.test(getComputedStyle(e).position)) return true;
    return false;
  };
  const here = (el) => visible(el) && top(el) < innerHeight && !el.closest("nav, dialog, [role=dialog]") && !floats(el);
  const title = [...document.querySelectorAll("h1, h2")].find((el) => here(el) && parseFloat(getComputedStyle(el).fontSize) >= 24);
  const section = title && title.closest("section");
  const signsUp = (form) => {
    const fields = [...form.querySelectorAll("input, select, textarea")].filter((el) => visible(el) && !/^(submit|button|image|checkbox)$/.test(el.type));
    return fields.length === 1 && fields[0].type === "email";
  };
  const own = (el) => (section ? section.contains(el) : !el.closest("section")) && !(el.closest("form") && signsUp(el.closest("form")));
  const button = title && [...document.querySelectorAll('a, button, [role="button"], input[type="submit"]')].some((el) => {
    if (!here(el) || !own(el) || top(el) < top(title) || (el.textContent || el.value || "").trim().length < 2) return false;
    const s = getComputedStyle(el);
    const fill = parse(s.backgroundColor);
    return (fill && hex(fill) !== hex(backgroundOf(el.parentElement ?? el))) || parseFloat(s.borderTopWidth) > 0;
  });
  const logos = 'header img, [data-part="logo"], [class*="logo" i] img, img[class*="logo" i], img[alt*="logo" i], [class*="logo" i] svg';
  return { hero: Boolean(button), logo: [...document.querySelectorAll(logos)].some(visible) };
})()`;

/**
 * Runs in the page: marks what a block can be (what holds a heading, a form or a picture) with
 * where its content is drawn, whether it is light text on a dark ground, whether a picture is
 * behind it, and what its cards stand out by; then gives the elements' bare outline with those
 * marks, no text or address, for the host to find the blocks in. Nothing, and nothing measured,
 * for a page of more than OUTLINE_CAP elements or 200 deep: the rest of its look stands.
 */
const OUTLINE_CAP = 8000;
export const BLOCK_SAMPLE = `(() => {
${COLOR_HELPERS}${CONTRAST}  const body = document.querySelector("main:not(svg *)") ?? document.body;
  // A drawing is one element, whatever it holds: nothing in it is counted or measured.
  const all = body.querySelectorAll(":not(svg *)");
  if (all.length > ${OUTLINE_CAP}) return null;
  const depths = new Map([[body, 0]]);
  for (const el of all) {
    const depth = depths.get(el.parentElement) + 1;
    if (depth > 200) return null;
    depths.set(el, depth);
  }
  const extents = new Map();
  const add = (el, top, bottom) => {
    for (let e = el; e && body.contains(e); e = e.parentElement) {
      const has = extents.get(e);
      extents.set(e, has ? [Math.min(has[0], top), Math.max(has[1], bottom)] : [top, bottom]);
    }
  };
  const ground = (el) => /^(absolute|fixed)$/.test(getComputedStyle(el).position);
  const range = document.createRange();
  const walker = document.createTreeWalker(body, 5, (node) => (node.nodeType === 3 ? 1 : node.localName === "svg" ? 2 : 3));
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.data.trim() || !visible(node.parentElement)) continue;
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) add(node.parentElement, r.top + scrollY, r.bottom + scrollY);
  }
  const media = [...body.querySelectorAll(":is(img, svg, video, iframe, input, select, textarea, button):not(svg *)")].filter(visible);
  for (const el of media) {
    // A picture behind the text is the block's ground, not its content.
    if (ground(el) || (el.parentElement && ground(el.parentElement) && el.matches("img, video"))) continue;
    const r = el.getBoundingClientRect();
    add(el, r.top + scrollY, r.bottom + scrollY);
  }
  const covers = (r, box) => r.left <= box.left + 1 && r.right >= box.right - 1 && r.top <= box.top + 1 && r.bottom >= box.bottom - 1;
  const behind = media.filter((el) => el.matches("img, video")).map((el) => [el, el.getBoundingClientRect()]).filter(([, r]) => r.width > innerWidth / 2);
  const holders = new Set();
  for (const el of body.querySelectorAll(":is(h1, h2, h3, form, img):not(svg *)"))
    for (let e = el; e && e !== body && holders.size < 2000; e = e.parentElement) holders.add(e);
  const marks = new Map();
  for (const [el, [top, bottom]] of extents) {
    let dark = 0, picture = 0, edge = "none";
    if (holders.has(el)) {
      const title = el.matches("h1, h2, h3") ? el : el.querySelector(":is(h1, h2, h3):not(svg *)") ?? el;
      const box = title.getBoundingClientRect();
      picture = behind.some(([, r]) => covers(r, box)) ? 1 : 0;
      for (let e = title; !picture && e && e !== body.parentElement; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (/url\\(/.test(s.backgroundImage) && e.getBoundingClientRect().width > innerWidth / 2) picture = 1;
        else if (parse(s.backgroundColor)) break;
      }
      const text = parse(getComputedStyle(title).color) ?? [0, 0, 0];
      dark = (picture ? luminance(text) > 0.5 : luminance(text) > luminance(backgroundOf(title))) ? 1 : 0;
      const cards = [...el.querySelectorAll(":is(div, article, li, a, section):not(svg *)")].slice(0, 400).filter((c) => {
        const r = c.getBoundingClientRect();
        return r.width >= 160 && r.height >= 80 && r.width < innerWidth * 0.6 && visible(c);
      }).map((c) => getComputedStyle(c));
      const shadows = cards.filter((s) => s.boxShadow !== "none").length;
      const borders = cards.filter((s) => ["Top", "Right", "Bottom", "Left"].every((side) => parseFloat(s["border" + side + "Width"]) > 0)).length;
      if (Math.max(shadows, borders) >= 2) edge = shadows >= borders ? "shadow" : "border";
    }
    marks.set(el, [Math.round(top), Math.round(bottom), dark, picture, edge].join(" "));
  }
  // The elements the blocks are found by keep their names; any other is a div.
  const named = /^(main|section|article|header|footer|nav|form|h[1-3]|p|li|ul|ol|img)$/;
  const outline = (el) => {
    if (el.matches('script, style, template, [hidden], [aria-hidden="true"]')) return "";
    const name = named.test(el.localName) ? el.localName : "div";
    const look = marks.has(el) ? ' ${LOOK_MARK}="' + marks.get(el) + '"' : "";
    if (name === "img") return "<img" + look + ">";
    const inside = el.localName === "svg" ? "" : [...el.children].map(outline).join("");
    return "<" + name + look + ">" + inside + "</" + name + ">";
  };
  return "<main>" + [...body.children].map(outline).join("") + "</main>";
})()`;

/**
 * Runs in the page, on a phone-sized touch screen. A site with no word for phones is laid out wide
 * and shown small, so its sizes are told as the phone shows them.
 */
export const PHONE_SAMPLE = `(() => {
${COLOR_HELPERS}${TEXT_RUNS}  const root = document.documentElement;
  const wide = root.clientWidth;
  const shown = Math.min(1, screen.width / wide);
  // What the page itself cuts off at its edge cannot be scrolled to.
  const cut = [root, document.body].some((el) => /^(hidden|clip)$/.test(getComputedStyle(el).overflowX));
  const over = Math.round(root.scrollWidth - wide);
  const runs = textRuns("p, li, td, dd").map(({ style, letters }) => [parseFloat(style.fontSize) * shown, letters]).sort((a, b) => a[0] - b[0]);
  let left = runs.reduce((n, [, letters]) => n + letters, 0) / 2;
  const middle = runs.find(([, letters]) => (left -= letters) <= 0);
  const inSentence = (el) => {
    if (el.tagName !== "A" || getComputedStyle(el).display !== "inline") return false;
    const around = el.closest("p, li, dd, td, blockquote");
    return Boolean(around) && around.textContent.trim().length > el.textContent.trim().length * 2;
  };
  // Half a pixel is a rounding, not a small target. One box, its own or a label's, is large both ways.
  const small = (el) => ![el, ...(el.labels ?? [])].some((e) => {
    const r = e.getBoundingClientRect();
    return Math.min(r.width, r.height) * shown >= 43.5;
  });
  const onScreen = (el) => {
    const r = el.getBoundingClientRect();
    return r.right > 0 && r.left < wide && r.width > 1 && r.height > 1 && getComputedStyle(el).opacity !== "0";
  };
  const targets = [...document.querySelectorAll('a[href], button, select, textarea, input:not([type="hidden"]), [role="button"]')]
    .filter((el) => visible(el) && onScreen(el) && !inSentence(el) && small(el)).length;
  const scrolls = (el) => {
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) if (/^(auto|scroll)$/.test(getComputedStyle(e).overflowX)) return true;
    return false;
  };
  // An item over either edge, or outside it whole in line with one that shows. A closed drawer, put outside, is none.
  const items = [...document.querySelectorAll("header a, header button, nav a, nav button")].filter((el) => visible(el) && !scrolls(el));
  const menu = (el) => el.closest("header") ?? el.closest("nav");
  const shows = items.filter(onScreen).map((el) => [menu(el), el.getBoundingClientRect()]);
  const placed = (el) => {
    for (let e = el; e && e !== menu(el).parentElement; e = e.parentElement) {
      const r = e.getBoundingClientRect();
      const s = getComputedStyle(e);
      if ((r.left >= wide || r.right <= 0) && (/^(absolute|fixed)$/.test(s.position) || s.transform !== "none" || s.translate !== "none")) return true;
    }
    return false;
  };
  const menuOver = items.some((el) => {
    const r = el.getBoundingClientRect();
    if (r.right <= wide + 1 && r.left >= -1) return false;
    return onScreen(el) || (!placed(el) && shows.some(([its, s]) => its === menu(el) && s.top < r.bottom && s.bottom > r.top));
  });
  return { sideways: cut || over <= 1 ? 0 : over, targets, text: middle ? Math.round(middle[0] * 10) / 10 : null, menuOver };
})()`;

/** Runs in the page: each role's most used size by text length, and every size the role has. */
export const TYPE_SAMPLE = `(() => {
  const roles = { body: "p, li, td, dd", h1: "h1", h2: "h2", h3: "h3", small: "small, figcaption" };
${TEXT_RUNS}  const most = (map) => [...map.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  const add = (map, key, letters) => map.set(key, (map.get(key) ?? 0) + letters);
  // The most used size, then the most used leading and weight in it; a tie by the figure.
  const main = (styles) => {
    const sizes = new Map();
    for (const [key, letters] of styles) add(sizes, key.split("|")[0], letters);
    const size = most(sizes)[0];
    return most(new Map([...styles].filter(([key]) => key.split("|")[0] === size)))[0];
  };
  // Each element's styles by their letters: a paragraph around a small note is not small itself.
  const elements = new Map();
  for (const { el, style, letters } of textRuns(Object.values(roles).join(", "))) {
    if (el.closest("nav, footer")) continue;
    const size = Math.round(parseFloat(style.fontSize) * 10) / 10;
    const leading = style.lineHeight === "normal" ? 1.2 : Math.round((parseFloat(style.lineHeight) / parseFloat(style.fontSize)) * 100) / 100;
    if (!elements.has(el)) elements.set(el, new Map());
    add(elements.get(el), [size, leading, Number(style.fontWeight) || 400].join("|"), letters);
  }
  const out = {};
  for (const [role, selector] of Object.entries(roles)) {
    // The role's style from all its text; its sizes are its elements' own, not a word's in one.
    const styles = new Map();
    const sizes = new Set();
    for (const [el, its] of elements) {
      if (!el.matches(selector)) continue;
      for (const [key, letters] of its) add(styles, key, letters);
      sizes.add(Number(main(its).split("|")[0]));
    }
    if (!styles.size) continue;
    const [size, leading, weight] = main(styles).split("|").map(Number);
    const letters = new Map();
    for (const [key, count] of styles) add(letters, Number(key.split("|")[0]), count);
    const half = [...letters.values()].reduce((a, b) => a + b, 0) / 2;
    let seen = 0;
    const middle = [...letters].sort((a, b) => a[0] - b[0]).find(([, count]) => (seen += count) >= half)[0];
    out[role] = { size, middle, leading, weight, sizes: [...sizes].sort((a, b) => a - b) };
  }
  return out;
})()`;

/**
 * Whether the site's robots.txt lets a visitor with our agent read this path. A missing file
 * (4xx) allows; one that cannot be read (5xx, no answer) does not, as RFC 9309 says.
 */
export async function robotsAllow(
  url: URL,
  agent = VISITOR_AGENT,
  /** One robots.txt per origin for a run that checks many addresses (the guard). */
  cache?: Map<string, Promise<string | boolean>>,
): Promise<boolean> {
  let rules = cache?.get(url.origin);
  if (!rules) {
    rules = robotsRules(url, agent);
    cache?.set(url.origin, rules);
  }
  const found = await rules;
  // The path with its query: a rule may name one (`Disallow: /page?id=2`).
  return typeof found === "boolean" ? found : allowedByRobots(found, url.pathname + url.search);
}

/** The site's robots.txt, or true when it has none (4xx), or false when it cannot be read. */
async function robotsRules(url: URL, agent: string): Promise<string | boolean> {
  try {
    const { response } = await get(new URL("/robots.txt", url), AbortSignal.timeout(5000), agent);
    if (!response.ok) {
      response.stream.resume();
      return response.status >= 400 && response.status < 500;
    }
    // The first 500 KiB, as RFC 9309 asks a reader to parse at least.
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of response.stream) {
      const chunk = Buffer.isBuffer(c) ? c : Buffer.from(c);
      chunks.push(chunk);
      size += chunk.length;
      if (size >= 500 * 1024) {
        response.stream.destroy();
        break;
      }
    }
    return Buffer.concat(chunks)
      .subarray(0, 500 * 1024)
      .toString("utf8");
  } catch {
    return false;
  }
}

/** A request as the reader sees it, and what it may answer with. */
export interface LookRoute {
  request(): {
    url(): string;
    method(): string;
    isNavigationRequest(): boolean;
    /** Every header the browser sends, Cookie too. */
    allHeaders(): Promise<Record<string, string>>;
    postDataBuffer(): Buffer | null;
  };
  abort(): Promise<void>;
  continue(): Promise<void>;
  fulfill(response: {
    status: number;
    headers: Record<string, string>;
    body: Buffer;
  }): Promise<void>;
}

/** What the reader needs of a Playwright browser. */
export interface LookBrowser {
  newContext(options: object): Promise<LookContext>;
  close(): Promise<void>;
}
export interface LookContext {
  route(url: string, handler: (route: LookRoute) => void): Promise<void>;
  /** Playwright 1.48 and later: WebSockets are not covered by route (without it, nothing is read). */
  routeWebSocket?(url: RegExp, handler: (ws: { close(): Promise<void> }) => void): Promise<void>;
  newPage(): Promise<LookPage>;
}
export interface LookPage {
  emulateMedia(options: object): Promise<void>;
  goto(url: string, options: object): Promise<{ status(): number } | null>;
  waitForLoadState(state: string, options: object): Promise<void>;
  evaluate(script: string): Promise<unknown>;
  /** Where the page is now: its own script may have moved it. */
  url(): string;
  close(): Promise<void>;
}

/** The most a resource read for a look may be. */
export const RESOURCE_CAP = 8 * 1024 * 1024;
/** Headers that describe the connection, not the resource: not passed on. */
const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "content-length"]);

/** WebSockets closed, or no reading at all: an older Playwright cannot close them. */
async function closeSockets(context: LookContext): Promise<void> {
  if (!context.routeWebSocket)
    throw new Error("reading a look needs Playwright 1.48 or later, which can close WebSockets");
  await context.routeWebSocket(/.*/, (ws) => {
    void ws.close();
  });
}

/**
 * Every request of a site's page goes through the CLI's own guarded fetch (`get`): its address is
 * resolved once, checked to be public and connected to as resolved, on each redirect too, so the
 * browser never reaches a private address on its own. Only GET, only where robots.txt allows it,
 * and a page only on its own site. Service workers are blocked when the context is made, and
 * WebSockets are closed.
 */
export async function guardVisitor(
  context: LookContext,
  site: string,
  pictures: () => (bytes: number) => void = () => () => {},
): Promise<void> {
  const robots = new Map<string, Promise<string | boolean>>();
  await closeSockets(context);
  await context.route("**/*", (route) => {
    void (async () => {
      const picture = pictures();
      const request = route.request();
      let url: URL;
      try {
        url = new URL(request.url());
      } catch {
        return route.abort();
      }
      if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
      if (request.method() !== "GET" || (url.protocol !== "http:" && url.protocol !== "https:"))
        return route.abort();
      // A page that moves itself (a script, a meta refresh) stays on its own site, as a redirect
      // does in resolveAddress; a frame of another site is not needed for the look.
      if (request.isNavigationRequest() && !sameSiteAddress(url.href, site)) return route.abort();
      try {
        // No redirect is handed to the browser: its next hop might not come through here again. A
        // page's is resolved beforehand (resolveAddress); a file's (a stylesheet's, say) is
        // followed here. Every hop is fetched guarded, and only as robots.txt allows.
        const hops = request.isNavigationRequest() ? 0 : 3;
        const signal = AbortSignal.timeout(15000);
        const fetched = async (at: URL, left: number): Promise<Awaited<ReturnType<typeof get>>> => {
          if (!(await robotsAllow(at, VISITOR_AGENT, robots))) throw new Error("robots.txt");
          const got = await get(at, signal, VISITOR_AGENT, false, false);
          const { status, headers, stream } = got.response;
          if (status < 300 || status >= 400) return got;
          stream.destroy();
          const next = new URL(headers.get("location") ?? "", at);
          if (left === 0 || !headers.get("location") || !/^https?:$/u.test(next.protocol))
            throw new Error("a redirect");
          return fetched(next, left - 1);
        };
        const { response, url: end } = await fetched(url, hops);
        const isPicture =
          response.ok && /^image\//iu.test(response.headers.get("content-type") ?? "");
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of response.stream) {
          const chunk = Buffer.isBuffer(c) ? c : Buffer.from(c);
          size += chunk.length;
          if (size > RESOURCE_CAP) {
            response.stream.destroy();
            // Not shown to the page, and heavier than any picture that is.
            if (isPicture) picture(size);
            return route.abort();
          }
          chunks.push(chunk);
        }
        if (isPicture) picture(size);
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(response.stream.headers))
          if (value !== undefined && !HOP.has(name))
            headers[name] = Array.isArray(value) ? value.join(", ") : value;
        // Fetched without the page's origin, so a host that names origins may have named none: a
        // public file, read with no sign-in, is the page's to use (a stylesheet, a font).
        headers["access-control-allow-origin"] ??= "*";
        let body = Buffer.concat(chunks);
        // A stylesheet moved to another folder that imports by a relative name is itself imported
        // from there (through here again), so what it names is found. Any other is passed on as it
        // is: its bytes may be checked (an integrity attribute).
        if (
          /^text\/css\b/iu.test(headers["content-type"] ?? "") &&
          new URL(".", end).href !== new URL(".", url).href &&
          /@import\s*(?:url\(\s*)?["']?(?!["'\s]|https?:|\/\/|data:)/iu.test(body.toString("utf8"))
        )
          body = Buffer.from(`@import url("${end.href}");`);
        return route.fulfill({ status: response.status, headers, body });
      } catch {
        return route.abort();
      }
    })().catch(() => {});
  });
}

/** Every request of the made app's page to its own server only. */
export async function guardOrigin(
  context: LookContext,
  origin: string,
  pictures: () => (bytes: number) => void = () => () => {},
): Promise<void> {
  await closeSockets(context);
  await context.route("**/*", (route) => {
    void (async () => {
      const picture = pictures();
      let url: URL | undefined;
      try {
        url = new URL(route.request().url());
      } catch {}
      if (url && (url.protocol === "data:" || url.protocol === "blob:")) return route.continue();
      if (!url || url.origin !== origin) return route.abort();
      // Fetched here with no redirect followed (a redirect is not handed to the browser at all),
      // read only up to the cap.
      const request = route.request();
      const body = request.postDataBuffer();
      const response = await fetch(url, {
        method: request.method(),
        headers: await request.allHeaders(),
        ...(body ? { body } : {}),
        redirect: "manual",
        signal: AbortSignal.timeout(15000),
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        return route.abort();
      }
      const isPicture =
        response.ok && /^image\//iu.test(response.headers.get("content-type") ?? "");
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of response.body ?? []) {
        size += chunk.length;
        if (size > RESOURCE_CAP) {
          // Not shown to the page, and heavier than any picture that is.
          if (isPicture) picture(size);
          await response.body?.cancel().catch(() => {});
          return route.abort();
        }
        chunks.push(Buffer.from(chunk));
      }
      if (isPicture) picture(size);
      const headers: Record<string, string> = {};
      response.headers.forEach((value, name) => {
        if (!HOP.has(name) && name !== "content-encoding" && name !== "set-cookie")
          headers[name] = value;
      });
      // Each cookie on a line of its own, as Playwright takes several.
      const cookies = response.headers.getSetCookie();
      if (cookies.length) headers["set-cookie"] = cookies.join("\n");
      return route.fulfill({ status: response.status, headers, body: Buffer.concat(chunks) });
    })().catch(() => route.abort().catch(() => {}));
  });
}

/**
 * Where a page of a site ends up, its redirects followed here at most three times: each hop
 * through the guarded fetch, on the same site, and allowed by robots.txt. Undefined when one is
 * not, so the page is not read.
 */
export async function resolveAddress(start: URL): Promise<URL | undefined> {
  let at = start;
  for (let hop = 0; hop <= 3; hop++) {
    if (!(await robotsAllow(at))) return undefined;
    const { response } = await get(at, AbortSignal.timeout(15000), VISITOR_AGENT, false, false);
    // Only the status and the next address are needed: the body is not read.
    response.stream.destroy();
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) return at;
    const next = new URL(location, at);
    if (!["http:", "https:"].includes(next.protocol) || !sameSiteAddress(next.href, start.href))
      return undefined;
    at = next;
  }
  return undefined;
}

/** The longest one page is read: both loads and their waits, and a little for the samples. */
const PAGE_LIMIT = 45000;

type PageRead = Omit<PageLook, "path" | "type"> & { type?: TypeSheet };

/**
 * A page's look in light and dark (dark by the system setting, else by the usual class switch);
 * with `type`, its type per role as well. Bounded as a whole: a script that never yields would
 * hold a sample for ever. The caller closes the page.
 */
export async function readPageLook(
  page: LookPage,
  href: string,
  options: { type: boolean; limit?: number },
): Promise<PageRead> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("the page took too long")),
      options.limit ?? PAGE_LIMIT,
    );
  });
  try {
    return await Promise.race([samplePage(page, href, options.type), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The same page on a phone, read once more in a context of its own (PHONE). Bounded as above, its opening too. */
async function readPhone(open: () => Promise<LookPage>, href: string): Promise<PhoneSheet> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("the page took too long")), PAGE_LIMIT);
  });
  const opened = open();
  const read = async () => {
    const page = await opened;
    const response = await page.goto(href, { timeout: 15000, waitUntil: "domcontentloaded" });
    const status = response?.status() ?? 0;
    if (status >= 400) throw new Error(`the page answered ${status}`);
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    const value = await page.evaluate(PHONE_SAMPLE);
    if (!samePage(page.url(), href)) throw new Error("the page moved to another address");
    return value as PhoneSheet;
  };
  try {
    return await Promise.race([read(), late]);
  } finally {
    clearTimeout(timer);
    opened.then((page) => page.close()).catch(() => {});
  }
}

/** A phone as the browser shows one: touch, and a page with no word for phones laid out wide. */
const PHONE = {
  viewport: { width: 390, height: 844 },
  screen: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};

/**
 * Whether an address is the page asked for: the same site, path and query (a fragment, a closing
 * slash or an index file aside: many sites send `/` to `/index.html`), so a sign-in page, another record or the browser's error page is never measured
 * under this page's name.
 */
const samePage = (now: string, asked: string) =>
  sameSiteAddress(now, asked) && pageKey(now) === pageKey(asked);

/** Whether two looks differ in a colour: what a dark mode changes (a slideshow moves the rest). */
const recolored = (a: Look, b: Look) =>
  (["background", "foreground", "primary", "link", "card", "border"] as const).some(
    (key) => a[key] !== b[key],
  );

async function samplePage(page: LookPage, href: string, withType: boolean): Promise<PageRead> {
  const sample = async (script: string) => {
    const value = await page.evaluate(script);
    if (!samePage(page.url(), href)) throw new Error("the page moved to another address");
    return value;
  };
  const read = async (colorScheme: "light" | "dark") => {
    await page.emulateMedia({ colorScheme });
    // An error page is not the page: nothing of it is measured.
    const response = await page.goto(href, { timeout: 15000, waitUntil: "domcontentloaded" });
    const status = response?.status() ?? 0;
    if (status >= 400) throw new Error(`the page answered ${status}`);
    await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
    return (await sample(LOOK_SAMPLE)) as Look;
  };
  const light = await read("light");
  const type = withType ? ((await sample(TYPE_SAMPLE)) as TypeSheet) : undefined;
  const colors = withType ? ((await sample(COLOR_SAMPLE)) as ColorSheet) : undefined;
  const first = withType ? ((await sample(FIRST_SAMPLE)) as PageLook["first"]) : undefined;
  const marked = withType ? await sample(BLOCK_SAMPLE) : undefined;
  let dark: Look | undefined = await read("dark");
  if (dark.background === light.background) {
    await page.evaluate(DARK_CLASS);
    const switched = (await sample(LOOK_SAMPLE)) as Look;
    // The class switch where it changes the page; else what the system setting changed, if anything.
    if (switched.background !== light.background || !recolored(dark, light)) dark = switched;
    if (!recolored(dark, light)) dark = undefined;
  }
  // Still in the dark mode just read.
  const darkColors = withType && dark ? ((await sample(COLOR_SAMPLE)) as ColorSheet) : undefined;
  return {
    light,
    ...(dark ? { dark } : {}),
    ...(type ? { type } : {}),
    ...(colors ? { colors } : {}),
    ...(first ? { first } : {}),
    ...(typeof marked === "string" ? blockLooks(marked) : {}),
    ...(darkColors ? { darkColors } : {}),
  };
}

/**
 * Reads each page in one browser context. `visitor`: a site on the web, every request through the
 * guarded fetch; otherwise the made app, its requests kept to its own server. A page that fails,
 * or whose address would leave `base`, is left out with its reason; the rest are read.
 */
export async function readLooks(
  browser: LookBrowser,
  base: string,
  pages: { path: string; address: string }[],
  visitor: boolean,
  /** Where a site's page ends up (a test's own); the guarded resolution otherwise. */
  resolve: (url: URL) => Promise<URL | undefined> = resolveAddress,
): Promise<{ looks: PageLook[]; failed: { path: string; reason: string }[] }> {
  const origin = new URL(base).origin;
  const own = { ...(visitor ? { userAgent: VISITOR_AGENT } : {}), serviceWorkers: "block" };
  const context = await browser.newContext({ ...own, viewport: { width: 1280, height: 900 } });
  // Each picture counts for the page that was open when it was asked for.
  let weighed = { heaviest: 0 };
  const pictures = () => {
    const own = weighed;
    return (bytes: number) => {
      own.heaviest = Math.max(own.heaviest, bytes);
    };
  };
  // Pages that failed and have not closed: one may still ask for pictures in the next one's time.
  let open = 0;
  if (visitor) await guardVisitor(context, base, pictures);
  else await guardOrigin(context, origin, pictures);
  const openPhone = async () => {
    const phone = await browser.newContext({ ...own, ...PHONE });
    if (visitor) await guardVisitor(phone, base);
    else await guardOrigin(phone, origin);
    return phone;
  };
  let phone: ReturnType<typeof openPhone> | undefined;
  const onPhone = async () => {
    phone ??= openPhone();
    return (await phone).newPage();
  };
  const looks: PageLook[] = [];
  const failed: { path: string; reason: string }[] = [];
  for (const { path, address } of pages) {
    let page: LookPage | undefined;
    try {
      const url = new URL(address, base);
      // The app's own server only; a site's pages anywhere on the same site (http or https, www).
      if (visitor ? !sameSiteAddress(url.href, base) : url.origin !== origin) {
        failed.push({ path, reason: "another address" });
        continue;
      }
      // A site's page is read where its redirects lead, each checked; the app's as it is.
      const target = visitor ? await resolve(url) : url;
      if (!target) {
        failed.push({ path, reason: "a redirect or robots.txt" });
        continue;
      }
      if (!samePage(target.href, url.href)) {
        failed.push({ path, reason: "a redirect to another page" });
        continue;
      }
      // A page of its own each time: one that hangs or moves itself does not spoil the next.
      page = await context.newPage();
      weighed = { heaviest: 0 };
      const alone = !open;
      const read = await readPageLook(page, target.href, { type: true });
      const { heaviest } = weighed;
      const look: PageLook = {
        path,
        ...read,
        type: read.type ?? {},
        ...(heaviest && alone ? { heaviest } : {}),
      };
      looks.push(look);
      // Its look stands when the phone's reading fails, which is said beside it.
      look.phone = await readPhone(onPhone, target.href);
    } catch (error) {
      failed.push({ path, reason: (error as Error).message.split("\n")[0] ?? "" });
      // Waited for a moment only: a page that hangs may not close before its browser does.
      open++;
      const closed = Promise.resolve(page?.close()).then(
        () => {
          open--;
        },
        () => {},
      );
      await Promise.race([closed, sleep(2000)]);
      page = undefined;
    } finally {
      page?.close().catch(() => {});
    }
  }
  return { looks, failed };
}
