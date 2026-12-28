// A website's pictures: the selected illustrations, authorized originals or a placeholder.

import { type SpecIR, YamlEditor, type YamlValue } from "@smithable/core";
import type { Io } from "./io.js";
import { addLibraryPictures, type PlacedPicture } from "./pictures.js";
import { isSitePersonNameShape, replaceSitePersonalText } from "./site-personal.js";
import { WEBSITE_PLACEHOLDER, type WebsiteAsset } from "./website-assets.js";
import type { WebsiteContext } from "./website-context.js";
import { digest, rasterType } from "./website-input.js";
import { libraryWords, proveLibrary } from "./website-library.js";
import { websiteWidths } from "./website-widths.js";

/** Apply image selection through the same YAML operation layer as owner edits. */
function writeWebsiteContent(source: string, value: unknown): string {
  const editor = new YamlEditor(source);
  const original = editor.get([]);
  const wanted: unknown = JSON.parse(JSON.stringify(value ?? {}));
  if (JSON.stringify(original ?? {}) === JSON.stringify(wanted)) return source;
  if (original == null) editor.replaceAll(`${source}${source.endsWith("\n") ? "" : "\n"}{}\n`);
  const object = (item: unknown): item is Record<string, unknown> =>
    Boolean(item) && typeof item === "object" && !Array.isArray(item);
  const change = (before: unknown, after: unknown, path: (string | number)[]) => {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
      for (let i = 0; i < after.length; i++) change(before[i], after[i], [...path, i]);
    } else if (object(before) && object(after)) {
      for (const key of Object.keys(before))
        if (!Object.hasOwn(after, key)) editor.remove([...path, key].map(String));
      for (const [key, child] of Object.entries(after)) {
        if (!Object.hasOwn(before, key)) editor.add(path.map(String), key, child as YamlValue);
        else change(before[key], child, [...path, key]);
      }
    } else {
      const key = path.at(-1);
      if (typeof key === "number")
        editor.setItem(path.slice(0, -1).map(String), key, after as YamlValue);
      else editor.set(path.map(String), after as YamlValue);
    }
  };
  change(original ?? {}, wanted, []);
  return editor.text;
}

const extension = (type: string) =>
  type === "image/jpeg" ? "jpg" : type === "image/png" ? "png" : "webp";
// Only observed facts and navigation vote. A tie is not evidence for either trade.
export function tradeSubject(context: WebsiteContext) {
  const { fields, navigation } = context.input.facts;
  // An explicit offering takes precedence over incidental navigation.
  const offerings = fields.filter(
    (f) => f.basis === "observed" && (f.kind === "service" || f.kind === "product"),
  );
  const words = (offerings.length ? offerings : [...fields, ...navigation])
    .filter(
      (f) =>
        f.basis === "observed" && ["name", "service", "product", "navigation"].includes(f.kind),
    )
    .map((f) => f.value);
  const trades = [
    ["plumbing plumber pipes", /plumb|rörmok|putki/i],
    ["electrician electrical wiring", /electric|elektr|sähkö/i],
    ["construction builder carpentry renovation", /construct|build|carpent|renovat|bygg|rakenn/i],
    ["painting painter decorating", /paint|målare|maalaus/i],
    ["garden landscaping", /garden|landscap|trädgård|puutarha/i],
    ["restaurant cafe food", /restaurant|café|cafe|baker|restaurang|ravintola|kahvila/i],
    ["haircut barber salon", /hair|barber|salon|frisör|kampaamo/i],
    ["accounting bookkeeping", /accounting|bookkeep|bokför|kirjanpit/i],
    ["car repair mechanic garage", /mechanic|garage|auto repair|bilverkstad/i],
  ] as const;
  const scores = trades
    .map(([subject, pattern]) => ({ subject, count: words.filter((w) => pattern.test(w)).length }))
    .sort((a, b) => b.count - a.count);
  if (scores[0]?.count) return scores[0].count === scores[1]?.count ? undefined : scores[0].subject;
  return context.heroSubject;
}

