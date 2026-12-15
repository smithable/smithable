// `smithable theme --from <url>`: a theme from a site (from session C's scripts/theme-from.mjs).
// A browser opens the page, its computed styles give the background, text, primary (the most
// colorful filled button), cards, corners and font in light and dark; they become a theme file,
// the other tokens derived as core derives them, made readable where they are not, and added
// through the addTheme operation. Deterministic, no model. A theme has no layout: it copies how
// a site looks, never how it is built.
import { lookup } from "node:dns/promises";
import { contrast, gamutMap, hexOf, hexToRgb, parseTheme, rgbToOklch } from "@smithable/core";
import { isPrivate } from "./from-page.js";
import type { Io } from "./io.js";
import {
  guardVisitor,
  type Look,
  type LookBrowser,
  readPageLook,
  resolveAddress,
  robotsAllow,
  VISITOR_AGENT,
} from "./site-look.js";

export type { Look } from "./site-look.js";

/** The fonts a theme may name, and which families each stands in for. */
const FONT_MATCHES: [string, RegExp][] = [
  // A hosted font by its own name first ("DM Sans Variable" too), so a site in DM Sans keeps it.
  ["DM Sans", /^dm sans/i],
  ["Outfit", /^outfit|urbanist|plus jakarta|jost|sora/i],
  ["Fraunces", /^fraunces/i],
  ["Source Serif 4", /^source serif/i],
  ["Archivo Narrow", /^archivo narrow/i],
  [
    "Nunito Sans",
    /nunito|quicksand|varela|comfortaa|poppins|rubik|mulish|manrope|dm sans|lexend|rounded/i,
  ],
  [
    "Source Sans 3",
    /source sans|open sans|lato|segoe|fira|pt sans|noto sans|roboto|helvetica|arial|work sans/i,
  ],
  ["Inter", /inter|ui-sans-serif|system-ui|-apple-system|sf pro|geist|ibm plex|montserrat/i],
];

export const matchSiteFont = (name: string | null | undefined) =>
  FONT_MATCHES.find(([, pattern]) => name && pattern.test(name))?.[0];

const L = (hex: string) => rgbToOklch(hexToRgb(hex));
const isDark = (hex: string) => L(hex)[0] < 0.5;

/** Lightness moved until the color reaches `ratio` against `on`, its hue and chroma kept. */
function untilReadable(hex: string, on: string, ratio: number): string {
  let [l, c, h] = L(hex);
  const step = L(on)[0] > 0.5 ? -0.02 : 0.02;
  for (let i = 0; i < 50 && contrast(hexOf(gamutMap([l, c, h])), on) < ratio; i++) l += step;
  return hexOf(gamutMap([l, c, h]));
}

type Mode = {
  background: string;
  foreground: string;
  primary: string;
  card?: string;
  border?: string;
};

/**
 * A theme file from a site's look in light and dark: the gaps filled (a dark mode derived when
 * the site has none, a light one when it is dark by default), the unreadable made readable, the
 * font matched to the nearest hosted one. Pure, so it is tested without a browser.
 */
