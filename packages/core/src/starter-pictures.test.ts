// A starter's landing page shows its pictures (T2053): a hero with no picture, a picture file that
// is not there, or a record shown on the landing that has a picture field and no picture are what
// the daily starter run showed as bare pages. This fails on each, so it cannot come back unseen.

import { describe, expect, test } from "vitest";
import { parse } from "yaml";

const raw = (found: Record<string, unknown>) => found as Record<string, string>;
const specs = raw(
  import.meta.glob("../../../examples/*/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);
const contents = raw(
  import.meta.glob("../../../examples/*/smithable.content.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);
const samples = raw(
  import.meta.glob("../../../examples/*/samples/*.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

type Obj = Record<string, any>;
// An internal example (scripts/embed.mjs: ultra) is no starter people are offered and the daily
// starter run does not make it: its sample sessions carry no photo. Its hero and its sample
// photo files are still checked.
const INTERNAL = new Set(["ultra"]);
// The product hero uses the theme’s aurora field. The collection and status heroes also use text.
const TEXT_HERO = new Set(["product/home", "records/home", "status/home"]);
const name = (path: string) => path.split("/examples/")[1]?.split("/")[0] ?? path;
const pictures = new Set(
  Object.keys(
    import.meta.glob("../../../examples/*/public/images/**/*.webp", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ),
);
const exists = (starter: string, file: string) =>
  pictures.has(`../../../examples/${starter}/public/${file}`);
const starters = Object.keys(specs).map((path) => ({
  name: name(path),
  spec: parse(specs[path] as string) as Obj,
  content: (parse(contents[path.replace("smithable.yml", "smithable.content.yml")] ?? "") ??
    {}) as Obj,
}));
const isPictures = (field: unknown) => {
  const type = typeof field === "string" ? field : (field as Obj)?.type;
  return typeof type === "string" && /^pictures!?$/.test(type.trim());
};
const sampleRows = (starter: string, model: string) =>
  (parse(samples[`../../../examples/${starter}/samples/${model}.yml`] ?? "[]") ?? []) as Obj[];

describe("starter pictures", () => {
  test("every landing hero has a picture that exists", () => {
    const bare: string[] = [];
    for (const s of starters) {
      for (const [page, def] of Object.entries<Obj>(s.spec.pages ?? {})) {
        if (!def.landing || def.landing.hero?.custom || TEXT_HERO.has(`${s.name}/${page}`))
          continue;
        const src = s.content.pages?.[page]?.hero?.image?.src;
        if (!src || !exists(s.name, src)) bare.push(`${s.name}/${page}`);
      }
    }
    expect(bare).toEqual([]);
  });

  test("every sample photo file exists", () => {
    const missing: string[] = [];
    for (const [path, text] of Object.entries(samples)) {
      for (const row of (parse(text) ?? []) as Obj[])
        for (const value of Object.values(row))
          if (Array.isArray(value))
            for (const photo of value)
              if (photo?.file && !exists(name(path), `images/samples/${photo.file}`))
                missing.push(`${name(path)}: ${photo.file}`);
    }
    expect(missing).toEqual([]);
  });

  test("a record shown on a landing has a picture when its model has a picture field", () => {
    const bare: string[] = [];
    for (const s of starters.filter((starter) => !INTERNAL.has(starter.name))) {
      for (const def of Object.values<Obj>(s.spec.pages ?? {})) {
        for (const section of Object.values<Obj>(def.landing ?? {})) {
          const model = section?.records as string | undefined;
          const field = Object.entries<unknown>(s.spec.models?.[model ?? ""]?.fields ?? {}).find(
            ([, f]) => isPictures(f),
          )?.[0];
          if (!model || !field) continue;
          const rows = sampleRows(s.name, model);
          if (rows.length === 0) bare.push(`${s.name}: ${model} has no sample records`);
          for (const row of rows)
            if (!Array.isArray(row[field]) || !row[field].some((photo: Obj) => photo?.file))
              bare.push(`${s.name}: ${model} "${row.title ?? row.name}"`);
        }
      }
    }
    expect(bare).toEqual([]);
  });
});
