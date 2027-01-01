// A landing page's looks in the ux file (../ux.ts): its header's, and each of its sections' by
// the section's kind, with the list page a stage hero shows.

import { isScalar, isSeq, type ParsedNode } from "yaml";
import type { AuthIR } from "../auth.js";
import { checkKeys, mapEntries, type ParseContext, readNameList, readString } from "../context.js";
import { UxDefaultContext } from "../default-context.js";
import { DRAWING_NAME } from "../drawing.js";
import type { PageIR, SpecIR } from "../ir.js";
import { fieldOnlyOn } from "../look-plugins.js";
import { pageModel } from "../patterns.js";
import { missingIn, missingName } from "../plain.js";
import { drawsCards, HERO_ACROSS, SECTION_LOOKS } from "../section-looks.js";
import { sortableBy } from "../sections/list-keys.js";
import type { HeaderLook, PageUx, SectionLook } from "../ux.js";
import { HEADER_LOOKS } from "../ux-capabilities.js";
import type { BandAt, FieldAt } from "./contrast.js";
import { readFieldLook } from "./field-look.js";
import { cardLine, cardSpan, datesBy, weekBy } from "./fields.js";

/**
 * The list page a stage hero shows (look-breadth §3): the one named, if it is a list everyone
 * sees (not a page of the viewer's own or saved records), else (unsaid) the first such list page
 * in the navigation.
 */
export function stagePage(ir: SpecIR, named?: string): PageIR | undefined {
  // A list everyone sees: not one of a person's own records or their saved ones.
  const everyone = (p: PageIR | undefined) =>
    p?.pattern.kind === "crud" && !p.mine && p.favorites !== "only";
  if (named !== undefined) {
    const page = ir.pages.find((p) => p.id === named);
    return everyone(page) ? page : undefined;
  }
  return ir.navigation
    .flatMap((m) => m.pages)
    .map((id) => ir.pages.find((p) => p.id === id))
    .find(everyone);
}

/** A landing page's `header:` in the ux file, checked against HEADER_LOOKS. */
/**
 * What a header's look does not go with, in words, or nothing: a translucent bar shows what scrolls
 * under it, and a scrolling header has nothing under it; a floating bar is already the card a
 * compact one draws in to.
 */
export function headerPair(
  look: HeaderLook,
): { key: "position" | "compact"; text: string } | undefined {
  return (look.look === "translucent" || look.look === "translucent-own") &&
    look.position === "scrolling"
    ? {
        key: "position",
        text: "position: scrolling, which leaves nothing under it to show through",
      }
    : look.look === "floating-glass" && look.compact === "scroll"
      ? {
          key: "compact",
          text: "compact: scroll, since a floating bar is already the card it draws in to",
        }
      : undefined;
}

export function readHeaderLook(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
): HeaderLook {
  const at = `the header of ${where}`;
  const look: HeaderLook = {};
  let material: ParsedNode | null = null;
  const nodes: Record<string, ParsedNode | null> = {};
  for (const option of checkKeys(ctx, mapEntries(ctx, node, at) ?? [], at, {
    allowed: Object.keys(HEADER_LOOKS),
  })) {
    nodes[option.key] = option.value;
    if (option.key === "look") material = option.value;
    const values = HEADER_LOOKS[option.key] ?? [];
    const value = isScalar(option.value) ? option.value.value : undefined;
    if (typeof value !== "string" || !values.includes(value)) {
      ctx.error(
        option.value,
        "invalid-value",
        `"${option.key}" of ${at} is one of ${values.join(", ")}.`,
      );
      continue;
    }
    (look as Record<string, unknown>)[option.key] = value;
  }
  const pair = headerPair(look);
  // What the page says wins over a theme's default: a default position that clashes with the
  // page's own look is skipped (ctx.error on an inherited node skips it); else the look goes.
  const inherited = (at: ParsedNode | null) => ctx instanceof UxDefaultContext && ctx.inherited(at);
  if (pair && !inherited(material) && inherited(nodes[pair.key] ?? null)) {
    ctx.error(
      nodes[pair.key] ?? null,
      "invalid-value",
      `The theme's "${pair.key}: ${look[pair.key]}" of ${at} does not go with its "look: ${look.look}".`,
    );
    delete look[pair.key];
  } else if (pair) {
    ctx.error(
      material,
      "invalid-value",
      `"look: ${look.look}" of ${at} does not go with ${pair.text}.`,
    );
    delete look.look;
  }
  return look;
}