export function themeFromLook(
  url: string,
  name: string,
  light: Look,
  dark: Look | undefined,
  today: string,
): { text: string; notes: string[] } {
  const notes: string[] = [];
  let base: Look | undefined = light;
  let other = dark;
  if (isDark(light.background)) {
    notes.push(
      "The site is dark by default; its colors are the dark mode, the light mode is derived.",
    );
    [base, other] = [undefined, light];
  }
  const primary = base?.primary ?? base?.link ?? other?.primary ?? other?.link;
  if (!primary) notes.push("No colored button or link found; the primary is a neutral blue.");
  const darkRead =
    other && isDark(other.background) && other.background !== base?.background ? other : undefined;
  let darkMode: Mode | undefined = darkRead
    ? {
        background: darkRead.background,
        foreground: darkRead.foreground ?? "#f0f0f0",
        primary: darkRead.primary ?? darkRead.link ?? primary ?? "#8ab4f8",
      }
    : undefined;
  let lightMode: Mode;
  if (base) {
    lightMode = {
      background: base.background,
      foreground: base.foreground ?? "#1a1a1a",
      primary: primary ?? "#2563eb",
    };
  } else {
    const [, c, h] = L((darkMode as Mode).primary);
    lightMode = {
      background: hexOf(gamutMap([0.985, Math.min(c, 0.01), h])),
      foreground: hexOf(gamutMap([0.2, Math.min(c, 0.02), h])),
      primary: (darkMode as Mode).primary,
    };
  }
  if (!darkMode) {
    const [, c, h] = L(lightMode.primary);
    const background = hexOf(gamutMap([0.18, Math.min(c, 0.02), h]));
    darkMode = {
      background,
      foreground: hexOf(gamutMap([0.94, Math.min(c, 0.01), h])),
      primary: untilReadable(hexOf(gamutMap([0.72, Math.min(c, 0.16), h])), background, 4.5),
    };
    if (base) notes.push("The site has no dark mode; it is derived from the light colors.");
  }
  // The primary is also the focus ring: it stands out from the page (3:1), and text reads (4.5:1).
  for (const mode of [lightMode, darkMode])
    mode.primary = untilReadable(mode.primary, mode.background, 3);
  const read = { light: lightMode.foreground, dark: darkMode.foreground };
  if (base?.card && base.card !== base.background) lightMode.card = base.card;
  if (base?.border) lightMode.border = base.border;
  const source = base ?? (other as Look);
  if (source.radius == null) notes.push("No buttons, cards or fields to read corners from; 8px.");
  const family = source.bodyFont;
  const font = matchSiteFont(family);
  // Headings in another font of their own, such as Fraunces over a sans body, keep it.
  const heading = matchSiteFont(source.headingFont);
  const headingFont = heading && heading !== (font ?? "Inter") ? heading : undefined;
  if (!font && family)
    notes.push(
      `The site's font "${family}" has no near match among the hosted fonts; using Inter.`,
    );
  const colors = (mode: Mode) =>
    Object.entries(mode)
      .map(([k, v]) => `  ${k}: "${v}"`)
      .join("\n");
  // The text as read where it is readable enough, and more contrast where the tokens derived
  // from it (muted, secondary) would not read otherwise.
  let text = "";
  for (const ratio of [4.5, 6, 7.5, 10, 13]) {
    lightMode.foreground = untilReadable(read.light, lightMode.background, ratio);
    darkMode.foreground = untilReadable(read.dark, darkMode.background, ratio);
    text = file();
    if (parseTheme({ path: `themes/${name}.yml`, text }).theme) break;
  }
  return { text, notes };

  function file() {
    const cleanUrl = url.replace(/[\n#]/g, "");
    const cleanFamily = family?.replace(/[\n#]/g, "");
    const cleanHeading = source.headingFont?.replace(/[\n#]/g, "");
    return `# From ${cleanUrl}, read ${today} by smithable theme --from.
smithableTheme: 0.1
name: ${name}
${
  headingFont
    ? `fonts:
  body: ${font ?? "Inter"}                # the site's: ${cleanFamily ?? "unknown"}
  heading: ${headingFont}             # the site's: ${cleanHeading}`
    : `font: ${font ?? "Inter"}                  # the site's: ${cleanFamily ?? "unknown"}${cleanHeading && cleanHeading !== cleanFamily ? `, headings ${cleanHeading}` : ""}`
}
radius: ${source.radius ?? 8}px
shadow: ${source.shadowShare > 0.5 ? "soft" : "none"}
light:
${colors(lightMode)}
dark:
${colors(darkMode as Mode)}
`;
  }
}

/** `smithable theme --from <url> [--name x] [--use]`: reads the site and adds its theme. */
export async function themeFrom(
  dir: string,
  io: Io,
  address: string,
  options: { name?: string; use?: boolean },
): Promise<number> {
  let url: URL;
  try {
    url = new URL(address);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
  } catch {
    io.err(`"${address}" is not a web address; it starts with https://.\n`);
    return 2;
  }
  try {
    const addrs = await lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true, verbatim: true });
    if (addrs.length === 0 || addrs.some((a) => isPrivate(a.address))) throw new Error();
  } catch {
    io.err(`"${url.hostname}" is a private or unreachable address.\n`);
    return 2;
  }
  const name =
    options.name ??
    url.hostname
      .replace(/^www\./, "")
      .replace(/\.[a-z]+$/, "")
      .replace(/[^a-z0-9]+/g, "-");
  if (!(await robotsAllow(url))) {
    io.err(`${url.hostname}'s robots.txt asks not to read ${url.pathname}.\n`);
    return 1;
  }
  // A browser is needed to see the page as it looks: Playwright, when it is installed.
  let chromium: { launch(): Promise<LookBrowser> };
  try {
    ({ chromium } = (await import("playwright")) as unknown as { chromium: typeof chromium });
  } catch {
    io.err(
      "Reading a site's look needs Playwright: npm install -g playwright && npx playwright install chromium\n",
    );
    return 1;
  }
  const browser = await chromium.launch();
  let light: Look;
  let dark: Look | undefined;
  try {
    const context = await browser.newContext({
      userAgent: VISITOR_AGENT,
      serviceWorkers: "block",
      viewport: { width: 1280, height: 900 },
    });
    await guardVisitor(context, url.href);
    // The guard hands no redirect to the browser: the page is opened where its redirects lead.
    const target = await resolveAddress(url);
    if (!target) throw new Error("a redirect leaves the site, or robots.txt asks not to read it");
    const read = await readPageLook(await context.newPage(), target.href, { type: false });
    light = read.light;
    dark = read.dark;
  } catch (error) {
    io.err(`${url.href} could not be read (${(error as Error).message.split("\n")[0]}).\n`);
    return 1;
  } finally {
    await browser.close();
  }
  const { text, notes } = themeFromLook(
    url.href,
    name,
    light,
    dark,
    new Date().toISOString().slice(0, 10),
  );
  for (const note of notes) io.out(`${note}\n`);
  const checked = parseTheme({ path: `themes/${name}.yml`, text });
  if (!checked.theme) {
    io.err(`${text}\nThe theme read from the site does not pass the checks.\n`);
    return 1;
  }
  const { runOperation } = await import("./op.js");
  return runOperation(
    dir,
    io,
    "addTheme",
    { name, text, ...(options.use ? { use: true } : {}) },
    { yes: false },
  );
}
