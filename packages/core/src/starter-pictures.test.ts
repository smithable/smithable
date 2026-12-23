// A starter's landing page shows its pictures (T2053): a hero with no picture, a picture file that
// is not there, or a record shown on the landing that has a picture field and no picture are what
// the daily starter run showed as bare pages. This fails on each, so it cannot come back unseen.

import { type parseExpression, parse as parseTsx } from "@babel/parser";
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
const looks = raw(
  import.meta.glob("../../../examples/*/smithable.ux.yml", {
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

const sections = raw(
  import.meta.glob("../../../examples/*/src/custom/**/*.tsx", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

type Obj = Record<string, any>;
// The collection and status pages use text without an explicit hero layout.
const TEXT_HERO = new Set(["records/home", "status/home"]);
// A hero that shows the marketplace's catalog in place of its picture (layout: stage), so the
// picture is seen once.
const TWICE = new Set(["marketplace/home: images/hero.webp"]);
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
  ux: parse(looks[path.replace("smithable.yml", "smithable.ux.yml")] ?? "") as Obj,
  content: (parse(contents[path.replace("smithable.yml", "smithable.content.yml")] ?? "") ??
    {}) as Obj,
}));
const pictureType = (field: unknown) => {
  const type = typeof field === "string" ? field : (field as Obj)?.type;
  return typeof type === "string" ? /^(pictures?)!?$/.exec(type.trim())?.[1] : undefined;
};
const sampleRows = (starter: string, model: string) =>
  (parse(samples[`../../../examples/${starter}/samples/${model}.yml`] ?? "[]") ?? []) as Obj[];

/**
 * What is bare among a model's sample records. A model with both a `picture` and a `pictures` field
 * needs a picture in each of them; any other needs one in its first picture field.
 */
function bareRecords(starter: string, model: string, fields: Obj, rows: Obj[]): string[] {
  const all = Object.entries<unknown>(fields).filter(([, f]) => pictureType(f));
  const both = new Set(all.map(([, f]) => pictureType(f))).size === 2;
  const shown = both ? all : all.slice(0, 1);
  if (shown.length === 0) return [];
  if (rows.length === 0) return [`${starter}: ${model} has no sample records`];
  return rows.flatMap((row) =>
    shown.flatMap(([field, declared]) => {
      // `pictures` takes a list, `picture` one.
      const photos = pictureType(declared) === "pictures" ? row[field] : [row[field]];
      return Array.isArray(photos) && photos.some((photo: Obj) => photo?.file)
        ? []
        : [`${starter}: ${model} "${row.title ?? row.name}" has no ${field}`];
    }),
  );
}

/** The picture files a model's sample records name, one picture or a list of them. */
const sampleFiles = (text: string): string[] =>
  ((parse(text) ?? []) as Obj[]).flatMap((row) =>
    Object.values(row ?? {})
      .flat()
      .flatMap((value) => (typeof value?.file === "string" ? [value.file] : [])),
  );
/** Every picture a page's content names, at any depth. */
const contentFiles = (node: unknown): string[] =>
  node && typeof node === "object"
    ? Object.entries(node).flatMap(([key, value]) =>
        key === "image" && typeof value?.src === "string" ? [value.src] : contentFiles(value),
      )
    : [];

type PictureObject = Extract<ReturnType<typeof parseExpression>, { type: "ObjectExpression" }>;

/** Lines with generated picture literals whose own kind does not mark them as drawn. */
function generatedPhotoLines(code: string): number[] {
  const lines: number[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if ("type" in node && node.type === "ObjectExpression") {
      const object = node as PictureObject;
      const fields = new Map(
        object.properties.flatMap((property) => {
          if (property.type !== "ObjectProperty") return [];
          const { key, computed, value } = property;
          if (key.type === "StringLiteral") return [[key.value, value] as const];
          return !computed && key.type === "Identifier" ? [[key.name, value] as const] : [];
        }),
      );
      const generated = fields.get("generated");
      const kind = fields.get("kind");
      if (
        generated?.type === "BooleanLiteral" &&
        generated.value &&
        !(kind?.type === "StringLiteral" && kind.value === "ai-drawn")
      )
        lines.push(object.loc?.start.line ?? 1);
    }
    for (const child of Object.values(node)) visit(child);
  };
  visit(parseTsx(code, { sourceType: "module", plugins: ["typescript", "jsx"] }).program);
  return lines;
}

describe("starter pictures", () => {
  test("every picture hero has a file and text heroes leave no dangling reference", () => {
    const bare: string[] = [];
    for (const s of starters) {
      for (const [page, def] of Object.entries<Obj>(s.spec.pages ?? {})) {
        if (!def.landing || def.landing.hero?.custom) continue;
        const src = s.content.pages?.[page]?.hero?.image?.src;
        const text =
          s.ux?.pages?.[page]?.sections?.hero?.layout === "plain" ||
          TEXT_HERO.has(`${s.name}/${page}`);
        if (src ? !exists(s.name, src) : !text) bare.push(`${s.name}/${page}`);
      }
    }
    expect(bare).toEqual([]);
  });

  test("every sample photo file exists", () => {
    const missing: string[] = [];
    for (const [path, text] of Object.entries(samples)) {
      for (const file of sampleFiles(text))
        if (!exists(name(path), `images/samples/${file}`)) missing.push(`${name(path)}: ${file}`);
    }
    expect(missing).toEqual([]);
  });

  test("no picture stands for two sample records", () => {
    const twice: string[] = [];
    for (const s of starters) {
      const files = Object.entries(samples)
        .filter(([path]) => name(path) === s.name)
        .flatMap(([, text]) => sampleFiles(text));
      for (const file of new Set(files))
        if (files.indexOf(file) !== files.lastIndexOf(file)) twice.push(`${s.name}: ${file}`);
    }
    expect(twice.filter((t) => !TWICE.has(t))).toEqual([]);
  });

  test("no picture is twice in a page's own content", () => {
    const twice: string[] = [];
    for (const s of starters)
      for (const [page, content] of Object.entries<Obj>(s.content.pages ?? {})) {
        const files = contentFiles(content);
        for (const file of new Set(files))
          if (files.indexOf(file) !== files.lastIndexOf(file))
            twice.push(`${s.name}/${page}: ${file}`);
      }
    expect(twice.filter((t) => !TWICE.has(t))).toEqual([]);
  });

  test("a record shown on a landing has a picture when its model has a picture field", () => {
    const bare: string[] = [];
    for (const s of starters) {
      for (const def of Object.values<Obj>(s.spec.pages ?? {})) {
        for (const section of Object.values<Obj>(def.landing ?? {})) {
          const model = section?.records as string | undefined;
          if (!model) continue;
          const fields = s.spec.models?.[model]?.fields ?? {};
          bare.push(...bareRecords(s.name, model, fields, sampleRows(s.name, model)));
        }
      }
    }
    expect(bare).toEqual([]);
  });

  test("a model with a picture and a pictures field is checked on both", () => {
    const fields = { title: "text", cover: "picture", gallery: { type: "pictures!" } };
    const photo = { file: "a.webp" };
    const rows = [
      { title: "Full", cover: photo, gallery: [photo] },
      { title: "No gallery", cover: photo, gallery: [] },
      { title: "No cover", gallery: [photo] },
    ];
    expect(bareRecords("made-up", "room", fields, rows)).toEqual([
      'made-up: room "No gallery" has no gallery',
      'made-up: room "No cover" has no cover',
    ]);
  });

  // A sample record's picture may be made by an AI; a page's own content shows photographs, or
  // drawn pictures that nobody takes for one (T3502).
  test("no page's content has a picture an AI made that looks like a photograph", () => {
    const real: string[] = [];
    const walk = (at: string, node: unknown) => {
      if (!node || typeof node !== "object") return;
      const { src, generated, kind } = node as Obj;
      if (typeof src === "string" && generated && kind !== "ai-drawn") real.push(`${at}: ${src}`);
      for (const value of Object.values(node)) walk(at, value);
    };
    for (const s of starters) walk(s.name, s.content.pages);
    // Check each picture literal in a custom section, including ones passed to a component.
    for (const [path, code] of Object.entries(sections))
      for (const line of generatedPhotoLines(code)) real.push(`${path}:${line}`);
    expect(real).toEqual([]);
  });

  test("a drawn picture cannot mask a generated photo in the same section", () => {
    const code = [
      "const illustration = { src: 'drawing.webp', kind : 'ai-drawn', generated : true };",
      'const another = { src: "another.webp", "generated": true, "kind": "ai-drawn" };',
      'const photo = { src: "photo.webp", generated:',
      '  true, kind: "ai-realistic" };',
      'const ordinary = { src: "ordinary.webp", generated: false };',
      '<Picture image={{ src: "untyped.webp", generated: true }} />;',
    ].join("\n");
    expect(generatedPhotoLines(code)).toEqual([3, 6]);
  });
});
