// Smithable app kit: where the words of a hero stand when its look leaves its height to the kit.
// On a wide screen they stand over the picture with the title high in it (styles.css, [data-placed]);
// where they do not fit there whole, and on a narrow screen, they stand on the page above it. So
// they do in the HTML as it is sent, which is what a visitor without scripts keeps.
import { ScriptOnce } from "@tanstack/react-router";
import { useLayoutEffect, useRef } from "react";

/**
 * Places a hero's words: --hero-top, how far down they start, or data-above when they do not fit.
 * They are as wide and as high in both places, so the answer never depends on the one before it.
 * It runs from the page's own HTML too, before the first paint: it can use nothing outside itself.
 */
export function placeHero(hero: HTMLElement) {
  const words = hero.querySelector<HTMLElement>('[data-part="hero-text"]');
  const title = words?.querySelector("h1");
  if (!words || !title) return;
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const landing = hero.closest('[data-header="over"]');
  const first = landing?.querySelector("[data-hero]") === hero;
  const bar = first
    ? (landing.querySelector<HTMLElement>('[data-part="header"]')?.offsetHeight ?? 0)
    : 0;
  const shortcuts = hero.hasAttribute("data-shortcuts");
  const size = words.offsetHeight;
  const most = Number.parseFloat(getComputedStyle(hero).getPropertyValue("--hero-most"));
  const lead = title.getBoundingClientRect().top - words.getBoundingClientRect().top;
  const line = title.querySelector("img")
    ? title.offsetHeight
    : Number.parseFloat(getComputedStyle(title).lineHeight) || title.offsetHeight;
  // A cover is as high as its words with their room, and a photo as high as it may be; a cover of
  // few words so much higher that its title is high enough in it.
  const own = Math.max(size + (shortcuts ? 17 : 16) * rem, bar + (2 * rem + lead + line) / 0.4 + 1);
  const height = hero.dataset.layout === "cover" ? Math.min(most, own) : most;
  // The title's first line whole between a tenth and four tenths of what shows below the header;
  // under the words, room for the picture's marks, its film's button, the arrow or the shortcuts.
  const seen = height - bar;
  const from = bar + Math.max(2 * rem, 0.1 * seen - lead);
  const to = Math.min(bar + 0.4 * seen - lead - line, height - (shortcuts ? 7 : 4) * rem - size);
  // In the middle, as it was: a little higher with an arrow or shortcuts under them.
  const under = shortcuts ? 3 : hero.querySelector(':scope > [data-part="cue"]') ? 5.75 : 0;
  const middle = (height - size - under * rem) / 2;
  const narrow = !window.matchMedia("(width >= 64rem)").matches;
  hero.toggleAttribute("data-above", narrow || from > to);
  hero.style.setProperty("--hero-top", `${Math.max(from, Math.min(to, middle))}px`);
  hero.style.setProperty("--hero-height", `${height}px`);
}

/** Keeps the words of the hero it is given to in their place, before each paint. */
export function useHeroPlace(placed: boolean, layout: string, shortcuts: boolean, arrow: boolean) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const hero = ref.current;
    const words = hero?.querySelector('[data-part="hero-text"]');
    if (!placed || !hero || !words) return;
    const place = () => placeHero(hero);
    place();
    const sizes = new ResizeObserver(place);
    sizes.observe(words);
    const bar = hero.closest('[data-header="over"]')?.querySelector('[data-part="header"]');
    if (bar) sizes.observe(bar);
    window.addEventListener("resize", place);
    return () => {
      sizes.disconnect();
      window.removeEventListener("resize", place);
      hero.removeAttribute("data-above");
      hero.style.removeProperty("--hero-top");
      hero.style.removeProperty("--hero-height");
    };
  }, [placed, layout, shortcuts, arrow]);
  return ref;
}

/** The hero's last child: places its words as the page's HTML is read. */
export function PlaceFirst() {
  const script = `(${placeHero})(document.currentScript.parentElement)`;
  return <ScriptOnce>{script}</ScriptOnce>;
}