/**
 * A landing page's cards for its sections that draw cards (docs/design/look-plugins.md §5): page,
 * then section, the nearest winning; `none` stops it. Their contrast is checked where they end up
 * (checkGlass).
 */
export function inheritPageCards(
  ctx: ParseContext,
  page: string,
  spec: PageIR,
  result: PageUx,
  /** The cards passed on: the page's own, else the app's. */
  cards: string,
): void {
  const prepared = ctx instanceof UxDefaultContext ? ctx.prepared : undefined;
  for (const section of spec.sections.filter((s) => !s.own)) {
    const look = result.looks?.[section.name] ?? {};
    if (!drawsCards(section, look)) continue;
    const themed = prepared?.facts.find(
      (f) => f.page === page && f.section === section.name && f.path.at(-1) === "cards",
    );
    if (look.cards !== undefined && !themed) continue;
    if (themed && prepared) {
      // The page is nearer than the theme: the theme's cards show as masked.
      prepared.skipped.delete(themed);
      prepared.facts.splice(prepared.facts.indexOf(themed), 1);
      prepared.masked.push(themed);
    }
    result.looks = { ...result.looks, [section.name]: { ...look, cards } };
  }
}

/** A landing page's `sections:` in the ux file: each named section's look, checked by its kind. */
export function readSectionLooks(
  ctx: ParseContext,
  node: ParsedNode | null,
  page: PageIR,
  where: string,
  /** The bands given, for their contrast once the themes are read. */
  bands: BandAt[],
  /** The fields given, for their contrast once the themes are read. */
  fields: FieldAt[],
  ir: SpecIR,
  auth?: AuthIR,
): Record<string, SectionLook> {
  const looks: Record<string, SectionLook> = {};
  const sections = page.sections.filter((s) => !s.own);
  if (sections.length === 0) {
    ctx.error(
      node,
      "invalid-key",
      `"sections" are looks of a page's sections; ${page.id} has none.`,
    );
    return looks;
  }
  for (const entry of mapEntries(ctx, node, `"sections" of ${where}`) ?? []) {
    const section = sections.find((s) => s.name === entry.key);
    if (!section) {
      ctx.error(
        entry.keyNode,
        "unknown-section",
        `${page.id} has no section named "${entry.key}".`,
        ...missingIn(
          page.id,
          "section",
          entry.key,
          sections.map((s) => s.name),
        ),
      );
      continue;
    }
    const allowed = SECTION_LOOKS[section.kind] ?? {};
    const at = `the look of ${entry.key} on ${where}`;
    const look: SectionLook = {};
    const options = (mapEntries(ctx, entry.value, at) ?? []).filter((option) => {
      // The contact map was taken out (docs/design/contact-map.md): said with what to do.
      if (section.kind !== "contact" || option.key !== "map") return true;
      ctx.warning(
        option.keyNode,
        "removed-key",
        `"map" of ${at} is no longer read: a contact section shows its address and a link to a map. Take "map" out.`,
      );
      return false;
    });
    for (const option of checkKeys(ctx, options, at, {
      allowed: Object.keys(allowed),
    })) {
      if (option.key === "field") {
        const field = readFieldLook(ctx, option.value, `"field" of ${at}`);
        if (field !== undefined) look.field = field;
        continue;
      }
      const values = allowed[option.key];
      if (values === "page") {
        // A list page of the app, for a stage hero; read with the layout below.
        const name = readString(ctx, option.value, `"${option.key}" of ${at}`);
        if (name !== undefined) (look as Record<string, unknown>)[option.key] = name;
        continue;
      }
      if (values === "models") {
        // The spec's models, each counted; on a public page, only ones visitors may read.
        const open = auth?.public.pages.includes(page.id);
        const models: string[] = [];
        for (const { name, at: modelAt } of readNameList(
          ctx,
          option.value,
          `"${option.key}" of ${at}`,
        )) {
          if (!ir.models.some((m) => m.name === name))
            ctx.error(
              modelAt,
              "unknown-model",
              `There is no model named "${name}".`,
              ...missingName(
                "model",
                name,
                ir.models.map((m) => m.name),
              ),
            );
          else if (open && !auth?.public.read.includes(name))
            ctx.error(
              modelAt,
              "invalid-value",
              `${page.id} is public, and visitors may not read ${name}: its count would show what they may not see.`,
            );
          else if (!models.includes(name)) models.push(name);
        }
        if (models.length) (look as Record<string, unknown>)[option.key] = models;
        continue;
      }
      if (values === "drawing") {
        // Whether the project has it, and it fits the records, is said where both are read
        // (drawn-section.ts): without it the section is its ordinary self, so it is no fault here.
        const name = readString(ctx, option.value, `"${option.key}" of ${at}`);
        if (name === undefined) continue;
        if (DRAWING_NAME.test(name)) look.drawing = name;
        else
          ctx.error(
            option.value,
            "invalid-value",
            `"${option.key}" of ${at} is a drawing's name, like "pinned-cards-v1" for drawings/pinned-cards-v1.yml.`,
          );
        continue;
      }
      if (values === "fields" && isSeq(option.value)) {
        // Two or three of the model's fields; which ones go together is checked with the model below.
        const names = readNameList(ctx, option.value, `"${option.key}" of ${at}`);
        (look as Record<string, unknown>)[option.key] = names.map(({ name }) => name);
        continue;
      }
      const value = isScalar(option.value) ? option.value.value : undefined;
      // No wash at all would leave the hero's text on a bare photograph.
      if (section.kind === "hero" && option.key === "overlay" && value === "none") {
        ctx.error(
          option.value,
          "invalid-value",
          `The text of ${at.replace("the look of ", "")} stands on the picture; brand, dark or paper keeps it readable.`,
        );
        continue;
      }
      const text =
        values === "text" || values === "fields" || values === "unit" || values === "sort";
      const valid = text
        ? (values === "unit" && value === false) || (typeof value === "string" && !!value.trim())
        : values?.includes(value as string | number | boolean);
      if (!valid) {
        ctx.error(
          option.value,
          "invalid-value",
          values === "unit"
            ? `"${option.key}" of ${at} is a unit or false.`
            : text
              ? `"${option.key}" of ${at} is a text.`
              : `"${option.key}" of ${at} is one of ${values?.join(", ")}.`,
        );
        continue;
      }
      (look as Record<string, unknown>)[option.key] = value;
    }
    // A hero's wash goes with a picture under the text; its line from the contact section needs one.
    if (section.kind === "hero") {
      const overlay = options.find((o) => o.key === "overlay");
      if (look.overlay && look.layout !== "cover" && look.layout !== "photo") {
        delete look.overlay;
        ctx.error(
          overlay?.keyNode ?? null,
          "invalid-key",
          `"overlay" goes with cover or photo, where the text stands on the picture.`,
        );
      }
      if (look.phoneFocal && !HERO_ACROSS.includes(look.layout ?? "")) {
        delete look.phoneFocal;
        ctx.error(
          options.find((o) => o.key === "phoneFocal")?.keyNode ?? null,
          "invalid-key",
          `"phoneFocal" goes with ${HERO_ACROSS.join(", ")}, where the picture is cut to the hero's shape.`,
        );
      }
      // A field stands behind text on the page's own surface: a plain hero (a centered one
      // stands on its picture).
      if (look.field && look.field !== "none" && look.layout !== "plain") {
        delete look.field;
        ctx.error(
          options.find((o) => o.key === "field")?.keyNode ?? null,
          "invalid-key",
          `"field" goes with a plain hero, where the text stands on the page's own surface.`,
        );
      }
      // The stage: the list page named, or the navigation's first, which visitors of a public
      // page may read.
      const stageOption = options.find((o) => o.key === "stage");
      if (look.stage !== undefined && look.layout !== "stage") {
        ctx.error(stageOption?.keyNode ?? null, "invalid-key", `"stage" goes with layout: stage.`);
        delete look.stage;
      } else if (look.layout === "stage") {
        const shown = stagePage(ir, look.stage);
        if (look.stage !== undefined && !shown)
          ctx.error(
            stageOption?.value ?? null,
            "invalid-value",
            `${look.stage} is not a list everyone sees; the stage shows one (${
              ir.pages
                .filter((p) => stagePage(ir, p.id))
                .map((p) => p.id)
                .join(", ") || "none here"
            }).`,
          );
        else if (!shown)
          ctx.error(
            options.find((option) => option.key === "layout")?.value ?? entry.value,
            "invalid-value",
            `The stage shows a list page, and the app has none in its navigation.`,
          );
        else if (
          auth?.public.pages.includes(page.id) &&
          !auth.public.read.includes(pageModel(shown) ?? "")
        )
          ctx.error(
            stageOption?.value ??
              options.find((option) => option.key === "layout")?.value ??
              entry.value,
            "invalid-value",
            `${page.id} is public, and visitors may not read ${pageModel(shown)}: the stage would show what they may not see.`,
          );
        else {
          // The same records twice on one page (a warning; a section with a where of its own shows others).
          const again = page.sections.find(
            (s) =>
              s.kind === "records" &&
              s.model === pageModel(shown) &&
              !Object.keys(s.where ?? {}).length,
          );
          if (again) {
            const at =
              stageOption?.value ??
              options.find((option) => option.key === "layout")?.value ??
              entry.value;
            ctx.warning(
              at,
              "stage-repeats",
              `The hero shows the first records of ${shown.id}; the ${again.name} section lists them again below.`,
              `Remove the ${again.name} section, or give it a where of its own.`,
            );
            // On the layout's own node when no stage is named and the layout is a theme's default
            // (a theme names no stage): the default is skipped with this reason instead of a
            // warning nowhere in the file, and the hero falls back to its own layout here, so what
            // is recorded as skipped is not drawn.
            if (ctx instanceof UxDefaultContext && ctx.inherited(at)) delete look.layout;
          }
        }
      }
      if (look.eyebrow && !page.sections.some((s) => s.kind === "contact")) {
        const eyebrow = options.find((o) => o.key === "eyebrow");
        delete look.eyebrow;
        ctx.error(
          eyebrow?.keyNode ?? null,
          "invalid-key",
          `"eyebrow" reads the contact section's ${eyebrow && isScalar(eyebrow.value) ? eyebrow.value.value : "details"}; ${page.id} has no contact section.`,
        );
      }
    }
    // Columns a layout does not have: an FAQ's accordion is one column, records as a list rows.
    if (section.kind === "faq" && look.columns !== undefined && look.layout !== "list")
      ctx.warning(
        options.find((option) => option.key === "columns")?.value ?? entry.value,
        "invalid-value",
        `"columns" of ${at} is for the list layout; ${look.layout === "rows" ? "rows have one question each" : "the accordion is one column"}.`,
        `Add layout: list (setSectionLook ${page.id} ${entry.key} layout list).`,
      );
    if (
      section.kind === "records" &&
      look.columns !== undefined &&
      (look.layout === "list" || look.layout === "ledger" || look.layout === "week")
    )
      ctx.warning(
        options.find((option) => option.key === "columns")?.value ?? entry.value,
        "invalid-value",
        `"columns" of ${at} is for cards and a grid; a list, a ledger or a week is one row per record.`,
      );
    // What stands side by side in the two thirds a heading beside it leaves.
    const most = section.kind === "faq" ? 2 : 3;
    if (
      look.heading === "aside" &&
      (look.columns ?? 0) > most &&
      (section.kind === "faq"
        ? look.layout === "list"
        : section.kind === "records" && ["cards", "grid", "dates"].includes(look.layout ?? "cards"))
    ) {
      const columns = options.find((option) => option.key === "columns")?.value ?? entry.value;
      const heading = options.find((option) => option.key === "heading")?.value ?? null;
      const message = `"columns" of ${at} is ${most} at most beside its heading, which leaves two thirds of the width.`;
      // On a theme's default this skips it, with the message as its reason.
      ctx.warning(columns, "invalid-value", message);
      // The theme's columns beside the owner's heading: said on the heading's line, theirs to
      // change. Where the theme gives both, there is no line to say it on.
      const inherited = (node: ParsedNode | null) =>
        ctx instanceof UxDefaultContext && ctx.inherited(node);
      if (inherited(columns) && heading && !inherited(heading))
        ctx.warning(
          heading,
          "invalid-value",
          message,
          `The theme gives ${look.columns} columns: setSectionLook ${page.id} ${entry.key} columns ${most}.`,
        );
    }
    // A week and dates place each record by a date: the one `by` names, else the model's first.
    if (section.kind === "records") {
      const model = ir.models.find((m) => m.name === section.model);
      if (look.figure !== undefined && look.layout !== "ledger" && look.layout !== "dates") {
        ctx.error(entry.value, "invalid-key", `"figure" goes with layout: ledger or dates.`);
        delete look.figure;
      }
      if (look.by !== undefined && look.layout !== "week" && look.layout !== "dates") {
        ctx.error(entry.value, "invalid-key", `"by" goes with layout: week or dates.`);
        delete look.by;
      } else if (
        model &&
        ((look.layout === "week" && !weekBy(model, look.by)) ||
          (look.layout === "dates" && !datesBy(model, look)))
      ) {
        const stored = look.layout === "dates" ? "stored " : "";
        ctx.error(
          options.find((option) => option.key === (look.by === undefined ? "layout" : "by"))
            ?.value ?? entry.value,
          "invalid-value",
          look.by === undefined
            ? `${stored ? "Dates need" : "A week needs"} a ${stored}date to place each record by; ${model.name} has none.`
            : `"by" needs a ${stored}date or date-time field of ${model.name}: ${look.by} is not one.`,
        );
        delete look.by;
      }
      // An order of the section's own. Only a stored value is one: a reference or a file may be
      // kept from a visitor who reads the record, and an order by it would tell them of it.
      if (look.sort !== undefined && model) {
        const at = options.find((option) => option.key === "sort")?.value ?? entry.value;
        const name = look.sort.replace(/^-/, "");
        const field = model.fields.find((f) => f.name === name);
        const layoutAt = options.find((option) => option.key === "layout")?.value ?? null;
        const byDate = look.layout === "week" || look.layout === "dates";
        const calendar = section.view === "calendar";
        if (!field || !sortableBy(field)) {
          if (field)
            ctx.error(
              at,
              "invalid-value",
              `"sort" needs a stored field of ${model.name} with an order (a name, a number, a date, a choice): ${name} is not one.`,
            );
          else
            ctx.error(
              at,
              "unknown-field",
              `${model.name} has no field named "${name}" to sort by.`,
              ...missingIn(
                model.name,
                "field",
                name,
                model.fields.filter(sortableBy).map((f) => f.name),
              ),
            );
          delete look.sort;
        } else if (
          byDate &&
          !calendar &&
          ctx instanceof UxDefaultContext &&
          ctx.inherited(layoutAt)
        ) {
          // The section's own order stands, and the theme's layout, which has another, is skipped.
          ctx.error(
            layoutAt,
            "invalid-value",
            `The theme's "layout: ${look.layout}" goes by a date, and ${entry.key} on ${where} has an order of its own.`,
          );
          delete look.layout;
        } else if (byDate || calendar) {
          ctx.error(
            at,
            "invalid-key",
            `"sort" goes with cards, a list, a grid, a ledger or a table; a week, dates and a calendar go by their date.`,
          );
          delete look.sort;
        }
      }
      // A card's second line names a field of the model that reads as words, a start and an end, or a few short ones.
      if (look.line !== undefined && model && !cardLine(model, look.line)) {
        ctx.error(
          options.find((option) => option.key === "line")?.value ?? entry.value,
          "invalid-value",
          Array.isArray(look.line)
            ? `"line" as a list is two or three short fields of ${model.name}, each once (a line of text, a choice, a number, an amount, an address or a date), where two dates, or two date-times, are a start and an end: not ${look.line.join(", ") || "none"}.`
            : `"line" needs a field of ${model.name} shown as words, a number, an amount or a date: ${look.line} is not one.`,
        );
        delete look.line;
      }
      // An end is asked for in the query, so a computed one would end the record at its start.
      if (look.layout === "dates" && model && Array.isArray(look.line)) {
        const [first, end] = cardSpan(cardLine(model, look.line)) ?? [];
        if (end?.formula && first === datesBy(model, look)?.starts) {
          ctx.error(
            options.find((option) => option.key === "line")?.value ?? entry.value,
            "invalid-value",
            `"line" of dates needs a stored end: ${end.name} of ${model.name} is computed.`,
          );
          delete look.line;
        }
      }
    }
    // A mediaText's field is dark, on an inverse band; a call to action's light field is on the
    // page's own surface, in place of its primary box, under no band.
    const field = look.field && look.field !== "none" ? look.field : undefined;
    if (field && section.kind !== "hero") {
      const fieldNode = options.find((o) => o.key === "field");
      const only = fieldOnlyOn(field);
      const refused =
        only && section.kind !== only
          ? `"field: ${field}" goes with a plain ${only} only.`
          : section.kind === "mediaText"
            ? look.band !== "inverse" && `"field" on a mediaText goes with band: inverse.`
            : look.band !== undefined &&
              look.band !== "none" &&
              `"field" on a call to action goes with no band.`;
      if (refused) {
        delete look.field;
        ctx.error(fieldNode?.keyNode ?? null, "invalid-key", refused);
      } else
        fields.push({
          page: page.id,
          section: entry.key,
          look: field,
          tone: section.kind === "mediaText" ? "dark" : "light",
          node: fieldNode?.value ?? entry.value,
        });
    } else if (field)
      fields.push({
        page: page.id,
        section: entry.key,
        look: field,
        tone: "light",
        node: options.find((o) => o.key === "field")?.value ?? entry.value,
      });
    if (look.band && look.band !== "none")
      bands.push({
        page: page.id,
        section: entry.key,
        band: look.band,
        node: options.find((option) => option.key === "band")?.value ?? entry.value,
      });
    looks[entry.key] = look;
  }
  return looks;
}

