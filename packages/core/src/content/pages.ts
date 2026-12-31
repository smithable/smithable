// A page's texts in the content file (../content.ts): its title, the texts each kind of section
// takes, and its sections' and tiles' texts as read.

import { isSeq, type ParsedNode } from "yaml";
import type { ContentImage, FieldContent, PageContent, SectionContent } from "../content.js";
import { checkKeys, mapEntries, type ParseContext, readString } from "../context.js";
import type { SpecIR } from "../ir.js";
import { capitalize } from "../naming.js";
import { linkedSections, patternInfo } from "../patterns.js";
import { called, missingIn } from "../plain.js";
import { recordsPicture } from "../section-looks.js";
import { DOCUMENT_TEXTS } from "../sections/document.js";
import { didYouMean, nearOrNames } from "../suggest.js";
import { readImage } from "./pictures.js";
import { named, readTexts } from "./shared.js";

/** Whether a kind of section shows one picture of its own (a hero, a media-and-text section). */
export const sectionTakesPicture = (kind: string) => SECTION_TEXTS[kind]?.image === true;

/** A contact section's keys from its map, taken out: an old file that has them is told to remove them. */
const MAP_KEYS = ["at", "mapNotice", "mapShow", "mapSkip", "mapHide"];

/** The keys of a kind of section's items that are plain texts (a pricing plan's features and a gallery's picture are not); none when its items are not texts alone. */
export function sectionItemTexts(kind: string): string[] | undefined {
  if (kind === "gallery") return undefined;
  const texts = SECTION_TEXTS[kind]?.items?.filter((key) => key !== "features" && key !== "image");
  return texts?.length ? texts : undefined;
}

/** The keys a kind of section's texts may have in the content file: its texts, and items, image or fields when it takes them. */
export function sectionTextKeys(
  kind: string,
): { texts: string[]; items?: string[]; image?: true; fields?: true } | undefined {
  return SECTION_TEXTS[kind];
}

/** The texts each kind of section takes, and the keys of its items. */
const SECTION_TEXTS: Record<
  string,
  { texts: string[]; items?: string[]; image?: true; fields?: true }
> = {
  mediaText: {
    texts: ["eyebrow", "title", "text", "button", "caption"],
    image: true,
    items: ["image"],
  },
  hero: { texts: ["eyebrow", "title", "subtitle", "button", "secondButton"], image: true },
  features: { texts: ["eyebrow", "title", "text"], items: ["title", "text", "image"], image: true },
  // A picture beside the records or behind them, as the ux file's `image` says.
  records: { texts: ["eyebrow", "title", "text"], image: true },
  // A chart section: its heading (the chart's name) and a line under it.
  chart: { texts: ["eyebrow", "title", "text"] },
  pricing: {
    texts: ["eyebrow", "title", "text"],
    items: ["name", "price", "period", "text", "features", "button"],
  },
  testimonials: { texts: ["eyebrow", "title"], items: ["quote", "name", "role"] },
  faq: { texts: ["eyebrow", "title"], items: ["question", "answer"] },
  callToAction: { texts: ["title", "text", "button"], image: true },
  // Opening hours one per line; "thanks" is shown once a visitor has sent the form.
  contact: {
    texts: ["eyebrow", "title", "text", "address", "phone", "email", "hours", "button", "thanks"],
  },
  // A record page's contact block; the kit's words where a text is not given.
  contactBlock: { texts: ["title", "text", "button", "thanks"] },
  gallery: { texts: ["eyebrow", "title", "text"], items: ["image", "caption"] },
  // A calculator section: its heading, the results' heading, and its fields' labels and help.
  calculator: { texts: ["title", "text", "results"], fields: true },
  custom: { texts: ["title", "text"] },
  // A text section: a heading and its paragraphs.
  text: { texts: ["eyebrow", "title", "text"], image: true },
  // A calculator page's results heading.
  results: { texts: ["title"] },
  // A link is a page's address ("/pricing") or a full one ("https://…", "mailto:…").
  footer: { texts: ["text"], items: ["label", "link"] },
  tile: { texts: ["label"] },
  step: { texts: ["title", "text"] },
  // A privacy page's operator: who runs the app and how to reach them, and where it is hosted.
  operator: { texts: ["name", "address", "email", "country", "hosting"] },
};

