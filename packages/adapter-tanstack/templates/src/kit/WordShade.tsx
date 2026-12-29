// Smithable app kit: the soft shade under white words on a picture. It lies under the words alone,
// and only as dark as the picture behind them asks for: on a dark picture there is none.
import { useEffect, useRef, useState } from "react";

/** How light the picture may be behind white words: 4.5 to 1 (WCAG AA), with a little to spare. */
const LIGHTEST = 0.17;
/** The shade that is enough on a white picture: before the picture is read, and over a film. */
const FULL = 0.58;

/** A color's light, 0 to 1 (WCAG's relative luminance), each channel 0 to 255. */
const CHANNEL = Array.from({ length: 256 }, (_, v) =>
  v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
);
const light = (r: number, g: number, b: number) =>
  0.2126 * (CHANNEL[r] ?? 1) + 0.7152 * (CHANNEL[g] ?? 1) + 0.0722 * (CHANNEL[b] ?? 1);

/** How dark the shade must be for white words over these pixels (red, green, blue, alpha), 0 for none. */
export function shadeFor(pixels: ArrayLike<number>): number {
  let most = 0;
  let at = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const its = light(pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0);
    if (its > most) {
      most = its;
      at = i;
    }
  }
  const color = [pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0];
  for (let shade = 0; shade < FULL; shade += 0.02) {
    const [r = 0, g = 0, b = 0] = color.map((v) => Math.ceil(v * (1 - shade)));
    if (light(r, g, b) <= LIGHTEST) return shade;
  }
  return FULL;
}

/**
 * Whether a picture's file says in its own header that it is one still frame: a jpeg, and a webp,
 * png or avif with no mark of an animation. What may move (a gif, an svg) or is not known is not.
 */
export function isStill(bytes: Uint8Array): boolean {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at: number, end = at + 4) => String.fromCharCode(...bytes.subarray(at, end));
  if (text(0, 3) === "\xff\xd8\xff") return true;
  if (text(0) === "RIFF" && text(8) === "WEBP")
    return /^VP8[ L]$/.test(text(12)) || (text(12) === "VP8X" && ((bytes[20] ?? 2) & 2) === 0);
  if (text(1) === "PNG\r")
    for (let at = 8; at + 8 <= bytes.length; at += 12 + view.getUint32(at)) {
      if (text(at + 4) === "acTL") return false;
      if (text(at + 4) === "IDAT") return true;
    }
  if (text(4) !== "ftyp" || view.getUint32(0) > Math.min(bytes.length, 1024)) return false;
  const brands: string[] = text(8, view.getUint32(0)).match(/.{4}/gs) ?? [];
  return brands.includes("avif") && !brands.includes("avis");
}

/**
 * Whether an address always gives the same file, so that the one read is the one shown: a picture of
 * the app's own with its content's tag (?v=), or a stored one by its id and width (server.mjs).
 */
export const isKept = (src: string, origin: string) =>
  src.startsWith(`${origin}/`) &&
  /^[^?#]*\/(images\/[^?#]+\?v=[0-9a-f]{16}|media\/m_[0-9a-z]{26}\/w\d+\.webp)$/.test(src);

/**
 * For each picture's address the picture itself, or false for one that may move, from the file the
 * browser has already loaded. By itself, as the one on the page tells its size by the screen's.
 */
type Still = HTMLImageElement | false;
const STILL = new Map<string, Still | Promise<Still>>();
async function readStill(src: string): Promise<Still> {
  if (!isKept(src, window.location.origin)) return false;
  try {
    const file = await fetch(src, { cache: "force-cache" });
    // One that depends on how it is asked for can be another file for the picture itself.
    const varies = (file.headers.get("vary") ?? "").toLowerCase().split(/[\s,]+/);
    if (file.redirected || varies.some((by) => by && by !== "accept-encoding" && by !== "origin"))
      return false;
    const still = file.ok && isStill(new Uint8Array(await file.arrayBuffer())) && new Image();
    if (!still) return false;
    still.src = src;
    await still.decode();
    return still;
  } catch {
    return false;
  }
}

/** How dark the shade must be for the words of an element, as the picture is cropped to its place. */
function needed(words: Element, picture: HTMLImageElement, file: HTMLImageElement): number {
  const around = picture.offsetParent as HTMLElement | null;
  const place = around?.getBoundingClientRect();
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  // Also while they lean back together as the page scrolls on (styles.css, --hero-recede).
  if (!around || !place || !context || Math.abs(place.width - around.offsetWidth) > 1) return FULL;
  // Lively motion lets the words rise 6rem as the page scrolls on (--hero-leave): from their place
  // at rest, all of that way counts. A picture that leans back (--hero-recede) takes them with it.
  const risen = Number.parseFloat(getComputedStyle(words).translate.split(" ")[1] ?? "") || 0;
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  // The picture's place without the motion it may be in; it covers it (object-fit).
  const [width, height] = [picture.offsetWidth, picture.offsetHeight];
  const way = words.getAnimations().length ? Math.ceil(6 * rem) : 0;
  const scale = Math.max(width / file.naturalWidth, height / file.naturalHeight);
  const [drawnWidth, drawnHeight] = [file.naturalWidth * scale, file.naturalHeight * scale];
  const { filter, objectPosition } = getComputedStyle(picture);
  // The theme's tone can make a picture lighter (--picture-filter); not every browser draws it here.
  if (filter !== "none" && !("filter" in context)) return FULL;
  const position = objectPosition.split(" ");
  // Only shares of the room left are reckoned with; any other place gets what a white picture needs.
  if (position.length !== 2 || !position.every((part) => /^[\d.]+%$/.test(part))) return FULL;
  const [x = 0.5, y = 0.5] = position.map((part) => Number.parseFloat(part) / 100);
  const head = place.top + picture.offsetTop;
  const left = place.left + picture.offsetLeft + (width - drawnWidth) * x;
  const top = head + (height - drawnHeight) * y;
  let shade = 0;
  // Read by the file's own pixels and one more on each side: no screen shows a lighter one, however
  // sharp it is or large the picture. One far larger than its place would take too long.
  if (scale < 0.25) return FULL;
  const span = (from: number, to: number, size: number) => {
    const [first, last] = [Math.floor(from / scale) - 1, Math.ceil(to / scale) + 1];
    // Past the picture's edge only where the words are.
    return [
      from > -0.5 ? Math.max(0, first) : first,
      to < size * scale + 0.5 ? Math.min(size, last) : last,
    ] as const;
  };
  const texts = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    // A filled button has a ground of its own.
    if (texts.currentNode.parentElement?.closest("[data-filled]")) continue;
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    // A button's white outline counts too.
    const button = texts.currentNode.parentElement?.closest("[data-part='second-button']");
    for (const line of (button ?? range).getClientRects()) {
      if (line.width <= 1) continue;
      // Two pixels more on each side, for the letters' own reach; the way up ends with the picture.
      const rest = line.top - risen;
      const up = Math.min(way, Math.max(0, rest - head - 2));
      const [x0, x1] = span(line.left - 2 - left, line.right + 2 - left, file.naturalWidth);
      const [y0, y1] = span(rest - 2 - up - top, rest + line.height + 2 - top, file.naturalHeight);
      const [w, h] = [x1 - x0, y1 - y0];
      Object.assign(context.canvas, { width: w, height: h });
      // Where the picture is clear, or ends, the page may be white.
      context.fillStyle = "white";
      context.fillRect(0, 0, w, h);
      context.filter = filter;
      context.drawImage(file, -x0, -y0);
      shade = Math.max(shade, shadeFor(context.getImageData(0, 0, w, h).data));
      if (shade >= FULL - 0.02) return shade;
    }
  }
  return shade;
}