/**
 * Whether a section takes a field, and its tone there: a plain hero and a call to action under no
 * band on the page's own surface (light), a mediaText on an inverse band (dark).
 */
export function fieldTone(kind: string, look: SectionLook): "light" | "dark" | undefined {
  if (kind === "hero") return look.layout === "plain" ? "light" : undefined;
  if (kind === "mediaText") return look.band === "inverse" ? "dark" : undefined;
  if (kind === "callToAction") return !look.band || look.band === "none" ? "light" : undefined;
  return undefined;
}

/**
 * A landing page's field for its sections (docs/design/look-plugins.md §5): app (the theme's
 * defaults), then page, then section, the nearest winning; `none` stops it. A section's own field
 * wins; the page's masks the theme's. A section that takes no field where it stands skips it,
 * silently. Each field given is checked for contrast as the section's own are.
 */
export function inheritPageField(
  ctx: ParseContext,
  page: string,
  spec: PageIR,
  result: PageUx,
  node: ParsedNode | null,
  fields: FieldAt[],
  /** The field passed on: the page's own, else the app's. */
  field: string,
): void {
  const prepared = ctx instanceof UxDefaultContext ? ctx.prepared : undefined;
  for (const section of spec.sections.filter((s) => !s.own)) {
    const look = result.looks?.[section.name] ?? {};
    const themed = prepared?.facts.find(
      (f) => f.page === page && f.section === section.name && f.path.at(-1) === "field",
    );
    if (look.field !== undefined && !themed) continue;
    if (themed && prepared) {
      // The page's field is nearer than the theme's: the theme's shows as masked, also when it
      // was skipped here (else the end of the read would take away the page's field with it).
      prepared.skipped.delete(themed);
      prepared.facts.splice(prepared.facts.indexOf(themed), 1);
      prepared.masked.push(themed);
      delete look.field;
      const at = fields.findIndex((f) => f.page === page && f.section === section.name);
      if (at >= 0) fields.splice(at, 1);
    }
    const tone = fieldTone(section.kind, look);
    const only = field === "none" ? undefined : fieldOnlyOn(field);
    if (field === "none" || !tone || (only && section.kind !== only)) continue;
    look.field = field;
    result.looks = { ...result.looks, [section.name]: look };
    fields.push({ page, section: section.name, look: field, tone, node });
  }
}

/**
 * Cards a section says where it draws none as it is laid out (a split hero, records as a list):
 * kept in the file, left out of what is drawn and checked, so changing the layout back brings them.
 */
export function dropUndrawnCards(spec: PageIR, result: PageUx): void {
  for (const section of spec.sections.filter((s) => !s.own)) {
    const look = result.looks?.[section.name];
    if (look?.cards !== undefined && !drawsCards(section, look)) delete look.cards;
  }
}
