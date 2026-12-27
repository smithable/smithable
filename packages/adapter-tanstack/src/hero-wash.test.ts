import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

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

test("the hero names its wash (dark or brand) and the stylesheet gives each its color and strengths", () => {
  const landing = kit("src/kit/Landing.tsx");
  // No Tailwind gradient (and no stretch of flat color) is left on the wash.
  expect(landing).not.toContain("--wash-mid");
  expect(landing).not.toContain("bg-linear-to-t via-[calc(100%_-_var(--text-top))]");
  expect(landing.match(/data-wash=\{wash\}/g)).toHaveLength(2);
  const css = kit("src/styles.css");
  expect(css).toMatch(/\[data-wash="dark"\] \{[^}]*--wash-color: black;/);
  expect(css).toMatch(
    /\[data-wash="brand"\] \{[^}]*--wash-color: var\(--primary\);[^}]*--wash-from: 1;/,
  );
});

test("a paper hero fades both the picture and film below lg", () => {
  const landing = kit("src/kit/Landing.tsx");
  expect(landing.match(/const PAPER_FOOT =\s*"([^"]+)"/)?.[1]).toBe(
    "max-lg:[&>:is(img,video)]:[mask-image:linear-gradient(to_top,transparent,black_6rem)]",
  );
  for (const layout of ["cover", "photo"]) {
    const hero = landing.split(`data-layout="${layout}"`)[1]?.split("</section>")[0];
    expect(hero?.split("<img")[0]).toContain('wash === "paper" && PAPER_FOOT');
    expect(hero).toMatch(/<img[\s\S]*?\/>\s*\{across\}/);
  }
});

// T5925: a hero only as high as its content draws its picture in a band below lg; so its film.
test("a washed hero's picture and film take their box from one rule", () => {
  const landing = kit("src/kit/Landing.tsx");
  const media = /\n {2}media:\s*"([^"]+)"/.exec(landing)?.[1]?.split(" ") ?? [];
  expect(media).toHaveLength(3);
  for (const rule of media) expect(rule).toContain("[&>:is(img,video)]:");
  for (const layout of ["cover", "photo"]) {
    const hero = landing.split(`data-layout="${layout}"`)[1]?.split("</section>")[0];
    expect(hero?.split("<img")[0]).toContain("roomy && WASH_ROOM.media");
    // Nothing sizes the picture alone.
    expect(hero?.match(/<img[\s\S]*?\/>/)?.[0]).not.toContain("WASH_ROOM");
  }
});