/** A page's title, and the texts of its landing sections or dashboard tiles. */
export function readPage(
  ctx: ParseContext,
  node: ParsedNode | null,
  id: string,
  ir: SpecIR,
): PageContent {
  const where = `page "${id}"`;
  const page = ir.pages.find((p) => p.id === id);
  const parts = page ? patternInfo(page).parts() : {};
  const result: PageContent = {};
  const calculatorFields =
    page?.pattern.kind === "calculator" ? page.pattern.calculator.fields : undefined;
  const linked = new Set(page ? linkedSections(page) : []);
  for (const entry of mapEntries(ctx, node, where) ?? []) {
    if (entry.key === "title" || entry.key === "subtitle" || entry.key === "description") {
      const text = readString(ctx, entry.value, `"${entry.key}" of ${where}`);
      if (text !== undefined) result[entry.key] = text;
      continue;
    }
    if (entry.key === "fields" && calculatorFields) {
      result.fields = readFieldTexts(ctx, entry.value, where, calculatorFields);
      continue;
    }
    if (
      entry.key === "form" &&
      (page?.pattern.kind === "crud" ||
        page?.pattern.kind === "settings" ||
        page?.pattern.kind === "onboarding")
    ) {
      // form: { sections: { contact: { title: How to reach them } } }
      const formWhere = `"form" of ${where}`;
      const form = checkKeys(ctx, mapEntries(ctx, entry.value, formWhere) ?? [], formWhere, {
        textsOf: "That part",
        allowed: ["sections"],
      });
      const sections = form.find((e) => e.key === "sections");
      if (sections) {
        result.formSections = {};
        for (const section of mapEntries(ctx, sections.value, `"sections" of ${formWhere}`) ?? [])
          result.formSections[section.key] = readTexts(
            ctx,
            section.value,
            `section "${section.key}" of ${formWhere}`,
            ["title"],
          );
      }
      continue;
    }
    if (entry.key === "document" && page?.document) {
      result.document = readTexts(ctx, entry.value, `"document" of ${where}`, [...DOCUMENT_TEXTS]);
      continue;
    }
    if (page?.pattern.kind === "legal" && entry.key === "reviewed") {
      const at = `"reviewed" of ${where}`;
      const keys = checkKeys(ctx, mapEntries(ctx, entry.value, at) ?? [], at, {
        textsOf: "That part",
        allowed: ["facts", "on"],
      });
      const text = (key: string) => {
        const found = keys.find((e) => e.key === key);
        return found ? readString(ctx, found.value, `"${key}" of ${at}`) : undefined;
      };
      const facts = text("facts");
      const on = text("on");
      if (facts && on) {
        result.privacy = result.privacy ?? {};
        result.privacy.reviewed = { facts, on };
      } else
        ctx.error(
          entry.keyNode,
          "invalid-value",
          `${at} is { facts: <fingerprint>, on: <date> }, written by reviewPrivacyPage.`,
        );
      continue;
    }
    if (page?.pattern.kind === "legal" && ["keeps", "services", "custom"].includes(entry.key)) {
      result.privacy = result.privacy ?? {};
      const privacy = result.privacy;
      const at = `"${entry.key}" of ${where}`;
      if (entry.key === "custom") {
        const text = readString(ctx, entry.value, at);
        if (text !== undefined) privacy.custom = text;
      } else if (entry.key === "keeps") {
        privacy.keeps = {};
        for (const kept of mapEntries(ctx, entry.value, at) ?? []) {
          const text = readString(ctx, kept.value, `"${kept.key}" of ${at}`);
          if (text !== undefined) privacy.keeps[kept.key] = text;
          // A renamed or removed model does not lose its line silently.
          if (!ir.models.some((m) => m.name === kept.key))
            ctx.warning(
              kept.keyNode,
              "privacy-keeps-unknown",
              `${at} names "${kept.key}", which is no kind of record of this app.`,
              didYouMean(
                kept.key,
                ir.models.map((m) => m.name),
              ),
            );
        }
      } else if (entry.value && isSeq(entry.value)) {
        privacy.services = [];
        for (const [i, item] of entry.value.items.entries()) {
          const itemAt = `service ${i + 1} of ${at}`;
          const keys = checkKeys(ctx, mapEntries(ctx, item as ParsedNode, itemAt) ?? [], itemAt, {
            textsOf: "That part",
            allowed: ["name", "for", "where"],
          });
          const text = (key: string) => {
            const found = keys.find((e) => e.key === key);
            return found ? readString(ctx, found.value, `"${key}" of ${itemAt}`) : undefined;
          };
          const name = text("name");
          if (!name) continue;
          const service: { name: string; for?: string; where?: string } = { name };
          const purpose = text("for");
          const place = text("where");
          if (purpose) service.for = purpose;
          if (place) service.where = place;
          privacy.services.push(service);
        }
      } else
        ctx.error(
          entry.keyNode,
          "invalid-value",
          `${at} is a list: - { name: …, for: …, where: … }.`,
        );
      continue;
    }
    const kind = parts[entry.key];
    const rules = kind === undefined ? undefined : SECTION_TEXTS[kind];
    if (!rules) {
      ctx.error(
        entry.keyNode,
        "unknown-key",
        `${capitalize(where)} has no title, subtitle, section or tile named "${entry.key}".`,
        nearOrNames(entry.key, ["title", "subtitle", ...Object.keys(parts)], `texts of ${id}`),
        missingIn(id, "section", entry.key, ["title", "subtitle", ...Object.keys(parts)])[1],
      );
      continue;
    }
    const partWhere = `"${entry.key}" of ${where}`;
    // The contact map was taken out (docs/design/contact-map.md): its keys are said with what to do.
    const given = (mapEntries(ctx, entry.value, partWhere) ?? []).filter((e) => {
      if (kind !== "contact" || !MAP_KEYS.includes(e.key)) return true;
      ctx.warning(
        e.keyNode,
        "removed-key",
        `"${e.key}" of ${partWhere} is no longer read: a contact section shows its address and a link to a map. Take "${e.key}" out.`,
      );
      return false;
    });
    const known = checkKeys(ctx, given, partWhere, {
      textsOf: `The ${called(entry.key)} section`,
      allowed: [
        ...rules.texts,
        ...(rules.items ? ["items"] : []),
        ...(rules.image ? ["image"] : []),
        ...(rules.fields ? ["fields"] : []),
        ...(kind === "hero" ? ["tiles"] : []),
        // Its words in the site's menu, where a link there leads to it.
        ...(linked.has(entry.key) ? ["menu"] : []),
      ],
    });
    const section: SectionContent = readTexts(
      ctx,
      null,
      partWhere,
      [],
      known.filter(
        (e) => e.key !== "items" && e.key !== "image" && e.key !== "fields" && e.key !== "tiles",
      ),
    );
    const fields = known.find((e) => e.key === "fields");
    const sectionFields =
      page?.pattern.kind === "landing"
        ? page.pattern.sections.find((s) => s.name === entry.key)?.calculator?.fields
        : undefined;
    if (fields && sectionFields)
      section.fields = readFieldTexts(ctx, fields.value, partWhere, sectionFields);
    const items = known.find((e) => e.key === "items");
    if (items && rules.items) {
      section.items = readItems(ctx, items.value, partWhere, rules.items);
      if (
        kind === "mediaText" &&
        (section.items.length > 3 || section.items.some((item) => !item.image))
      )
        ctx.error(
          items.value,
          "invalid-value",
          `The items of ${partWhere} are up to three extra pictures, each with an image and its alternative text.`,
        );
    }
    const image = known.find((e) => e.key === "image");
    if (image) {
      const read = readImage(ctx, image.value, `the image of ${partWhere}`, kind === "hero");
      if (read) section.image = read;
      const records = page?.sections.find((s) => s.name === entry.key && s.kind === "records");
      if (read && records && !recordsPicture(records, undefined))
        ctx.warning(
          image.keyNode,
          "invalid-value",
          `The image of ${partWhere} is not shown: a ${records.view} takes the section's width.`,
          `Take "image" out, or show the records as cards.`,
        );
    }
    // A tiles hero's tiles, by its shortcuts' pages: each a label and a picture.
    const tiles = known.find((e) => e.key === "tiles");
    if (tiles) {
      const shortcuts =
        page?.pattern.kind === "landing"
          ? (page.pattern.sections.find((s) => s.name === entry.key)?.shortcuts ?? [])
          : [];
      section.tiles = {};
      for (const tile of named(
        ctx,
        tiles.value,
        `the tiles of ${partWhere}`,
        shortcuts,
        "shortcut",
      )) {
        const at = `tile "${tile.key}" of ${partWhere}`;
        const parts = checkKeys(ctx, mapEntries(ctx, tile.value, at) ?? [], at, {
          textsOf: "That part",
          allowed: ["label", "image"],
        });
        const read: { label?: string; image?: ContentImage } = readTexts(
          ctx,
          null,
          at,
          [],
          parts.filter((p) => p.key === "label"),
        );
        const picture = parts.find((p) => p.key === "image");
        if (picture) {
          const pic = readImage(ctx, picture.value, `the image of ${at}`);
          if (pic) read.image = pic;
        }
        section.tiles[tile.key] = read;
      }
    }
    result.sections = { ...result.sections, [entry.key]: section };
  }
  return result;
}

