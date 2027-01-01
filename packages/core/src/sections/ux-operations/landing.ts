// The ux file's landing page operations (../ux-operations.ts): a page's frame, a landing page's
// width and its sections' looks.

import { cutoutLayout } from "../../cutout.js";
import { NO_DRAWING } from "../../drawing.js";
import { drawingAsks, undrawable } from "../../drawn-section.js";
import type { LandingSection } from "../../ir.js";
import { CARDS_LOOKS, FIELD_LOOKS, HEADER_MATERIALS } from "../../look-plugins.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { called, noSection, noSuch } from "../../plain.js";
import { HERO_ACROSS } from "../../section-looks.js";
import { type FieldLookSetting, fieldLookObject } from "../../ux/field-look.js";
import {
  HEADER_LOOKS,
  hasSite,
  SECTION_LOOKS,
  type SectionLook,
  SITE_HEADER_PARTS,
  type SiteHeaderPart,
} from "../../ux.js";
import { UX_CAPABILITIES } from "../../ux-capabilities.js";

const lookArgument = (description: string) => ({
  ...fieldLookObject,
  type: ["string", "object"],
  description,
});

export const removeLookOverride: Operation<{ page: string; section?: string }> = {
  name: "removeLookOverride",
  sets: [
    "smithable.ux.yml:pages.*.theme",
    "smithable.ux.yml:pages.*.field",
    "smithable.ux.yml:pages.*.cards",
    "smithable.ux.yml:pages.*.header",
    "smithable.ux.yml:pages.*.sections.*",
  ],
  summary: "Remove the saved Look settings of one page or section so it inherits again.",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: { type: "string", description: "The section's name. Omit to reset the page only." },
    },
  },
  positional: ["page", "section"],
  describe: ({ page, section }) =>
    section === undefined
      ? `Remove the look of ${page}`
      : `Remove the look of ${section} on ${page}`,
  destructive: () => false,
  apply({ ux }, { page, section }, ir) {
    const found = ir.pages.find((entry) => entry.id === page);
    if (!found) throw noSuch("page", page, ir);
    const path = ["pages", page];
    let keys: readonly string[] = ["theme", "field", "cards", "header"];
    if (section !== undefined) {
      const kind = found.sections.find((entry) => entry.name === section && !entry.own)?.kind;
      if (!kind) throw noSection(page, section, ir, `${page} has no section named "${section}".`);
      path.push("sections", section);
      keys = Object.keys(SECTION_LOOKS[kind] ?? {}).filter((key) => key !== "columns");
    }
    const saved = keys.filter((key) => ux.has([...path, key]));
    if (!saved.length) throw new OperationError("This look no longer has saved overrides.");
    for (const key of saved) ux.put([...path, key], undefined, { prune: 0 });
    return [];
  },
};

export const setFrame: Operation<{ page: string; frame: "site" | "app" | "none" | "default" }> = {
  name: "setFrame",
  sets: ["smithable.ux.yml:pages.*.frame"],
  summary:
    "Which frame a page shows in: site (the public frame with the top menu), app (the workspace with the side menu) or none (the page alone); default returns to its kind's.",
  schema: {
    type: "object",
    required: ["page", "frame"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      frame: {
        type: "string",
        enum: ["site", "app", "none", "default"],
        description:
          "site: the public frame; app: the workspace; none: no menu and no header; default: the page kind's own.",
      },
    },
  },
  positional: ["page", "frame"],
  describe: ({ page, frame }) =>
    frame === "default"
      ? `Show the ${page} page in its usual frame`
      : `Show the ${page} page ${frame === "none" ? "alone, without a frame" : `in the ${frame} frame`}`,
  destructive: () => false,
  apply({ ux }, { page, frame }, ir) {
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    ux.put(["pages", page, "frame"], frame === "default" ? undefined : frame, { prune: 0 });
    return [];
  },
};

