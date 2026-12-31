import { expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

// The shade is worked out without React, which the engine does not depend on.
vi.mock("react", () => ({}));
vi.mock("react/jsx-dev-runtime", () => ({}));

const kit = (path: string) => {
  const text = TEMPLATES[path];
  if (!text) throw new Error(`no template ${path}`);
  return text;
};

// T4206: the wash over a hero's picture is one smooth curve (no bend where it starts to clear: a
// kink shows as a line across a pale picture), and it stays strong enough for the text on it.
test("a hero's wash is an eased gradient in the stylesheet, from the color and strengths the hero sets", () => {
  const css = kit("src/styles.css");
  const rule = /\[data-wash\] \{\s*background-image: linear-gradient\(([\s\S]*?)\n {4}\);/.exec(
    css,
  );
  expect(rule).not.toBeNull();
  const gradient = rule?.[1] ?? "";
  const stops = gradient.match(/color-mix\(/g) ?? [];
  // A plateau under the text, then a smooth ramp: many stops, never a single kink.
  expect(stops.length).toBeGreaterThanOrEqual(12);
  expect(gradient).toContain("var(--wash-dir)");
  expect(gradient).toContain("var(--wash-x0)");
  // The ramp's strengths fall monotonically from --wash-from to --wash-to.
  const shares = [...gradient.matchAll(/\* (\d(?:\.\d+)?)\) \* 100%\)/g)].map((m) => Number(m[1]));
  expect(shares.length).toBeGreaterThanOrEqual(12);
  for (let i = 1; i < shares.length; i++) expect(shares[i]).toBeLessThanOrEqual(shares[i - 1] ?? 1);
  expect(shares[0]).toBe(1);
  expect(shares.at(-1)).toBe(0);
});

test("the hero names its wash (brand or paper) and the stylesheet gives each its color and strengths", () => {
  const landing = kit("src/kit/LandingHero.tsx");
  // No Tailwind gradient (and no stretch of flat color) is left on the wash.
  expect(landing).not.toContain("--wash-mid");
  expect(landing).not.toContain("bg-linear-to-t via-[calc(100%_-_var(--text-top))]");
  expect(landing.match(/data-wash=\{wash\}/g)).toHaveLength(2);
  const css = kit("src/styles.css");
  expect(css).not.toContain('[data-wash="dark"]');
  expect(css).toMatch(
    /\[data-wash="brand"\] \{[^}]*--wash-color: var\(--primary\);[^}]*--wash-from: 1;/,
  );
});

