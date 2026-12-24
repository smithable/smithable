import { expect, test } from "vitest";
import { assets } from "./assets.gen.ts";
import { colour, contrast, GROUND, type Palette } from "./draw.ts";
import { logos } from "./index.ts";
import { FONTS, PALETTES, SUBJECTS, subjectsOf } from "./subjects.ts";

const yoga = { name: "Stillwater Yoga", description: "Online booking for a small yoga studio." };

test("the same name, description and seed give the same bytes, another seed other logos", () => {
  expect(logos(yoga)).toEqual(logos(yoga));
  expect(logos({ ...yoga, seed: 2 })).not.toEqual(logos(yoga));
});

test("every subject, tone and palette names things that exist", () => {
  for (const s of SUBJECTS) {
    expect(
      s.symbols.filter((id) => !assets.symbols[id]),
      s.id,
    ).toEqual([]);
    expect(
      s.palettes.filter((p) => !PALETTES[p]),
      s.id,
    ).toEqual([]);
    expect(
      s.tones.filter((t) => !FONTS[t]),
      s.id,
    ).toEqual([]);
    expect(s.symbols.length, s.id).toBeGreaterThan(0);
  }
  for (const face of Object.values(FONTS).flat()) expect(assets.fonts[face], face).toBeDefined();
});

test("the subject is what the name and description are about", () => {
  const first = (name: string, description?: string) =>
    subjectsOf(name, description)[0]?.subject.id;
  expect(first(yoga.name, yoga.description)).toBe("yoga");
  expect(first("Padel Point", "Book a padel court")).toBe("racket");
  expect(first("Harbour Cuts", "Appointments with a small barbershop's barbers")).toBe("barber");
  expect(first("Northshore Joinery", "A small builder's site")).toBe("build");
  expect(first("Kaffebaren")).toBe("coffee");
  expect(first("Vesper")).toBeUndefined();
});

test("a logo is one self-contained SVG without text, numbers gone wrong or doubled ids", () => {
  const names = [
    "Ember & Oak|grill",
    "Vinterland|ski",
    "Honeypot|honey",
    "Hot Rods|fire",
    "Surf Shack|beach",
    "Vesper|",
    "Swift Parcel|courier",
    "Ö|",
    "A <b> C|",
  ];
  for (const line of names) {
    const [name = "", description = ""] = line.split("|");
    const all = logos({ name, description, count: 30 });
    const files = all.flatMap((l) => [l.svg.light, l.svg.dark, l.mark.light, l.mark.dark]);
    for (const file of files) {
      expect(file).not.toMatch(/NaN|Infinity|undefined|<text|<image|href|<b>/);
      const ids = [...file.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
      for (const [, used] of file.matchAll(/url\(#([^)]+)\)/g)) expect(ids).toContain(used);
    }
    const ids = files.flatMap((f) => [...f.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
    expect(new Set(ids).size, name).toBe(ids.length);
  }
});

test("a name the faces cannot write gives no logo rather than a broken one", () => {
  for (const name of ["Кофейня", "カフェ", "🌿", ""]) expect(logos({ name }), name).toEqual([]);
});

test("every palette stands out from a light and a dark ground", () => {
  for (const [id, p] of Object.entries(PALETTES))
    for (const mode of ["light", "dark"] as const) {
      expect(contrast(colour("ink", p as Palette, mode), GROUND[mode]), id).toBeGreaterThan(7);
      expect(contrast(colour("main", p as Palette, mode), GROUND[mode]), id).toBeGreaterThanOrEqual(
        3,
      );
    }
});

test("the brand's colour is used, and one recipe can be asked for", () => {
  const [one, ...none] = logos({ ...yoga, brand: "#8a2be2", recipe: "tile-beside" });
  expect(none).toEqual([]);
  expect(one?.svg.light).toContain("#8a2be2");
});