export const setLandingWidth: Operation<{
  page: string;
  width: "contained" | "wide" | "full" | "inherit";
}> = {
  name: "setLandingWidth",
  sets: ["smithable.ux.yml:pages.*.width"],
  summary:
    "How wide a landing page's content runs: contained (72rem, the default), wide (80rem) or full (edge to edge). contained keeps an explicit choice; inherit leaves it to the theme.",
  schema: {
    type: "object",
    required: ["page", "width"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      width: {
        enum: [...UX_CAPABILITIES.width.values, "inherit"],
        description: "contained, wide, full, or inherit.",
      },
    },
  },
  positional: ["page", "width"],
  describe: ({ page, width }) =>
    width === "inherit"
      ? `Inherit the page width of ${page} from its theme`
      : `Run the ${page} page's content ${width === "full" ? "edge to edge" : width}`,
  destructive: () => false,
  apply(editors, { page, width }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    if (!found) throw noSuch("page", page, ir);
    if (found.pattern.kind !== "landing")
      throw new OperationError(`A width is for a landing page; ${page} is not one.`);
    editors.ux.put(["pages", page, "width"], width === "inherit" ? undefined : width, { prune: 0 });
    return [];
  },
};

/** A landing section's look (docs/design/look.md §1.4), e.g. a split hero or a carousel. */
/**
 * The app's looks for every landing page (docs/design/look-plugins.md §5): its sections' field
 * and cards and its header's look, under what a page or a section says; default removes the key.
 */
export const setAppLook: Operation<{ slot: string; look: string | FieldLookSetting }> = {
  name: "setAppLook",
  sets: [
    "smithable.ux.yml:field",
    "smithable.ux.yml:field.*",
    "smithable.ux.yml:cards",
    "smithable.ux.yml:header.look",
  ],
  summary: `Give every landing page a look, under what a page or a section says of its own: field (${FIELD_LOOKS.join(", ")}) behind the sections that take one, cards (${CARDS_LOOKS.join(", ")}) for the sections that draw cards, or header (${HEADER_MATERIALS.join(", ")}) for the top bar; none stops it, "default" removes it.`,
  schema: {
    type: "object",
    required: ["slot", "look"],
    additionalProperties: false,
    properties: {
      slot: { type: "string", enum: ["field", "cards", "header"] },
      look: lookArgument(
        "A look the slot takes, or default to remove the app's. A field also takes a look map.",
      ),
    },
  },
  positional: ["slot", "look"],
  describe: ({ slot, look }) => {
    const name = typeof look === "string" ? look : look.look;
    return look === "default" || look === "inherit"
      ? `Leave the landing pages without the app's ${slot === "header" ? "header look" : slot}`
      : `Give every landing page's ${slot === "field" ? "sections the" : slot === "cards" ? "sections" : "header the"} ${name}${slot === "cards" ? " cards" : slot === "field" ? " field" : " look"}`;
  },
  destructive: () => false,
  apply(editors, { slot, look }) {
    const looks: readonly string[] =
      slot === "field" ? FIELD_LOOKS : slot === "cards" ? CARDS_LOOKS : HEADER_MATERIALS;
    const reset = look === "default" || look === "inherit";
    if (!["field", "cards", "header"].includes(slot))
      throw new OperationError(`The app's looks are field, cards and header; not "${slot}".`);
    if (typeof look !== "string" && slot !== "field")
      throw new OperationError("Only a field takes a look map.");
    if (!reset && !looks.includes(typeof look === "string" ? look : look.look))
      throw new OperationError(`The app's ${slot} is one of ${looks.join(", ")}.`);
    editors.ux.put(slot === "header" ? ["header", "look"] : [slot], reset ? undefined : look, {
      prune: 0,
    });
    return [];
  },
};

const HEADER_PART_WORDS = {
  bar: "the public site's top bar",
  menu: "the page menu in the public site's top bar",
  signIn: "Sign in to visitors in the public site's top bar",
} as const;

