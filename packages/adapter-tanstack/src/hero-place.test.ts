import { afterEach, expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

// The place is worked out without React and the router, which the engine does not depend on.
vi.mock("react", () => ({}));
vi.mock("react/jsx-dev-runtime", () => ({}));
vi.mock("@tanstack/react-router", () => ({}));

afterEach(() => vi.unstubAllGlobals());

const kit = (path: string) => {
  const text = TEMPLATES[path];
  if (!text) throw new Error(`no template ${path}`);
  return text;
};

type Hero = {
  window: [number, number];
  /** The words' height, with the title's top in them and its lines' height. */
  words: number;
  lead?: number;
  line?: number;
  bar?: number;
  layout?: "photo" | "cover";
  shortcuts?: boolean;
  cue?: boolean;
};

/** What the kit sets on a hero of these measures. */
async function placed(hero: Hero) {
  const { placeHero } = (await import(`${"../templates/src/kit"}/HeroPlace.tsx`)) as {
    placeHero(hero: unknown): void;
  };
  const { window: size, words, lead = 0, line = 75, bar = 0, layout = "photo" } = hero;
  const [width, height] = size;
  const most = Math.min(0.56 * width, 0.8 * height - 57.6);
  const title = {
    getBoundingClientRect: () => ({ top: 300 + lead }),
    querySelector: () => null,
    offsetHeight: line,
  };
  const text = {
    offsetHeight: words,
    getBoundingClientRect: () => ({ top: 300 }),
    querySelector: () => title,
  };
  const set: Record<string, string> = {};
  let above = false;
  const element = {
    dataset: { layout },
    querySelector: (what: string) => (what.includes("cue") ? (hero.cue ? {} : null) : text),
    hasAttribute: () => !!hero.shortcuts,
    closest: () => (bar ? landing : null),
    toggleAttribute: (_: string, on: boolean) => {
      above = on;
    },
    style: { setProperty: (name: string, value: string) => (set[name] = value) },
  };
  const landing = {
    querySelector: (what: string) => (what === "[data-hero]" ? element : { offsetHeight: bar }),
  };
  vi.stubGlobal("document", { documentElement: "root" });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: width >= 1024 }) });
  vi.stubGlobal("getComputedStyle", (of: unknown) => ({
    fontSize: "16px",
    lineHeight: of === title ? `${line}px` : "",
    getPropertyValue: () => `${most}px`,
  }));
  placeHero(element);
  const px = (name: string) => Number.parseFloat(set[name] ?? "");
  return { above, top: px("--hero-top"), high: px("--hero-height"), most };
}

test("on a wide window a title's first line stands between a tenth and four tenths of the hero below the header", async () => {
  for (const window of [
    [1024, 768],
    [1440, 900],
    [1920, 1080],
  ] as [number, number][])
    for (const bar of [0, 73])
      for (const lead of [0, 36])
        for (const layout of ["photo", "cover"] as const)
          for (const words of [75, 200, 340]) {
            const { above, top, high, most } = await placed({
              window,
              words: words + lead,
              lead,
              bar,
              layout,
            });
            const name = JSON.stringify({ window, bar, lead, layout, words });
            expect(above, name).toBe(false);
            expect(high, name).toBeLessThanOrEqual(most);
            const seen = high - bar;
            expect((top + lead - bar) / seen, name).toBeGreaterThanOrEqual(0.0999);
            expect((top + lead + 75 - bar) / seen, name).toBeLessThanOrEqual(0.4001);
            // Clear of the header, and of the marks at the picture's foot.
            expect(top - bar, name).toBeGreaterThanOrEqual(32);
            expect(high - top - words - lead, name).toBeGreaterThanOrEqual(64);
          }
});

test("words that have room stay in the middle, where they were", async () => {
  const { top, high } = await placed({ window: [1440, 900], words: 340 });
  expect(top).toBeCloseTo((high - 340) / 2);
  const cue = await placed({ window: [1440, 900], words: 340, cue: true });
  expect(cue.top).toBeCloseTo((high - 340 - 92) / 2);
  // A cover is as high as its words and the room it always had.
  const cover = await placed({ window: [1440, 900], words: 340, layout: "cover" });
  expect([cover.top, cover.high]).toEqual([128, 596]);
});

test("words that do not fit whole, and every narrow screen's, stand above the picture", async () => {
  for (const [hero, above] of [
    [{ window: [1440, 900], words: 700 }, true],
    [{ window: [1440, 560], words: 340 }, true],
    [{ window: [1440, 560], words: 200 }, false],
    [{ window: [1440, 900], words: 500 }, false],
    [{ window: [1440, 900], words: 470, shortcuts: true }, false],
    [{ window: [1440, 900], words: 540, shortcuts: true }, true],
    // Nearly as high as the picture under a header: nothing is let under the bar.
    [{ window: [1440, 900], words: 520, bar: 73 }, true],
    [{ window: [1023, 768], words: 100 }, true],
    [{ window: [390, 844], words: 100 }, true],
    // 1440 by 900 at 200%.
    [{ window: [720, 450], words: 100 }, true],
  ] as [Hero, boolean][])
    expect((await placed(hero)).above, JSON.stringify(hero)).toBe(above);
});

test("a photo or cover hero is placed only where its look says no height", () => {
  const landing = kit("src/kit/LandingHero.tsx");
  expect(landing).toContain(
    'const placed = !!image && !height && (layout === "photo" || layout === "cover");',
  );
  for (const layout of ["cover", "photo"]) {
    const hero = landing.split(`data-layout="${layout}"`)[1]?.split("</section>")[0] ?? "";
    expect(hero, layout).toContain('data-placed={placed ? "" : undefined}');
    // As sent, and so without scripts, its words stand above the picture; the script says else.
    expect(hero, layout).toContain('data-above={placed ? "" : undefined}');
    // A film's button follows the words' own for the keyboard; the other heroes keep their order.
    const at = (part: string) => hero.indexOf(part);
    expect(at("{!placed && across}"), layout).toBeGreaterThan(-1);
    expect(at("{!placed && across}"), layout).toBeLessThan(at("{text}"));
    expect(at("{placed && across}"), layout).toBeGreaterThan(at("{text}"));
    // Its own script is the last thing in it, so it is placed before the first paint.
    expect(hero.trimEnd(), layout).toMatch(/\{placed && <PlaceFirst \/>\}$/);
  }
  // A logo for a title has its room before it loads.
  expect(landing).toMatch(/placed\s*\? "h-40 object-scale-down /);
  // Its picture is at most this high, and the words over it wear their colors only there.
  const css = kit("src/styles.css");
  expect(css).toContain("--hero-most: min(56vw, 80svh - 3.6rem);");
  const colors = /const WASH_TEXT = \{([\s\S]*?)\n\};/.exec(landing)?.[1] ?? "";
  expect(colors).not.toMatch(/["\s](text-white|text-primary-foreground|\[&_a\]:bg-)/);
});

test("the function in the page's HTML uses nothing outside itself", () => {
  const source = kit("src/kit/HeroPlace.tsx");
  const body = source.split("export function placeHero")[1]?.split("\n}\n")[0] ?? "";
  expect(body).not.toMatch(/\b(cn|useRef|useLayoutEffect|import)\b/);
  expect(source).toContain("(document.currentScript.parentElement)");
});