/**
 * The shade under the words of the element it stands in, a hero's over its picture: it goes softly
 * out into the picture, further on a wide screen, or it would look like a box on a light one. It
 * reaches two and a half times its blur past the words, so that it is whole under them. It is measured again when the words or the picture change. Over a film, and a
 * picture that may move, it stays as dark as a white one needs: a canvas sees the first frame alone.
 */
export function WordShade({ film }: { film?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [{ shade, darker }, set] = useState({ shade: FULL, darker: false });
  // Each time it is drawn: other words can take another place in a block that keeps its size.
  useEffect(() => {
    const setShade = (next: number) =>
      set((was) => (was.shade === next ? was : { shade: next, darker: next > was.shade }));
    const words = ref.current?.parentElement;
    const hero = words?.closest("[data-hero]");
    const picture = hero?.querySelector<HTMLImageElement>("img.object-cover");
    if (film || !words || !picture) return setShade(FULL);
    let here = true;
    const measure = async () => {
      // Not seen above the picture: whole, for when the words are over it again.
      if (hero?.hasAttribute("data-above")) return setShade(FULL);
      // Another one on its way may be painted bit by bit.
      if (!picture.complete) return setShade(FULL);
      const src = picture.currentSrc;
      // One that did not come leaves the page's own ground, which may be white.
      if (!picture.naturalWidth) return setShade(FULL);
      // Lively motion lets it settle once from a little larger (--hero-motion).
      const settling = picture
        .getAnimations()
        .filter((motion) => motion.timeline === document.timeline)
        .map((motion) => motion.finished);
      if (settling.length || !STILL.has(src) || STILL.get(src) instanceof Promise) setShade(FULL);
      if (!STILL.has(src)) {
        const read = readStill(src);
        STILL.set(src, read);
        read.then((still) => STILL.set(src, still));
      }
      const still = await STILL.get(src);
      await Promise.allSettled(settling);
      // Another picture has come meanwhile, or the hero is drawn anew: that one is measured itself.
      if (!here || !picture.complete || picture.currentSrc !== src) return;
      if (hero?.hasAttribute("data-above")) return;
      if (!still) return setShade(FULL);
      try {
        setShade(needed(words, picture, still));
      } catch {
        // A picture of another site's is not read: enough for any.
        setShade(FULL);
      }
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(words);
    sizes.observe(picture);
    for (const end of ["load", "error"]) picture.addEventListener(end, measure);
    // A font that comes late moves the lines, in a block that may keep its size.
    document.fonts.addEventListener("loadingdone", measure);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    motion.addEventListener("change", measure);
    // Light and dark mode can tone the picture differently.
    const mode = new MutationObserver(measure);
    mode.observe(document.documentElement, { attributeFilter: ["data-appearance"] });
    mode.observe(picture, { attributeFilter: ["src", "srcset"] });
    // The words have been given another place over it (HeroPlace.tsx).
    if (hero) mode.observe(hero, { attributeFilter: ["style", "data-above"] });
    return () => {
      here = false;
      document.fonts.removeEventListener("loadingdone", measure);
      motion.removeEventListener("change", measure);
      mode.disconnect();
      sizes.disconnect();
      for (const end of ["load", "error"]) picture.removeEventListener(end, measure);
    };
  });
  return (
    <div
      ref={ref}
      aria-hidden
      data-part="word-shade"
      className="pointer-events-none absolute -inset-10 -z-10 rounded-[2.5rem] bg-black blur-[1rem] lg:-inset-32 lg:rounded-[8rem] lg:blur-[3rem] transition-opacity duration-(--motion-slow)"
      // At once where the words need it, slowly where they no longer do.
      style={{ opacity: shade, transitionDuration: darker ? "0s" : undefined }}
    />
  );
}