/** What the public site's header shows (page-sections.md §4); a part shown is written as nothing. */
export const setSiteHeader: Operation<{ part: SiteHeaderPart; shown: "show" | "hide" }> = {
  name: "setSiteHeader",
  sets: SITE_HEADER_PARTS.map((part) => `smithable.ux.yml:header.${part}`),
  summary:
    "Show or hide the public site's top bar (bar), only its menu of pages (menu), or only its Sign in (signIn). The footer keeps the pages, /sign-in keeps working, and who may sign in does not change; bar keeps the other two choices for when it is shown again.",
  schema: {
    type: "object",
    required: ["part", "shown"],
    additionalProperties: false,
    properties: {
      part: {
        type: "string",
        enum: [...SITE_HEADER_PARTS],
        description: "bar: the whole top bar; menu: its menu of pages; signIn: its Sign in.",
      },
      shown: { type: "string", enum: ["show", "hide"], description: "show (the default) or hide." },
    },
  },
  positional: ["part", "shown"],
  describe: ({ part, shown }) =>
    `${shown === "hide" ? "Hide" : "Show"} ${HEADER_PART_WORDS[part] ?? part}`,
  destructive: () => false,
  apply({ ux }, { part, shown }, ir) {
    if (!SITE_HEADER_PARTS.includes(part))
      throw new OperationError(`The header's parts are ${SITE_HEADER_PARTS.join(", ")}.`);
    if (shown !== "show" && shown !== "hide")
      throw new OperationError(`"${String(shown)}" is not show or hide.`);
    if (!hasSite(ir, (page) => ux.get(["pages", page, "frame"])))
      throw new OperationError(
        "This app has no public site: no landing page and no page in the site's frame (setFrame <page> site).",
      );
    ux.put(["header", part], shown === "hide" ? false : undefined, { prune: 0 });
    return [];
  },
};

/** The footer's line about Smithable: off takes the key away, which is no line. */
export const setBuiltWith: Operation<{ value: "on" | "off" }> = {
  name: "setBuiltWith",
  sets: ["smithable.ux.yml:builtWith"],
  summary:
    'Show (on) or remove (off) the line "Built with Smithable", a link to smithable.ai, in the footer of the public site.',
  schema: {
    type: "object",
    required: ["value"],
    additionalProperties: false,
    properties: {
      value: { type: "string", enum: ["on", "off"], description: "on, or off (no line)." },
    },
  },
  positional: ["value"],
  describe: ({ value }) =>
    `${value === "off" ? "Remove" : "Show"} "Built with Smithable" in the public site's footer`,
  destructive: () => false,
  apply({ ux }, { value }) {
    if (value !== "on" && value !== "off")
      throw new OperationError(`"${String(value)}" is not on or off.`);
    ux.put(["builtWith"], value === "on" ? true : undefined, { prune: 0 });
    return [];
  },
};