/** Creation and Content reload use the same path, credit and review rules. */
export function libraryHero(picture: PlacedPicture): WebsiteAsset | undefined {
  if (!picture.sourceUrl || (!picture.generated && !picture.credit)) return undefined;
  if (
    picture.credit &&
    (typeof picture.credit.author !== "string" || typeof picture.credit.licence !== "string")
  )
    return undefined;
  const type = rasterType(picture.bytes);
  if (!type) return undefined;
  const sha256 = digest(picture.bytes),
    file = `library/${sha256}.${extension(type)}`;
  const asset: WebsiteAsset = {
    path: `images/${file}`,
    sha256,
    source: {
      kind: "library",
      ...(picture.sourceUrl ? { url: picture.sourceUrl } : {}),
      ...(picture.credit
        ? {
            licence: picture.credit.licence,
            author: picture.credit.author,
            licenceUrl: picture.credit.licenceUrl ?? "",
          }
        : {
            licence: "CC0 1.0",
            author: "Smithable",
            licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
          }),
    },
    role: "hero",
    concept: true,
    factualPhotoReview: true,
  };
  return asset;
}

/** Purely selected illustrations, authorized originals, or a placeholder; never a new image backend. */
export async function websitePictures(options: {
  context: WebsiteContext;
  files: Record<string, string>;
  ir: SpecIR;
  io: Io;
  allowLibrary?: boolean;
}): Promise<{ pictures: PlacedPicture[]; assets: WebsiteAsset[] }> {
  const originalContent = options.files["smithable.content.yml"] ?? "smithableContent: 0.1\n";
  const editor = new YamlEditor(originalContent);
  const content = (editor.get([]) ?? { smithableContent: 0.1 }) as Record<string, unknown>;
  if (
    options.context.contentMode === "sample" &&
    Object.values(options.context.personal.counts).some((count) => count > 0)
  ) {
    options.files["smithable.website.json"] ??=
      `${JSON.stringify({ version: 1, contentMode: "sample", personal: options.context.personal, sampleFields: [] }, null, 2)}\n`;
  }
  // No image reference from model output or a starter may bypass provenance selection.
  const strip = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    for (const key of Object.keys(value)) {
      if (key === "logo" || key === "image") delete (value as Record<string, unknown>)[key];
      else strip((value as Record<string, unknown>)[key]);
    }
  };
  strip(content);
  for (const [name, source] of Object.entries(options.files)) {
    if (
      name === "smithable.content.yml" ||
      !/^smithable\.content(?:\.[a-zA-Z0-9-]+)?\.ya?ml$/.test(name)
    )
      continue;
    const translated = new YamlEditor(source).get([]);
    strip(translated);
    options.files[name] = writeWebsiteContent(source, translated);
  }
  options.files["smithable.content.yml"] = writeWebsiteContent(originalContent, content);
  const pictures: PlacedPicture[] = [],
    assets: WebsiteAsset[] = [];
  for (const original of options.context.input.originals) {
    const rawContext = options.context.input.images.find((image) => image.id === original.id);
    const interpretedContext = options.context.images.find((image) => image.id === original.id);
    const metadata = rawContext
      ? [
          rawContext.alt,
          rawContext.title,
          rawContext.caption,
          ...rawContext.subject,
          rawContext.filename,
          rawContext.src,
          ...(interpretedContext?.subject ?? []),
        ].join(" ")
      : "";
    const personalMap = {
      ...options.context.personalMap,
      handles: [],
      entries: options.context.personalMap.entries.filter((entry) => entry.kind !== "identity"),
    };
    const personalUrl =
      rawContext &&
      replaceSitePersonalText(rawContext.src, personalMap, { context: "text" }) !== rawContext.src;
    const personalMetadata =
      replaceSitePersonalText(metadata, personalMap, { context: "text" }) !== metadata;
    const identityMap = {
      ...personalMap,
      entries: options.context.personalMap.entries.filter(
        (entry) => entry.kind === "identity" && isSitePersonNameShape(entry.original),
      ),
    };
    const address = rawContext ? new URL(rawContext.src) : undefined;
    const explicitIdentityText = rawContext
      ? [
          rawContext.alt,
          rawContext.title,
          rawContext.caption,
          rawContext.filename,
          address?.pathname,
          address?.search,
          address?.hash,
        ].join(" ")
      : "";
    const personIdentity =
      replaceSitePersonalText(explicitIdentityText, identityMap, { context: "text" }) !==
      explicitIdentityText;
    if (
      options.context.contentMode === "sample" &&
      (personalUrl ||
        personalMetadata ||
        personIdentity ||
        /(?:^|[^\p{L}\p{N}])(?:portrait|staff|team|personnel|medarbetare|personalbild|henkilökunta)(?=$|[^\p{L}\p{N}])/iu.test(
          metadata,
        ))
    )
      continue;
    const context = options.context.images.find((image) => image.id === original.id);
    if (!context) throw new Error("An original image lost its source context.");
    const bytes = Buffer.from(original.base64, "base64"),
      file = `originals/${original.sha256}.${extension(original.mediaType)}`;
    if (pictures.some((picture) => picture.file === file)) continue;
    pictures.push({
      file,
      bytes,
      alt: context.alt || (context.role === "logo" ? "Business logo" : "Business photograph"),
      generated: false,
    });
    assets.push({
      path: `images/${file}`,
      sha256: original.sha256,
      source: {
        kind: "original",
        url:
          options.context.contentMode === "sample" ? context.src : (rawContext?.src ?? context.src),
        authorizationId: original.authorizationId,
      },
      role: context.role,
      concept: false,
      factualPhotoReview: true,
    });
  }
  const landings = options.ir.pages.filter((page) => page.pattern.kind === "landing");
  const landing = landings.find((page) => page.route === "/") ?? landings[0];
  const hero =
    landing?.pattern.kind === "landing"
      ? landing.pattern.sections.find((section) => section.kind === "hero")
      : undefined;
  let chosen = assets.find((asset) => asset.role === "hero");
  const needsFilling = landings.some(
    (p) =>
      p.pattern.kind === "landing" &&
      p.pattern.sections.some((s) => ["gallery", "mediaText"].includes(s.kind)),
  );
  if (!chosen && (hero || needsFilling) && landing) {
    const subject = tradeSubject(options.context);
    if (!subject) options.io.out("No single trade matched. Looking for a general illustration.\n");
    const library =
      options.allowLibrary === false || process.env.SMITHABLE_NO_PICTURES === "1"
        ? []
        : await addLibraryPictures({
            description: `${options.context.description}\nConcept image subject cues: ${options.context.images
              .filter((image) => !["logo", "icon"].includes(image.role))
              .slice(0, 8)
              .flatMap((image) => image.subject)
              .join(", ")
              .slice(0, 1000)}`,
            ir: options.ir,
            drafted: new Set(),
            files: options.files,
            io: options.io,
            website: true,
            heroSubject: subject ?? "general abstract illustration",
          }).catch(() => []);
    for (const picture of library) {
      const asset = libraryHero(picture);
      if (!asset || assets.some((other) => other.sha256 === asset.sha256)) continue;
      pictures.push({
        ...picture,
        file: asset.path.slice("images/".length),
        ...(picture.record
          ? { record: { ...picture.record, why: picture.why, alt: picture.alt } }
          : {}),
      });
      assets.push(asset);
      chosen ??= asset;
    }
    if (!chosen)
      options.io.out(
        options.allowLibrary === false || process.env.SMITHABLE_NO_PICTURES === "1"
          ? "Website picture lookup is disabled.\n"
          : "The picture library returned no usable hero picture.\n",
      );
    chosen ??= assets.find((asset) => !["logo", "icon"].includes(asset.role));
    if (!chosen && needsFilling) {
      const sha256 = digest(WEBSITE_PLACEHOLDER),
        file = `library/${sha256}.png`;
      pictures.push({
        file,
        bytes: WEBSITE_PLACEHOLDER,
        alt: "Image placeholder",
        generated: false,
      });
      chosen = {
        path: `images/${file}`,
        sha256,
        source: { kind: "placeholder" },
        role: "hero",
        concept: false,
        factualPhotoReview: false,
      };
      assets.push(chosen);
    }
  }
  const text = new YamlEditor(
    options.files["smithable.content.yml"] ?? "smithableContent: 0.1\n",
  ).get([]) as Record<string, unknown>;
  strip(text);
  const child = (parent: Record<string, unknown>, key: string): Record<string, unknown> => {
    parent[key] ??= {};
    if (!parent[key] || typeof parent[key] !== "object" || Array.isArray(parent[key]))
      throw new Error("An image placement has an invalid content path.");
    return parent[key] as Record<string, unknown>;
  };
  const pages = child(text, "pages");
  const places: { path: (string | number)[]; file: string }[] = [];
  const place = (src: string, ...path: (string | number)[]) =>
    places.push({ path: ["pages", ...path], file: src.slice("images/".length) });
  const photographs = assets.filter((asset) => !["logo", "icon"].includes(asset.role));
  const words = libraryWords(pictures);
  const sizes = await websiteWidths(pictures, assets, (message) => options.io.out(message));
  // The hero shows the business's own picture or one of its subject, or none: its text on the
  // theme's field. A placeholder is no picture of anything, so the hero never takes it (T3205).
  const shown = chosen?.source.kind === "placeholder" ? undefined : chosen;
  const samples =
    options.context.contentMode === "sample" &&
    Object.values(options.context.personal.counts).some((count) => count > 0);
  if (landing && hero && (shown || samples)) {
    const page = child(pages, landing.id);
    const section = child(page, hero.name);
    if (shown) {
      const selectedPath = shown.path;
      const picture = pictures.find((picture) => `images/${picture.file}` === selectedPath);
      if (!picture) throw new Error("The hero image has no placed asset.");
      section.image = {
        src: shown.path,
        ...sizes.get(shown.path),
        alt: picture.alt,
        ...(picture.generated ? { generated: true } : {}),
      };
      place(shown.path, landing.id, hero.name, "image");
      if (shown.concept) section.eyebrow = "Concept image";
    }
    if (samples)
      section.eyebrow = shown?.concept
        ? "Concept image · People and contact details are samples"
        : "People and contact details are samples";
  }
  for (const entry of landings) {
    if (entry.pattern.kind !== "landing") continue;
    for (const section of entry.pattern.sections) {
      if (section.kind !== "gallery" && section.kind !== "mediaText") continue;
      const page = child(pages, entry.id);
      if (section.kind === "gallery") {
        const target = child(page, section.name);
        for (const [i, asset] of photographs.slice(0, 8).entries())
          place(asset.path, entry.id, section.name, "items", i, "image");
        target.items = photographs.slice(0, 8).map((asset) => ({
          image: {
            src: asset.path,
            ...sizes.get(asset.path),
            alt:
              pictures.find((picture) => `images/${picture.file}` === asset.path)?.alt ??
              "Business photograph",
          },
          ...(asset.concept ? { caption: "Concept image" } : {}),
        }));
      } else if (section.kind === "mediaText" && photographs[0]) {
        const asset = photographs[0];
        const picture = pictures.find((picture) => `images/${picture.file}` === asset.path);
        if (!picture) throw new Error("The section image has no placed asset.");
        const target = child(page, section.name);
        target.image = {
          src: asset.path,
          ...sizes.get(asset.path),
          alt: picture.alt,
          ...(picture.generated ? { generated: true } : {}),
        };
        place(asset.path, entry.id, section.name, "image");
        if (asset.concept) target.caption = "Concept image";
      }
    }
  }
  const logoOriginal = options.context.input.originals.find(
    (original) => options.context.images.find((image) => image.id === original.id)?.role === "logo",
  );
  const logo = assets.find(
    (asset) => asset.role === "logo" || (logoOriginal && asset.sha256 === logoOriginal.sha256),
  );
  if (logo) {
    const picture = pictures.find((picture) => `images/${picture.file}` === logo.path);
    if (!picture) throw new Error("The logo has no placed asset.");
    text.logo = { src: logo.path, alt: picture.alt };
  }
  options.files["smithable.content.yml"] = writeWebsiteContent(originalContent, text);
  proveLibrary(options.context, words, pictures, places);
  return { pictures, assets };
}