/** Labels and help for a calculator's fields, by name. */
function readFieldTexts(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  fields: readonly { name: string }[],
): Record<string, FieldContent> {
  const result: Record<string, FieldContent> = {};
  for (const field of named(
    ctx,
    node,
    `the fields of ${where}`,
    fields.map((f) => f.name),
    "field",
    `The calculator of ${where}`,
  )) {
    result[field.key] = readTexts(
      ctx,
      field.value,
      `field "${field.key}" of the fields of ${where}`,
      ["label", "help"],
    );
  }
  return result;
}

/** A list of items, each a mapping of texts; a pricing plan's features are a list of texts. */
function readItems(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  allowed: string[],
): Record<string, string | string[] | ContentImage>[] {
  if (!isSeq(node)) {
    ctx.error(node, "invalid-value", `"items" of ${where} must be a list.`);
    return [];
  }
  return node.items.map((item, i) => {
    const itemWhere = `item ${i + 1} of ${where}`;
    const texts: Record<string, string | string[] | ContentImage> = {};
    for (const { key, value } of checkKeys(
      ctx,
      mapEntries(ctx, item as ParsedNode, itemWhere) ?? [],
      itemWhere,
      { allowed },
    )) {
      if (key === "image") {
        const image = readImage(ctx, value, `the image of ${itemWhere}`);
        if (image) texts[key] = image;
      } else if (key === "link") {
        const link = readString(ctx, value, `"link" of ${itemWhere}`);
        if (link !== undefined && !/^(\/|https?:\/\/|mailto:|tel:)/.test(link))
          ctx.error(
            value,
            "invalid-value",
            `"link" of ${itemWhere} must be a page's address like /pricing, or start with https://, mailto: or tel:.`,
          );
        else if (link !== undefined) texts[key] = link;
      } else if (key === "features" && isSeq(value)) {
        texts[key] = value.items.flatMap((f) => {
          const text = readString(ctx, f as ParsedNode, `a feature of ${itemWhere}`);
          return text === undefined ? [] : [text];
        });
      } else {
        const text = readString(ctx, value, `"${key}" of ${itemWhere}`);
        if (text !== undefined) texts[key] = text;
      }
    }
    return texts;
  });
}