export const setSectionLook: Operation<{
  page: string;
  section: string;
  key: string;
  value: string | FieldLookSetting;
}> = {
  name: "setSectionLook",
  summary:
    'Choose how a landing section looks, e.g. hero layout split|centered|plain|cover|photo, records layout cards|list|grid, features/records/gallery columns 2-6, faq layout accordion|list|rows (rows: each answer beside its question) and in a list columns 1|2|4, callToAction layout standard|picture|contact (beside the words: nothing, its picture, or its button with the contact details), records, text and faq heading above|aside (aside: the title beside the content on a wide screen), any section but the hero and footer band none|muted|inverse|primary and edge straight|curve|slant (set curve or slant on the upper of two plain bands of different colours, never against a photograph, at most twice per page; use text heading aside for a short text with a short heading. When the page ends with a way to get in touch, choose callToAction layout contact for contact details or picture for an available picture. Prefer the usual FAQ list. Choose faq rows for short questions with longer answers, or a list of 4 columns for four brief pairs that fit side by side); a plain hero, an inverse mediaText or a call to action field none|aurora|rays-soft|rays-bold|soft-pools; a hero, features, records, testimonials, pricing or contact section cards none|glass-frosted|glass-clear (section "page": a field or cards for every section of the page that takes them); and a landing page\'s header (section "header": the top bar with the app\'s name and menu) position sticky (the default: the menu sticks and stays at the top when the page scrolls) or scrolling, away with the page, and look none|translucent|floating-glass ("default" removes it).',
  sets: [
    "smithable.ux.yml:pages.*.sections.*.rhythm",
    "smithable.ux.yml:pages.*.sections.*.fit",
    "smithable.ux.yml:pages.*.sections.*.aspect",
    "smithable.ux.yml:pages.*.sections.*.focal",
    "smithable.ux.yml:pages.*.sections.*.phoneFocal",
    "smithable.ux.yml:pages.*.sections.*.measure",
    "smithable.ux.yml:pages.*.sections.*.layout",
    "smithable.ux.yml:pages.*.sections.*.image",
    "smithable.ux.yml:pages.*.sections.*.band",
    "smithable.ux.yml:pages.*.sections.*.edge",
    "smithable.ux.yml:pages.*.sections.*.overlay",
    "smithable.ux.yml:pages.*.sections.*.field",
    "smithable.ux.yml:pages.*.sections.*.field.*",
    "smithable.ux.yml:pages.*.sections.*.mark",
    "smithable.ux.yml:pages.*.sections.*.eyebrow",
    "smithable.ux.yml:pages.*.sections.*.facts",
    "smithable.ux.yml:pages.*.sections.*.stage",
    "smithable.ux.yml:pages.*.sections.*.height",
    "smithable.ux.yml:pages.*.sections.*.columns",
    "smithable.ux.yml:pages.*.sections.*.heading",
    "smithable.ux.yml:pages.*.sections.*.by",
    "smithable.ux.yml:pages.*.sections.*.figure",
    "smithable.ux.yml:pages.*.sections.*.line",
    "smithable.ux.yml:pages.*.sections.*.sort",
    "smithable.ux.yml:pages.*.sections.*.highlight",
    "smithable.ux.yml:pages.*.sections.*.cards",
    "smithable.ux.yml:pages.*.sections.*.drawing",
    "smithable.ux.yml:pages.*.field",
    "smithable.ux.yml:pages.*.field.*",
    "smithable.ux.yml:pages.*.cards",
    "smithable.ux.yml:pages.*.header.position",
    "smithable.ux.yml:pages.*.header.over",
    "smithable.ux.yml:pages.*.header.compact",
    "smithable.ux.yml:pages.*.header.look",
  ],
  schema: {
    type: "object",
    required: ["page", "section", "key", "value"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: {
        type: "string",
        description:
          "The section's name, e.g. hero; \"header\" for the page's header; \"page\" for the page's field or cards, its sections' default.",
      },
      key: {
        type: "string",
        description:
          "layout, image, columns, highlight, band or edge, as the section takes (records, text and faq also heading; records also sort, and image for where their picture stands, right, left or behind, when the app has a picture that shows what the list is about; a ledger and dates also figure for a unit or false; a hero also overlay, phoneFocal, mark, eyebrow and facts; a hero, mediaText or callToAction field; a section that draws cards, cards; records shown as cards, drawing); position, over, compact or look for the header.",
      },
      value: lookArgument(
        'A value the key allows, a look map for a field, models for a hero\'s facts ("Instructor ClassType"), a field, two or three short ones ("price place") or a start and an end ("startsAt endsAt") for a records section\'s line, a field or "-field" (largest or latest first) for its sort, or "default".',
      ),
    },
  },
  positional: ["page", "section", "key", "value"],
  describe: ({ page, section, key, value: choice }) => {
    const value = typeof choice === "string" ? choice : choice.look;
    return section === "page" && (key === "field" || key === "cards")
      ? value === "default" || value === "inherit"
        ? `Leave the sections of ${page} without ${key === "field" ? "a field" : "cards"} of the page's`
        : `Give the sections of ${page} the ${value} ${key === "field" ? "field" : "cards"}`
      : section === "header"
        ? value === "default"
          ? `Show the header of ${page} with its own ${key}`
          : `Show the header of ${page} with ${key} ${value}`
        : value === "default"
          ? `Show the ${section} section of ${page} with its own ${key}`
          : `Show the ${section} section of ${page} with ${key} ${value}`;
  },
  destructive: () => false,
  apply(editors, { page, section, key, value: choice }, ir) {
    if (typeof choice !== "string" && key !== "field")
      throw new OperationError("Only a field takes a look map.");
    const value = typeof choice === "string" ? choice : choice.look;
    const found = ir.pages.find((p) => p.id === page);
    if (!found) throw noSuch("page", page, ir);
    // The header is the landing page's frame's, beside its sections (unless a section has its name).
    if (section === "header" && !found.sections.some((s) => s.name === section && !s.own)) {
      if (found.pattern.kind !== "landing")
        throw new OperationError(`A header's look is for a landing page; ${page} is not one.`);
      const values = HEADER_LOOKS[key];
      if (!values)
        throw new OperationError(
          `A header has no "${key}": it takes ${Object.keys(HEADER_LOOKS).join(", ")}.`,
        );
      if (value !== "default" && value !== "inherit" && !values.includes(value))
        throw new OperationError(`"${key}" of a header is one of ${values.join(", ")}.`);
      editors.ux.put(
        ["pages", page, "header", key],
        // Explicit none masks a theme-provided over: hero.
        value === "default" || value === "inherit" ? undefined : value,
        { prune: 0 },
      );
      return [];
    }
    // The page's field or cards, for every section of it that takes them (look-plugins.md §5).
    if (section === "page" && !found.sections.some((s) => s.name === section && !s.own)) {
      if (found.pattern.kind !== "landing")
        throw new OperationError(`A field is for a landing page's sections; ${page} is not one.`);
      const values: readonly string[] | undefined =
        key === "field" ? FIELD_LOOKS : key === "cards" ? CARDS_LOOKS : undefined;
      if (!values)
        throw new OperationError(
          `A page takes "field" or "cards" here, the default of its sections.`,
        );
      if (value !== "default" && value !== "inherit" && !values.includes(value))
        throw new OperationError(`"${key}" of a page is one of ${values.join(", ")}.`);
      editors.ux.put(
        ["pages", page, key],
        value === "default" || value === "inherit" ? undefined : choice,
        { prune: 0 },
      );
      return [];
    }
    const kind = found.sections.find((s) => s.name === section && !s.own)?.kind;
    if (!kind) throw noSection(page, section, ir, `${page} has no section named "${section}".`);
    const allowed = SECTION_LOOKS[kind]?.[key];
    if (!allowed)
      throw new OperationError(
        `A ${kind} section has no "${key}"${SECTION_LOOKS[kind] ? `: it takes ${Object.keys(SECTION_LOOKS[kind] ?? {}).join(", ")}` : ""}.`,
      );
    // A list of models (a hero's facts): the ux check says whether each may be counted there.
    if (allowed === "models") {
      const models =
        value === "default" || value === "inherit" ? [] : value.split(/[\s,]+/).filter(Boolean);
      editors.ux.put(
        ["pages", page, "sections", section, key],
        models.length ? models : undefined,
        { prune: 0 },
      );
      return [];
    }
    // One field, two or three, or a card's start and end: the ux check says whether the line can be them.
    if (allowed === "fields") {
      const fields =
        value === "default" || value === "inherit" ? [] : value.split(/[\s,]+/).filter(Boolean);
      editors.ux.put(
        ["pages", page, "sections", section, key],
        fields.length > 1 ? fields : fields[0],
        { prune: 0 },
      );
      return [];
    }
    // One of the project's drawings, which must be able to draw the section's records.
    if (allowed === "drawing") {
      const off = NO_DRAWING.includes(value);
      const drawing = off ? undefined : editors.drawings.get(value);
      if (!off && !drawing)
        throw new OperationError(
          `The project has no drawing "${value}"${editors.drawings.names.length ? `: it has ${editors.drawings.names.join(", ")}` : ""}. addDrawing ${value} --text @FILE adds one.`,
          { plain: `There is no drawing called ${called(value)} in this app.` },
        );
      const at = found.sections.find((s) => s.name === section && !s.own) as LandingSection;
      // The look as it is written: what the section's other keys make of its cards counts.
      const look = editors.ux.get(["pages", page, "sections", section]) as SectionLook | undefined;
      const why = drawing && undrawable(ir, at, look, drawing);
      if (why) throw new OperationError(`"${value}" cannot draw ${section} of ${page}: ${why}.`);
      editors.ux.put(["pages", page, "sections", section, key], off ? undefined : value, {
        prune: 0,
      });
      // The records are not known here: what each must have is said instead.
      return drawing
        ? [{ note: `drawn when it shows ${drawingAsks(drawing)}; else as it was` }]
        : [];
    }
    // A page by its name (a stage hero's list): the ux check says whether it is one.
    if (allowed === "page") {
      editors.ux.put(
        ["pages", page, "sections", section, key],
        value === "default" || value === "inherit" ? undefined : value,
        { prune: 0 },
      );
      return [];
    }
    // A cut-out fills a split hero's foreground: another layout would crop it or turn it into a
    // backdrop, so the picture is replaced or removed first (picture-providers.md §4).
    if (
      kind === "hero" &&
      key === "layout" &&
      value !== "default" &&
      value !== "inherit" &&
      !cutoutLayout(value) &&
      editors.content.get(["pages", page, section, "image", "library", "cutout"]) === true
    )
      throw new OperationError(
        `The ${section} section's picture is a cut-out, which fills a split hero: replace or remove the picture before choosing ${value}.`,
      );
    const typed =
      typeof allowed === "string"
        ? allowed === "unit" && value === "false"
          ? false
          : value
        : typeof allowed[0] === "number"
          ? Number(value)
          : typeof allowed[0] === "boolean"
            ? value === "true" || (value === "false" ? false : value)
            : value;
    if (
      value !== "default" &&
      value !== "inherit" &&
      typeof allowed !== "string" &&
      !allowed.includes(typed)
    )
      throw new OperationError(`"${key}" of a ${kind} section is one of ${allowed.join(", ")}.`);
    editors.ux.put(
      ["pages", page, "sections", section, key],
      value === "default" || value === "inherit" ? undefined : key === "field" ? choice : typed,
      { prune: 0 },
    );
    // The figure belongs to the ledger and to dates. Other layouts have their own treatment of amounts.
    if (kind === "records" && key === "layout" && value !== "ledger" && value !== "dates")
      editors.ux.put(["pages", page, "sections", section, "figure"], undefined, { prune: 0 });
    // A week and dates go by their date: an order of the section's own goes.
    if (kind === "records" && key === "layout" && (value === "week" || value === "dates"))
      editors.ux.put(["pages", page, "sections", section, "sort"], undefined, { prune: 0 });
    // A hero's wash goes with a picture under the text: a layout without one takes it away.
    if (
      kind === "hero" &&
      key === "layout" &&
      value !== "default" &&
      value !== "inherit" &&
      value !== "cover" &&
      value !== "photo"
    )
      editors.ux.put(["pages", page, "sections", section, "overlay"], undefined, { prune: 0 });
    // So does the point kept on a phone, with a picture cut to the hero's shape.
    if (kind === "hero" && key === "layout" && !HERO_ACROSS.includes(value))
      editors.ux.put(["pages", page, "sections", section, "phoneFocal"], undefined, { prune: 0 });
    // A hero's field stands where the text is on the page's own surface: a plain hero. Any other
    // layout drops it, the default and the theme's included (neither is plain for sure).
    if (kind === "hero" && key === "layout" && value !== "plain")
      editors.ux.put(["pages", page, "sections", section, "field"], undefined, { prune: 0 });
    // A mediaText's field is an inverse band's (a band left to the theme is not one for sure); a call
    // to action's light field goes with no band, the theme's included.
    if (
      key === "band" &&
      ((kind === "mediaText" && value !== "inverse") ||
        (kind === "callToAction" && value !== "none"))
    )
      editors.ux.put(["pages", page, "sections", section, "field"], undefined, { prune: 0 });
    return [];
  },
};