// T6558: the bar's strip was the primary itself, gone behind the bar's own words on a wide window.
test("a bar over a hero has its whole strip behind its words at every width, the brand's as strong as the hero's own wash", () => {
  const landing = kit("src/kit/LandingLayout.tsx");
  const strip = landing.split('data-wash={over === "brand" ? "brand" : undefined}')[1];
  const looks = strip?.split("clear ?")[0]?.match(/"-bottom-8 [^"]+"/g) ?? [];
  // Dark, paper and brand: each keeps its color to the bar's foot and clears in the 2rem under it.
  expect(looks).toHaveLength(3);
  for (const look of looks) {
    const [, from] = / from-(\S+)/.exec(look) ?? [];
    expect(look).toContain(` via-${from} via-[calc(100%_-_2rem)] `);
  }
  expect(looks[2]).toContain(
    "[--strip:color-mix(in_oklab,var(--wash-color)_calc(var(--wash-from)*100%),transparent)]",
  );
  // Over the shapes the bar is on their field, not on a picture: the field's own color, whole.
  const shapes = kit("src/kit/looks/hero-shapes.css");
  expect(shapes.match(/\[data-part="header"\]\s*> \[data-wash\] \{/g)).toHaveLength(2);
  // The bar stands on the page's first hero: one that comes later says nothing of it.
  const first =
    ':has([data-hero][data-field-tone="wash"]:not([data-hero] ~ *)) [data-part="header"]';
  expect(shapes.replace(/\s+/g, " ").split(first)).toHaveLength(3);
  // On the wash a button answers the pointer with its outline: a tint would take from the contrast.
  expect(landing).not.toMatch(/hover:bg-(?:primary-)?foreground\/10!/);
  // The header's button and the hero's second one.
  for (const source of [landing, kit("src/kit/LandingHero.tsx")])
    expect(
      source.match(/hover:border-primary-foreground! .*dark:hover:border-foreground!/g),
    ).toHaveLength(1);
});

// T6066: no dark film over a picture. White words have a shade of their own, only as dark as needed.
test("a hero with white words lays nothing over its picture but the shade under them", () => {
  const landing = kit("src/kit/LandingHero.tsx");
  for (const layout of ["cover", "photo", "tiles", "centered"]) {
    const hero = landing.split(`data-layout="${layout}"`)[1]?.split("</section>")[0] ?? "";
    expect(hero).toContain("{text}");
    // The tiles beside the large picture are cards with a label at their foot.
    const large = hero.split('data-part="tile"')[0] ?? "";
    expect(large, layout).not.toMatch(/inset-(0|x-0)[^"]*(bg-black|from-black)/);
    expect(large, layout).toContain("data-clear={clear}");
    expect(large, layout).toContain("{heroMark}");
  }
  // The brand and paper washes alone are laid, each on its words.
  expect(landing.match(/\{roomy && \(?\s*<div\s+aria-hidden\s+data-wash=/g)).toHaveLength(2);
  expect(landing).toContain("{onPicture && <WordShade film={!!film} />}");
  // Nor do the words fade as they leave: their shade would fade with them.
  expect(landing).toContain(
    'className={onPicture ? "relative w-fit [--leave-fade:1]" : undefined}',
  );
  expect(kit("src/styles.css")).toMatch(
    /@keyframes kit-leave \{\s*to \{[^}]*opacity: var\(--leave-fade, 0\.15\);/,
  );
  // The second button gets darker under the pointer, never lighter: its label is white.
  expect(landing).not.toMatch(/text-white hover:bg-white/);
  // The primary button's label has the button's own ground.
  expect(landing).toContain('data-filled=""');
});

test("the shade is what white words need over the lightest of the picture behind them, and none over a dark one", async () => {
  const { shadeFor } = (await import(`${"../templates/src/kit"}/WordShade.tsx`)) as {
    shadeFor(pixels: number[]): number;
  };
  const light = (rgb: number[]) => {
    const [r = 0, g = 0, b = 0] = rgb.map((v) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (rgb: number[], shade: number) =>
    1.05 / (light(rgb.map((v) => v * (1 - shade))) + 0.05);
  expect(shadeFor([0, 0, 0, 255])).toBe(0);
  expect(shadeFor([90, 90, 90, 255])).toBe(0);
  let last = 0;
  for (const v of [110, 130, 160, 200, 230, 255]) {
    const shade = shadeFor([10, 10, 10, 255, v, v, v, 255, 60, 60, 60, 255]);
    // Enough also where its soft edge begins, and not much more than enough.
    expect(ratio([v, v, v], shade * 0.97)).toBeGreaterThanOrEqual(4.5);
    expect(ratio([v, v, v], shade)).toBeLessThan(5.6);
    expect(shade).toBeGreaterThanOrEqual(last);
    last = shade;
  }
  for (const color of [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 240, 90],
  ])
    expect(ratio(color, shadeFor([...color, 255]) * 0.97)).toBeGreaterThanOrEqual(4.5);
});

test("only a picture whose file says it is one still frame is measured", async () => {
  const { isStill } = (await import(`${"../templates/src/kit"}/WordShade.tsx`)) as {
    isStill(bytes: Uint8Array): boolean;
  };
  const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
  const png = (...chunks: string[]) =>
    `\x89PNG\r\n\x1a\n${chunks.map((type) => `\0\0\0\x04${type}datacrc.`).join("")}`;
  for (const [name, file, still] of [
    ["jpeg", "\xff\xd8\xff\xe0", true],
    ["webp", "RIFF....WEBPVP8 ", true],
    ["lossless webp", "RIFF....WEBPVP8L", true],
    ["webp with a clear part", "RIFF....WEBPVP8X....\x10", true],
    ["animated webp", "RIFF....WEBPVP8X....\x12", false],
    ["webp cut short", "RIFF....WEBPVP8X", false],
    ["png", png("IHDR", "iCCP", "IDAT"), true],
    ["animated png", png("IHDR", "iCCP", "acTL", "IDAT"), false],
    ["png cut short", png("IHDR"), false],
    ["avif", "\0\0\0\x18ftypavif\0\0\0\0mif1miaf", true],
    ["avif sequence", "\0\0\0\x18ftypavis\0\0\0\0avifmsf1", false],
    ["avif with a brand past the file", "\0\0\x02\0ftypavif\0\0\0\0mif1miaf", false],
    ["avif with avis across two brands", "\0\0\0\x18ftypavif\0\0\0\0zzaviszz", true],
    ["gif", "GIF89a", false],
    ["svg", "<svg xmlns=", false],
    ["nothing", "", false],
  ] as const)
    expect(isStill(bytes(file)), name).toBe(still);
});

test("only a picture at an address that always gives the same file is measured", async () => {
  const { isKept } = (await import(`${"../templates/src/kit"}/WordShade.tsx`)) as {
    isKept(src: string, origin: string): boolean;
  };
  const tag = "?v=2815c2869815d216";
  for (const [address, kept] of [
    [`/images/hero.webp${tag}`, true],
    [`/images/rooms/hero-1200.webp${tag}`, true],
    ["/media/m_0123456789abcdefghjkmnpqrs/w1200.webp", true],
    ["/images/hero.webp", false],
    [`/preview?asset=/images/hero.webp${tag}`, false],
    ["/images/hero.webp?v=2", false],
    [`/images/hero.webp${tag}&w=2`, false],
    ["/uploads/hero.webp", false],
  ] as const) {
    expect(isKept(`https://app.example${address}`, "https://app.example"), address).toBe(kept);
    expect(isKept(`https://other.example${address}`, "https://app.example"), address).toBe(false);
  }
});

test("a brand or paper hero fades both the picture and film below lg", () => {
  const landing = kit("src/kit/LandingHero.tsx");
  expect(landing.match(/const ROOM_FOOT =\s*"([^"]+)"/)?.[1]).toBe(
    "max-lg:[&>:is(img,video)]:[mask-image:linear-gradient(to_top,transparent,black_6rem)]",
  );
  for (const layout of ["cover", "photo"]) {
    const hero = landing.split(`data-layout="${layout}"`)[1]?.split("</section>")[0];
    expect(hero?.split("<img")[0]).toContain("room && ROOM_FOOT");
    expect(hero).toMatch(/<img[\s\S]*?\/>\s*\{!placed && across\}/);
  }
});

// T5925: a hero only as high as its content draws its picture in a band below lg; so its film.
test("a washed hero's picture and film take their box from one rule", () => {
  const landing = kit("src/kit/LandingHero.tsx");
  const media = /\n {2}media:\s*"([^"]+)"/.exec(landing)?.[1]?.split(" ") ?? [];
  expect(media).toHaveLength(3);
  for (const rule of media) expect(rule).toContain("[&>:is(img,video)]:");
  for (const layout of ["cover", "photo"]) {
    const hero = landing.split(`data-layout="${layout}"`)[1]?.split("</section>")[0];
    expect(hero?.split("<img")[0]).toContain("room && WASH_ROOM.media");
    // Nothing sizes the picture alone.
    expect(hero?.match(/<img[\s\S]*?\/>/)?.[0]).not.toContain("WASH_ROOM");
  }
});
