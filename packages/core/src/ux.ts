import { recordSummary, type SummaryFields } from "./record-emphasis.js";
import { rejectUnsafeText } from "./text-safety.js";

export { recordSummary } from "./record-emphasis.js";

import { isScalar, LineCounter, type ParsedNode, parseDocument } from "yaml";
import type { AuthIR } from "./auth.js";
import type { ContentIR } from "./content.js";
import "./brand.js";
import {
  checkKeys,
  mapEntries,
  type ParseContext,
  readBoolean,
  readNameList,
  readString,
} from "./context.js";
import { UxDefaultContext } from "./default-context.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import type { NamePartIR, PageIR, SpecIR } from "./ir.js";
import { finishUxDefaults, prepareUxDefaults, type UxInherited } from "./look-defaults.js";
import { capitalize } from "./naming.js";
import { pageModel } from "./patterns.js";
import "./section-looks.js";
import { CARDS_LOOKS, FIELD_LOOKS, HEADER_MATERIALS } from "./look-plugins.js";
import type { Band } from "./section-looks.js";
import "./sections/name-parts.js";
import { didYouMean } from "./suggest.js";
import { FONTS, type ThemeIR } from "./theme.js";
import type { ThemeArea } from "./ux/theme.js";
import "./theme-picked.js";
import {
  ACTIVES,
  CHROMES,
  type LANDING_WIDTHS,
  MENU_PLACEMENTS,
  MENU_TONES,
  NAVIGATIONS,
  uxChoiceProblem,
} from "./ux-capabilities.js";

export { ACTIVES, CHROMES, HEADER_LOOKS, LANDING_WIDTHS, NAVIGATIONS } from "./ux-capabilities.js";

import "./thread.js";

export { fieldReads, pageTokens } from "./ux/contrast.js";
export {
  CONTROLS,
  type Control,
  cardCover,
  cardLine,
  controlUnfit,
  inlineFields,
  notPickable,
  orderOnly,
  RECORD_LISTS,
  type RecordList,
  recordPicture,
  weekBy,
} from "./ux/fields.js";
export { ICONS, type Icon, pageIcon } from "./ux/icons.js";
export {
  READ_KEYS,
  READ_OPENS,
  READ_SECONDS,
  READ_TURNS,
  type ReadIR,
  readableParts,
} from "./ux/read.js";
export { stagePage } from "./ux/sections.js";
export { THEME_AREAS, THEME_PRESETS, type ThemeArea, type ThemePreset } from "./ux/theme.js";

import { checkSiteMenu } from "./site-menu.js";
// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import {
  type BandAt,
  checkBands,
  checkFields,
  checkGlass,
  checkMenuTones,
  type FieldAt,
} from "./ux/contrast.js";
import {
  CONTROLS,
  type Control,
  controlUnfit,
  notPickable,
  type RecordList,
  recordPicture,
} from "./ux/fields.js";
import { ICONS, type Icon } from "./ux/icons.js";
import type { ReadIR } from "./ux/read.js";
import { readRecord, readSections } from "./ux/record.js";
import {
  dropUndrawnCards,
  headerPair,
  inheritPageCards,
  inheritPageField,
  readHeaderLook,
  readSectionLooks,
} from "./ux/sections.js";
import { readTheme } from "./ux/theme.js";

/**
 * How the app looks, from smithable.ux.yml (ARCHITECTURE §3.2). Technology-neutral:
 * presets and choices, never CSS. Everything is optional.
 */
/** The field types a table's totals row adds up. */
const NUMBERS = ["int", "decimal", "money"];

export interface UxIR {
  /** Derived provenance only; never an authorable UX key. */
  inherited?: UxInherited;
  theme: {
    /** A built-in preset's name, or one of the project's themes (themes/<name>.yml). */
    preset: string;
    /** A color like "#2563eb"; the preset derives its colors from it. */
    primary?: string;
    /** A background color like "#f5efe6": a pale wash in light mode, a deep one in dark. */
    background?: string;
    font?: string;
    density: "comfortable" | "standard" | "compact";
    /** How much the app moves; a visitor's reduced-motion setting always wins. */
    motion: "none" | "subtle" | "lively";
    /** What kind of app it is: the looks suggested first (areaChoices). */
    area?: ThemeArea;
  };
  pages: Record<string, PageUx>;
  /**
   * The app's looks for every landing page (docs/design/look-plugins.md §5): its sections' field
   * and cards, and its header's look; a page's own, then a section's, is nearer, and none stops it.
   */
  field?: string;
  cards?: string;
  header?: {
    look?: string;
    /** The public site's top bar, its page menu and its Sign in, each shown unless false. */
    bar?: false;
    menu?: false;
    signIn?: false;
  };
  /** Colors of choice values by meaning, by "Model.field"; values not listed are neutral. */
  tones: Record<string, Record<string, Tone>>;
  /**
   * Whether pictures an AI made carry the badge (AiMark.tsx; docs/design/picture-kinds.md §3):
   * true for every one, false for none; unsaid, each by its kind (on where it looks real).
   */
  aiBadge?: boolean;
  /**
   * The image style the app's library pictures are in (docs/design/first-look.md §4.2), a style id
   * of the image library. Unsaid, the placed pictures' record says what they are.
   */
  pictures?: { style: string };
  /**
   * Where the app's menu sits on a wide screen (docs/design/look-gap.md §4): the sidebar, or a bar
   * across the top with the name at the start or centred between the links. Unsaid, the sidebar.
   */
  navigation?: (typeof NAVIGATIONS)[number];
  /**
   * The menu's surface, apart from where it sits: light (the page's own colours) or dark (the
   * text colour as its surface). Unsaid, the theme's own menu colours.
   */
  chrome?: (typeof CHROMES)[number];
  /**
   * How the menu marks the page that is open (A 215): filled (the primary behind it), subtle (a
   * tint behind it) or underline. Unsaid, the menu's own: filled in the sidebar, underlined in a bar.
   */
  menuActive?: (typeof ACTIVES)[number];
  /**
   * The menu's placement and background (T4299), apart from `navigation` and `chrome`, which
   * decide them while these are unsaid. `auto` is a choice: the context's own placement.
   */
  menu?: MenuUx;
  /** Ask's manner (docs/design/ask-defaults.md §2): a fixed set of prompt lines each, plain by default. */
  assistant: {
    voice: Voice;
    /**
     * Whether Ask offers press-to-dictate (docs/design/ask-defaults.md §2, T4065): off unless the
     * owner switches it on; the browser may send speech to its maker, which Ask says first.
     */
    dictation: boolean;
  };
}

/** Where the menu sits, and its surface (look-gap.md §4). */

/** The assistant's voices: plain (short, no pleasantries), friendly, formal. */
export const VOICES = ["plain", "friendly", "formal"] as const;
export type Voice = (typeof VOICES)[number];

/** The menu's placement and background, as the ux file says them. */
export interface MenuUx {
  placement?: (typeof MENU_PLACEMENTS)[number];
  tone?: (typeof MENU_TONES)[number];
}

export interface PageUx {
  /** The page's own menu placement and background, over the app's (T4299). */
  menu?: MenuUx;
  /** Omitted summary slots are automatic; explicit [] shows none. */
  summaryFields?: SummaryFields;
  /** The page's icon in navigation; without it one is chosen from the model's name. */
  icon?: Icon;
  /** The table's columns, in order. */
  columns?: string[];
  /**
   * A last row with the sum of each of these number or amount fields, and the count, over every
   * record the viewer may see that fits the filters and the search (docs/design/intents.md §5).
   */
  totals?: string[];
  /**
   * The filters shown when the list is first reached; the rest wait behind the filter icon (one
   * with a value in the address shows anyway). Without it, every filter shows.
   */
  filtersShown?: string[];
  /**
   * How a filter on a reference is picked, by the filter's name: `list`, every related record the
   * viewer may read as a choice, or `search`, a field that finds them as the person types. A filter
   * not named here is picked by the count: a search from 200 readable related records, else the
   * list (backlog A 208).
   */
  filterPick?: Record<string, "list" | "search">;
  /**
   * A calendar page's blocks (docs/design/look-gap.md §4): coloured by a choice's tone, the model's
   * own or one a reference away, or by the referenced record itself, each record a chart hue by
   * its order among its model's (`colorBy`); and showing the places left of the places there are.
   */
  calendar?: {
    colorBy?:
      | { kind: "choice"; model: string; field: string; reference?: string }
      | { kind: "record"; model: string; reference: string };
    capacity?: { left: string; of: string; look: "number" | "pips" | "bar" };
    /** How the records show: unsaid the week's grid; agenda, the coming weeks as one list by
     * day; days, the coming days side by side, each a list (A 215). */
    view?: "agenda" | "days";
    /** Filters of the calendar's own: timeOfDay, morning, afternoon or evening by the start hour. */
    filters?: "timeOfDay"[];
  };
  /**
   * How the page's filters show (docs/design/look-gap.md §4): unsaid, today's controls (chips up to
   * eight values, a list to pick from above); `chips`, every choice and reference as a row of
   * chips, a referenced record's picture on its chip when it has one.
   */
  filtersLook?: "chips";
  /** A second field shown under a column's value, e.g. { email: "phone" }. */
  below?: Record<string, string>;
  /** The list's order until someone sorts it: a field, or "-field" for descending. */
  sort?: string;
  /** How the list looks on a wide screen; a phone shows cards anyway. */
  view?: "table" | "cards";
  /** The picture field on top of each card: unsaid, the model's first (cardCover). Cards only. */
  cover?: string;
  /**
   * `picture`: a card's picture opens whole, and steps through the pictures of the records shown;
   * the cards are two across and their pictures bigger. Cards only, on a model with a picture.
   */
  open?: "picture";
  /**
   * A round mark before each record's title (look-gap §4): its initials on a colour of their own,
   * or the model's first picture. Unsaid, none.
   */
  mark?: "initials" | "picture";
  /** Each row's actions as buttons (unsaid) or in a "…" menu at the row's end. */
  rowActions?: "menu";
  /** The form's fields in this order; fields not listed follow. */
  fieldOrder?: string[];
  /** A calculator's results beside its inputs on a wide screen (the default), or below them. */
  results?: "beside" | "below";
  /** A landing page's own theme: the keys it changes from the app's (docs/design/look.md §1.5). */
  theme?: Partial<UxIR["theme"]>;
  /**
   * The frame the page shows in (docs/design/page-sections.md §4): site (the public frame with
   * the top menu), app (the workspace with the side menu) or none (the page alone). Without it,
   * the page kind's own: landing and articles pages site, the rest app.
   */
  frame?: "site" | "app" | "none";
  /** A landing page's sections' looks, by section name (docs/design/look.md §1.4); the ux file's
   * page-level `sections`, not the form's. */
  looks?: Record<string, SectionLook>;
  /** A landing page's header's look (HEADER_LOOKS): whether it stays at the top as the page
   * scrolls, and whether it is drawn over the hero. The frame's, not a section's. */
  header?: HeaderLook;
  /** How wide a landing page's content runs (LANDING_WIDTHS); unsaid, contained. */
  width?: Exclude<LandingWidth, "contained">;
  /** A landing page's field for its sections that take one (docs/design/look-plugins.md §5): a
   * field look by name, or none; a section's own wins, and it masks the theme's. */
  field?: string;
  /** A landing page's cards for its sections that draw cards: a cards look by name, or none (the
   * theme's card, opaque); a section's own wins. */
  cards?: string;
  /** The form's groups, each with a heading; fields in none follow at the end. */
  sections?: { name: string; fields: string[] }[];
  /** Short fields two abreast on wide screens. */
  formColumns?: 1 | 2;
  /** How a field is entered, when not the default for its kind (docs/design/look.md §1.1). */
  control?: Record<string, Control>;
  /**
   * How the record page shows a list of related records, by its field: a table (the default), a
   * conversation with a reply box (docs/design/conversation.md), or inline: rows edited in place,
   * each saved on its own (look-gap round 2, A 215).
   */
  lists?: Record<string, RecordList>;
  /** The record's title row carries its summary: the status badge, the amount, the key dates. */
  recordHeader?: "summary";
  /** A record's pictures on its read-only view: large beside the fields, or across the top (A 215). */
  recordPictures?: "aside" | "top";
  /** The same summary in a panel beside the form (under it on a phone, before the lists). */
  formAside?: "summary";
  /** The record's conversation before its form (A 215): the thread an agent opened the case for. */
  recordFirst?: "thread";
  /** The record's parts read one at a time (docs/design/reading-view.md §3.1). */
  recordRead?: ReadIR;
  /** The line under a record's name on cards and in pickers (record-names.md §3): a name part. */
  subtitle?: NamePartIR;
  /** Smaller parts after the subtitle. */
  detail?: NamePartIR[];
}

/** How a landing section looks; which keys a section takes depends on its kind (SECTION_LOOKS). */
export interface SectionLook {
  rhythm?: "standard" | "compact" | "airy";
  measure?: "reading" | "wide";
  fit?: "cover" | "contain";
  aspect?: "landscape" | "portrait" | "square";
  focal?: "center" | "top" | "bottom" | "left" | "right";
  /** On a phone, the point kept of a picture across a hero; unsaid, focal's. */
  phoneFocal?: "center" | "top" | "bottom" | "left" | "right";
  layout?: string;
  image?: "left" | "right";
  columns?: number;
  highlight?: string;
  band?: Band;
  /** A field behind the text, a field look by name (look-plugins.ts) or none: a plain hero, an
   * inverse mediaText, a call to action. */
  field?: string;
  /** Its cards, a cards look by name (look-plugins.ts) or none: the theme's card, opaque. */
  cards?: string;
  /** A hero shows the app logo in place of its visible title. */
  mark?: "title" | "logo";
  /** A cover or photo hero's wash over its picture: the brand's, or a dark scrim (look-gap §4). */
  overlay?: "brand" | "dark";
  /** A hero's line over its title from the contact section: its city, or its hours' first line. */
  eyebrow?: "address" | "hours";
  /** A hero's height: only its content's, or the window's under the header (A 215). */
  height?: "auto" | "full";
  /** A hero's row of figures: the count of each model's records the viewer may read. */
  facts?: string[];
  /**
   * A stage hero's list page (look-breadth §3), drawn beside the headline with its first six
   * records in its own order; unsaid, the first list page in the navigation (stagePage).
   */
  stage?: string;
  /** A week's date field: each record under its day (A 215); unsaid, the model's first date. */
  by?: string;
  /**
   * A records card's second line, under its title: the field it shows, or two dates, from the first
   * to the second; unsaid, none.
   */
  line?: string | string[];
}

/**
 * A section's band (docs/design/look-references.md §3, gap 5): the section across the page's
 * width on one of the theme's surfaces, its text in that surface's own color. none (the default)
 * is today's open section. Not on a hero (its layouts are its own) or a footer (the frame's).
 */
export { BANDS, type Band, SECTION_LOOKS } from "./section-looks.js";

/** What the public site's header shows: the whole bar, its page menu, and Sign in to visitors. */
export const SITE_HEADER_PARTS = ["bar", "menu", "signIn"] as const;
export type SiteHeaderPart = (typeof SITE_HEADER_PARTS)[number];

/** Whether the app has pages in the public site's frame: a landing page, articles, or frame: site. */
export const hasSite = (ir: SpecIR, frame: (page: string) => unknown): boolean =>
  ir.pages.some(
    (p) => p.pattern.kind === "landing" || p.pattern.kind === "articles" || frame(p.id) === "site",
  );

/** How a landing page's header looks; HEADER_LOOKS has its keys and values. */
/**
 * A landing page's header. `over: none` is kept as the explicit choice it is in the file, so a
 * theme's `over: hero` it masks shows as masked (`--explain`, the look's impact); the adapter
 * draws nothing for it.
 */
export interface HeaderLook {
  position?: "sticky" | "scrolling";
  over?: "hero" | "none";
  /** scroll: the bar draws in to a smaller card once the page has scrolled; none, it stays. */
  compact?: "none" | "scroll";
  /** Its material, a header look by name (look-plugins.ts), or none: its own surface. */
  look?: string;
}

/**
 * The looks of a landing page's header, as SECTION_LOOKS has a section's: the first value is the
 * header's own (none is written as nothing). Its position: sticky (kept at the top as the page scrolls) or
 * scrolling (away with it); over: hero (drawn over a cover or photo hero, its own surface again
 * past it) or none.
 */

/** How wide a landing page's content runs: contained (72rem, today's), wide (80rem) or full. */

export type LandingWidth = (typeof LANDING_WIDTHS)[number];

/** A records section's columns in the grid layout when the ux file does not say (today's four). */
export const RECORD_GRID_COLUMNS = 4;

export const UX_VERSION = "0.1";
export const TONES = ["neutral", "success", "warning", "danger"] as const;
export type Tone = (typeof TONES)[number];

export { FONTS };

/** An image style's id in the image library: lowercase words joined by "-" (ink-wash). */
export const PICTURE_STYLE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export function emptyUx(): UxIR {
  return {
    theme: { preset: "modern", density: "comfortable", motion: "subtle" },
    pages: {},
    tones: {},
    assistant: { voice: "plain", dictation: false },
  };
}

/** Only section names need to travel with the theme editor's project snapshot. */
export function sectionImages(content?: ContentIR): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(content?.pages ?? {}).map(([id, page]) => [
      id,
      Object.entries(page.sections ?? {})
        .filter(([, section]) => section.image)
        .map(([name]) => name),
    ]),
  );
}

/** Parses smithable.ux.yml and checks every page and field it names against the spec. */
/** A `menu` mapping: its placement and tone, each one of the closed words. */
function readMenu(ctx: ParseContext, node: ParsedNode | null, where: string): MenuUx | undefined {
  const menu: MenuUx = {};
  for (const option of checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, {
    allowed: ["placement", "tone"],
  })) {
    const words: readonly string[] = option.key === "placement" ? MENU_PLACEMENTS : MENU_TONES;
    const said = readString(ctx, option.value, `"${option.key}" of ${where}`);
    if (said !== undefined && words.includes(said))
      (menu as Record<string, string>)[option.key] = said;
    else if (said !== undefined)
      ctx.error(
        option.value,
        "invalid-value",
        `"${option.key}" of ${where} is one of ${words.join(", ")}.`,
      );
  }
  return Object.keys(menu).length ? menu : undefined;
}

export function validateUx(
  file: { path: string; text: string },
  ir: SpecIR,
  /** The project's own themes (themes/<name>.yml), which `theme.preset` may name too. */
  themes: readonly ThemeIR[] = [],
  /**
   * The auth file, when read: a public hero's facts count only what visitors may read. Without it
   * that refusal cannot fire, so a caller with the auth file passes it.
   */
  auth?: AuthIR,
  images?: Record<string, string[]>,
): { ux?: UxIR; diagnostics: Diagnostic[] } {
  const lines = new LineCounter();
  const doc = parseDocument(file.text, {
    lineCounter: lines,
    uniqueKeys: true,
    prettyErrors: false,
  });
  const ctx = new UxDefaultContext(file.path, lines);
  const ux = emptyUx();
  const bands: BandAt[] = [];
  const fieldLooks: FieldAt[] = [];
  const done = () => {
    const inherited = ctx.prepared && finishUxDefaults(ux, ctx.prepared);
    if (inherited) ux.inherited = inherited;
    return {
      ...(hasErrors(ctx.diagnostics) ? {} : { ux }),
      diagnostics: [...ctx.diagnostics].sort((a, b) => a.line - b.line || a.column - b.column),
    };
  };
  for (const error of doc.errors) {
    ctx.errorAtOffset(
      error.pos[0],
      error.code === "DUPLICATE_KEY" ? "duplicate-key" : "yaml-syntax",
      error.message.split("\n")[0] ?? "",
    );
  }
  if (hasErrors(ctx.diagnostics)) return done();
  rejectUnsafeText(ctx, doc);

  const root = doc.contents as ParsedNode | null;
  const entries = mapEntries(ctx, root, "smithable.ux.yml") ?? [];
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const version = byKey.get("smithableUx");
  const versionText = isScalar(version?.value)
    ? (version.value.source ?? String(version.value.value))
    : undefined;
  if (versionText !== UX_VERSION) {
    ctx.error(
      version?.value ?? root,
      "invalid-version",
      `The ux file must start with "smithableUx: ${UX_VERSION}".`,
    );
    return done();
  }
  ctx.prepared = prepareUxDefaults(doc, ir, themes);
  const known = checkKeys(
    ctx,
    mapEntries(ctx, doc.contents, "smithable.ux.yml") ?? [],
    "smithable.ux.yml",
    {
      allowed: [
        "smithableUx",
        "theme",
        "pages",
        "tones",
        "aiBadge",
        "pictures",
        "assistant",
        "navigation",
        "chrome",
        "menuActive",
        "menu",
        "field",
        "cards",
        "header",
      ],
      later: ["menus", "sections"],
    },
  );
  // The app's looks are read before the pages, which inherit them.
  const appNodes: { field?: ParsedNode; cards?: ParsedNode; look?: ParsedNode } = {};
  for (const { key, value } of known) {
    if (key === "field" || key === "cards") {
      const looks: readonly string[] = key === "field" ? FIELD_LOOKS : CARDS_LOOKS;
      const said = readString(ctx, value, `"${key}"`);
      if (said !== undefined && looks.includes(said)) {
        ux[key] = said;
        appNodes[key] = value as ParsedNode;
      } else if (said !== undefined)
        ctx.error(value, "invalid-value", `"${key}" is one of ${looks.join(", ")}.`);
    }
    if (key === "header")
      for (const option of checkKeys(ctx, mapEntries(ctx, value, '"header"') ?? [], '"header"', {
        allowed: ["look", ...SITE_HEADER_PARTS],
      })) {
        const part = SITE_HEADER_PARTS.find((p) => p === option.key);
        if (part) {
          if (readBoolean(ctx, option.value, `"${part}" of "header"`) === false)
            ux.header = { ...ux.header, [part]: false };
          continue;
        }
        const said = readString(ctx, option.value, '"look" of "header"');
        if (said !== undefined && (HEADER_MATERIALS as readonly string[]).includes(said)) {
          ux.header = { ...ux.header, look: said };
          appNodes.look = option.value as ParsedNode;
        } else if (said !== undefined)
          ctx.error(
            option.value,
            "invalid-value",
            `"look" of "header" is one of ${HEADER_MATERIALS.join(", ")}.`,
          );
      }
  }
  /** A landing page's sections take the app's looks where the page says none of its own. */
  const inheritLooks = (
    id: string,
    spec: PageIR,
    result: PageUx,
    pageField: ParsedNode | null,
    headerNode: ParsedNode | null,
  ) => {
    const field = result.field ?? ux.field;
    if (field !== undefined)
      inheritPageField(
        ctx,
        id,
        spec,
        result,
        result.field !== undefined ? pageField : (appNodes.field ?? null),
        fieldLooks,
        field,
      );
    const cards = result.cards ?? ux.cards;
    if (cards !== undefined) inheritPageCards(ctx, id, spec, result, cards);
    if (result.looks) dropUndrawnCards(spec, result);
    const look = ux.header?.look;
    if (look === undefined) return;
    // The app's look is nearer than a theme's default one, which was put in before the page was
    // read: that one is unsaid here and shows as masked (as a theme's field or cards do).
    const prepared = ctx.prepared;
    const themed = prepared?.facts.find(
      (f) => f.page === id && !f.section && f.path.slice(-2).join(".") === "header.look",
    );
    if (themed && prepared) {
      prepared.skipped.delete(themed);
      prepared.facts.splice(prepared.facts.indexOf(themed), 1);
      prepared.masked.push(themed);
      if (result.header) {
        delete result.header.look;
        if (!Object.keys(result.header).length) delete result.header;
      }
    }
    if (result.header?.look !== undefined) return;
    const pair = headerPair({ ...result.header, look });
    const clash = pair
      ? ((doc.getIn(["pages", id, "header", pair.key], true) as ParsedNode) ?? null)
      : null;
    if (pair && result.header && ctx.inherited(clash)) {
      // A theme's default is farther than the app's look: it is skipped, with the reason.
      ctx.error(
        clash,
        "invalid-value",
        `The theme's "${pair.key}: ${result.header[pair.key]}" of page "${id}" does not go with the app's header look ${look}.`,
      );
      delete result.header[pair.key];
      result.header = { ...result.header, look };
    } else if (pair)
      ctx.error(
        (doc.getIn(["pages", id, "header", pair.key], true) as ParsedNode) ?? headerNode,
        "invalid-value",
        `The app's header look ${look} does not go with ${pair.text}, on page "${id}".`,
        `Give ${id}'s header its own look (setSectionLook ${id} header look none), or change the app's (setAppLook header <look>).`,
      );
    else result.header = { ...result.header, look };
  };

  for (const { key, value } of known) {
    if (key === "theme") readTheme(ctx, value, `"theme"`, themes, ux.theme, true);
    if (key === "aiBadge") {
      const said = readBoolean(ctx, value, '"aiBadge"');
      if (said !== undefined) ux.aiBadge = said;
    }
    if (key === "navigation" || key === "chrome" || key === "menuActive") {
      const allowed: readonly string[] =
        key === "navigation" ? NAVIGATIONS : key === "chrome" ? CHROMES : ACTIVES;
      const said = readString(ctx, value, `"${key}"`);
      if (said !== undefined && allowed.includes(said)) ux[key] = said as never;
      else if (said !== undefined)
        ctx.error(
          value,
          "invalid-value",
          `"${key}" is ${allowed.join(", ").replace(/, ([^,]*)$/, " or $1")}.`,
        );
    }
    if (key === "menu") {
      const menu = readMenu(ctx, value, '"menu"');
      if (menu) ux.menu = menu;
    }
    if (key === "pictures")
      for (const option of checkKeys(
        ctx,
        mapEntries(ctx, value, '"pictures"') ?? [],
        '"pictures"',
        { allowed: ["style"] },
      )) {
        const style = readString(ctx, option.value, '"style" of "pictures"');
        if (style !== undefined && PICTURE_STYLE.test(style)) ux.pictures = { style };
        else if (style !== undefined)
          ctx.error(
            option.value,
            "invalid-value",
            '"style" of "pictures" is a style of the image library, in lowercase words joined by "-" (e.g. pastel).',
          );
      }
    if (key === "assistant")
      for (const option of checkKeys(
        ctx,
        mapEntries(ctx, value, '"assistant"') ?? [],
        '"assistant"',
        {
          allowed: ["voice", "dictation"],
        },
      )) {
        if (option.key === "dictation") {
          const said = readBoolean(ctx, option.value, '"dictation" of "assistant"');
          if (said !== undefined) ux.assistant.dictation = said;
          continue;
        }
        const voice = readString(ctx, option.value, '"voice" of "assistant"');
        if ((VOICES as readonly string[]).includes(voice ?? ""))
          ux.assistant.voice = voice as Voice;
        else if (voice !== undefined)
          ctx.error(option.value, "invalid-value", `"voice" is ${VOICES.join(", ")}.`);
      }
    if (key === "tones") {
      for (const entry of mapEntries(ctx, value, `"tones"`) ?? []) {
        const [modelName = "", fieldName = ""] = entry.key.split(".");
        const model = ir.models.find((m) => m.name === modelName);
        const field = model?.fields.find((f) => f.name === fieldName);
        if (!model || !field) {
          ctx.error(
            entry.keyNode,
            "unknown-field",
            `There is no field "${entry.key}"; name a choice field as Model.field.`,
          );
          continue;
        }
        if (field.type.kind !== "choice") {
          ctx.error(entry.keyNode, "invalid-field", `${entry.key} is not a choice field.`);
          continue;
        }
        const values = field.type.values;
        const tones: Record<string, Tone> = {};
        for (const choice of mapEntries(ctx, entry.value, `"${entry.key}"`) ?? []) {
          const tone = readString(ctx, choice.value, `"${choice.key}"`);
          if (!values.includes(choice.key)) {
            ctx.error(
              choice.keyNode,
              "unknown-value",
              `${entry.key} has no value "${choice.key}".`,
              didYouMean(choice.key, values) ?? `Its values: ${values.join(", ")}.`,
            );
          } else if (tone !== undefined && !(TONES as readonly string[]).includes(tone)) {
            ctx.error(
              choice.value,
              "unknown-tone",
              `"${tone}" is not a tone.`,
              didYouMean(tone, TONES) ?? `Available: ${TONES.join(", ")}.`,
            );
          } else if (tone !== undefined) tones[choice.key] = tone as Tone;
        }
        ux.tones[entry.key] = tones;
      }
    }
    if (key === "pages") {
      for (const page of mapEntries(ctx, value, `"pages"`) ?? []) {
        const spec = ir.pages.find((p) => p.id === page.key);
        if (!spec) {
          ctx.error(
            page.keyNode,
            "unknown-page",
            `There is no page named "${page.key}" in smithable.yml.`,
            didYouMean(
              page.key,
              ir.pages.map((p) => p.id),
            ),
          );
          continue;
        }
        const model = ir.models.find((m) => m.name === pageModel(spec));
        // A calculator's fields are the page's own (docs/design/calculator.md).
        const calculator = spec.pattern.kind === "calculator" ? spec.pattern.calculator : undefined;
        const owner = model?.name ?? (calculator ? page.key : undefined);
        const fields = (model?.fields ?? calculator?.fields ?? []).filter(
          (f) => !(f.type.kind === "relation" && f.type.many),
        );
        const where = `page "${page.key}"`;
        const result: PageUx = {};
        let pageField: ParsedNode | null = null;
        // Where `cover` and `open` were said: both are for cards, checked once the view is read.
        const cardOnly: { key: "cover" | "open"; node: ParsedNode }[] = [];
        // Where the header's look is written, for a check once the sections are read too.
        let headerNode: ParsedNode | null = null;
        const names = (node: ParsedNode | null, what: string, allowComputed: boolean) =>
          readNameList(ctx, node, what).flatMap(({ name, at }) => {
            const field = fields.find((f) => f.name === name);
            if (!field) {
              ctx.error(
                at,
                "unknown-field",
                `${owner} has no field named "${name}" to show.`,
                didYouMean(
                  name,
                  fields.map((f) => f.name),
                ),
              );
              return [];
            }
            if (field.formula && !allowComputed) {
              ctx.error(
                at,
                "invalid-field",
                `"${name}" is computed, so it is not entered in the form.`,
              );
              return [];
            }
            return [name];
          });
        for (const part of checkKeys(ctx, mapEntries(ctx, page.value, where) ?? [], where, {
          allowed: [
            "icon",
            "table",
            "form",
            "record",
            "sections",
            "header",
            "theme",
            "filters",
            "frame",
            "menu",
            "calendar",
            "width",
            "field",
            "cards",
          ],
          later: ["detail"],
        })) {
          if (part.key === "field") {
            const field = readString(ctx, part.value, `"field" of ${where}`);
            if (spec.pattern.kind !== "landing")
              ctx.error(
                part.keyNode,
                "invalid-key",
                `A field is for a landing page's sections; ${page.key} is not one.`,
              );
            else if (field !== undefined && !(FIELD_LOOKS as readonly string[]).includes(field))
              ctx.error(
                part.value,
                "invalid-value",
                `"field" of ${where} is one of ${FIELD_LOOKS.join(", ")}.`,
              );
            else if (field !== undefined) {
              result.field = field;
              pageField = part.value;
            }
            continue;
          }
          if (part.key === "cards") {
            const cards = readString(ctx, part.value, `"cards" of ${where}`);
            if (spec.pattern.kind !== "landing")
              ctx.error(
                part.keyNode,
                "invalid-key",
                `Cards are for a landing page's sections; ${page.key} is not one.`,
              );
            else if (cards !== undefined && !(CARDS_LOOKS as readonly string[]).includes(cards))
              ctx.error(
                part.value,
                "invalid-value",
                `"cards" of ${where} is one of ${CARDS_LOOKS.join(", ")}.`,
              );
            else if (cards !== undefined) {
              result.cards = cards;
            }
            continue;
          }
          if (part.key === "width") {
            const width = readString(ctx, part.value, `"width" of ${where}`);
            if (spec.pattern.kind !== "landing")
              ctx.error(
                part.keyNode,
                "invalid-key",
                `A width is for a landing page; ${page.key} is not one.`,
              );
            else if (width === "wide" || width === "full") result.width = width;
            else if (width !== undefined && width !== "contained")
              ctx.error(part.value, "invalid-value", `"width" is contained, wide or full.`);
            continue;
          }
          if (part.key === "calendar") {
            if (spec.pattern.kind !== "calendar") {
              ctx.error(
                part.keyNode,
                "invalid-key",
                `"calendar" belongs to a calendar page; ${page.key} is not one.`,
              );
              continue;
            }
            const calendar: NonNullable<PageUx["calendar"]> = {};
            // The calendar's own model (its pattern names it).
            const model = ir.models.find(
              (m) => m.name === (spec.pattern as { model?: string }).model,
            );
            const own = model?.fields ?? [];
            for (const option of checkKeys(
              ctx,
              mapEntries(ctx, part.value, `the calendar of ${where}`) ?? [],
              `the calendar of ${where}`,
              { allowed: ["colorBy", "capacity", "view", "filters"] },
            )) {
              if (option.key === "view") {
                const view = readString(ctx, option.value, `"view" of the calendar of ${where}`);
                if (view === "agenda" || view === "days") calendar.view = view;
                else if (view !== undefined && view !== "week")
                  ctx.error(
                    option.value,
                    "invalid-value",
                    `"view" of a calendar is week, agenda or days.`,
                  );
                continue;
              }
              if (option.key === "filters") {
                const names = readNameList(
                  ctx,
                  option.value,
                  `"filters" of the calendar of ${where}`,
                );
                for (const { name, at } of names)
                  if (name !== "timeOfDay")
                    ctx.error(
                      at as ParsedNode,
                      "invalid-value",
                      `A calendar's own filter is timeOfDay; "${name}" is not one: a field goes in the page's filters in smithable.yml.`,
                    );
                // A calendar of dates has no hours to tell morning from evening.
                const starts = spec.pattern.kind === "calendar" ? spec.pattern.starts : undefined;
                const startsType = model?.fields.find((f) => f.name === starts)?.type;
                const dated = startsType?.kind === "scalar" && startsType.name === "date";
                if (names.some((n) => n.name === "timeOfDay") && dated)
                  ctx.error(
                    option.value,
                    "invalid-value",
                    `timeOfDay needs records placed by a date and time; ${starts} is a date.`,
                  );
                else if (names.some((n) => n.name === "timeOfDay"))
                  calendar.filters = ["timeOfDay"];
                continue;
              }
              if (option.key === "colorBy") {
                // A choice of the model, or of the record a reference points to (classType.level).
                const said = readString(ctx, option.value, `"colorBy" of the calendar of ${where}`);
                if (said === undefined) continue;
                const [first = "", second, third] = said.split(".");
                const field = own.find((f) => f.name === first);
                const through =
                  field?.type.kind === "relation" && !field.type.many && field.type.model !== "User"
                    ? ir.models.find((m) => m.name === (field.type as { model: string }).model)
                    : undefined;
                const choice =
                  second === undefined ? field : through?.fields.find((f) => f.name === second);
                if (!field)
                  ctx.error(
                    option.value,
                    "unknown-field",
                    `${model?.name} has no field named "${first}".`,
                    didYouMean(
                      first,
                      own.map((f) => f.name),
                    ),
                  );
                else if (second === undefined && through)
                  // The referenced record itself: a stable hue for each (classType).
                  calendar.colorBy = { kind: "record", model: through.name, reference: first };
                else if (third !== undefined || (second !== undefined && !through))
                  ctx.error(
                    option.value,
                    "invalid-value",
                    `"colorBy" is a choice of ${model?.name}, a reference (each record its own colour), or a choice one reference away, as in classType.level.`,
                  );
                else if (!choice)
                  ctx.error(
                    option.value,
                    "unknown-field",
                    `${through?.name} has no field named "${second}".`,
                    didYouMean(second ?? "", through?.fields.map((f) => f.name) ?? []),
                  );
                else if (choice.type.kind !== "choice" || choice.formula)
                  ctx.error(
                    option.value,
                    "invalid-value",
                    `"colorBy" needs a stored choice: ${said} is not one.`,
                  );
                else
                  calendar.colorBy = {
                    kind: "choice",
                    model: through?.name ?? (model?.name as string),
                    field: choice.name,
                    ...(second !== undefined ? { reference: first } : {}),
                  };
              } else {
                // The places left of the places there are: two number fields of the model.
                const parts = checkKeys(
                  ctx,
                  mapEntries(ctx, option.value, `"capacity" of the calendar of ${where}`) ?? [],
                  `"capacity" of the calendar of ${where}`,
                  { allowed: ["left", "of", "look"] },
                );
                const number = (key: string) => {
                  const entry = parts.find((p) => p.key === key);
                  if (!entry) {
                    if (key !== "look")
                      ctx.error(
                        option.keyNode,
                        "invalid-value",
                        `"capacity" of the calendar of ${where} names "left" and "of", two number fields.`,
                      );
                    return undefined;
                  }
                  const name = readString(ctx, entry.value, `"${key}" of the capacity`);
                  const field = own.find((f) => f.name === name);
                  if (name !== undefined && !field)
                    ctx.error(
                      entry.value,
                      "unknown-field",
                      `${model?.name} has no field named "${name}".`,
                      didYouMean(
                        name,
                        own.map((f) => f.name),
                      ),
                    );
                  else if (
                    field &&
                    !(field.type.kind === "scalar" && ["int", "decimal"].includes(field.type.name))
                  )
                    ctx.error(
                      entry.value,
                      "invalid-value",
                      `"${key}" of the capacity needs a number field: ${name} is not one.`,
                    );
                  else return name;
                  return undefined;
                };
                const left = number("left");
                const of = number("of");
                const lookEntry = parts.find((p) => p.key === "look");
                const look = lookEntry
                  ? readString(ctx, lookEntry.value, `"look" of the capacity`)
                  : "number";
                if (look !== undefined && look !== "number" && look !== "pips" && look !== "bar")
                  ctx.error(
                    lookEntry?.value ?? null,
                    "invalid-value",
                    `"look" of the capacity is number, pips or bar.`,
                  );
                else if (left && of)
                  calendar.capacity = {
                    left,
                    of,
                    look: (look ?? "number") as "number" | "pips" | "bar",
                  };
              }
            }
            if (calendar.colorBy || calendar.capacity || calendar.view || calendar.filters)
              result.calendar = calendar;
            continue;
          }
          if (part.key === "menu") {
            const menu = readMenu(ctx, part.value, `"menu" of ${where}`);
            if (menu) {
              result.menu = menu;
              // A page in the public site's frame has a top bar, not a sidebar: refused where it is certain.
              const site =
                spec.pattern.kind === "landing" ||
                spec.pattern.kind === "articles" ||
                spec.pattern.kind === "onboarding";
              const frameNode = mapEntries(ctx, page.value, where)?.find((e) => e.key === "frame");
              const frameSaid = frameNode ? readString(ctx, frameNode.value, "frame") : undefined;
              if (menu.placement === "side" && (frameSaid === "site" || (site && !frameSaid)))
                ctx.error(
                  part.value,
                  "invalid-value",
                  `The menu of ${where} cannot be Side: its page is in the public site's frame, which has a top bar. Use top, none or auto.`,
                );
            }
            continue;
          }
          if (part.key === "frame") {
            const frame = readString(ctx, part.value, `"frame" of ${where}`);
            if (frame === "site" || frame === "app" || frame === "none") result.frame = frame;
            else if (frame !== undefined)
              ctx.error(part.value, "invalid-value", `"frame" of ${where} is site, app or none.`);
            continue;
          }
          if (part.key === "filters") {
            // How the page's filters are shown and picked; which fields filter is the spec's
            // (smithable.yml's filters), so the two never mix.
            const offered = spec.filters ?? [];
            for (const option of checkKeys(
              ctx,
              mapEntries(ctx, part.value, `the filters of ${where}`) ?? [],
              `the filters of ${where}`,
              { allowed: ["shown", "pick", "look"] },
            )) {
              if (option.key === "look") {
                const look = readString(ctx, option.value, `"look" of the filters of ${where}`);
                if (look === "chips") result.filtersLook = look;
                else if (look !== undefined && look !== "default")
                  ctx.error(
                    option.value,
                    "invalid-value",
                    `"look" of the filters of ${where} is default or chips.`,
                  );
                continue;
              }
              if (option.key === "pick") {
                const model = ir.models.find((m) => m.name === pageModel(spec));
                const pick: Record<string, "list" | "search"> = {};
                for (const entry of mapEntries(
                  ctx,
                  option.value,
                  `"pick" of the filters of ${where}`,
                ) ?? []) {
                  const name = entry.key;
                  const field = model?.fields.find((x) => x.name === name);
                  if (!offered.includes(name)) {
                    ctx.error(
                      entry.keyNode,
                      "unknown-filter",
                      `${page.key} has no filter named "${name}" to pick; its filters are ${offered.length ? offered.join(", ") : "none"} (smithable.yml).`,
                      didYouMean(name, offered),
                    );
                    continue;
                  }
                  const refused = notPickable(name, field);
                  if (refused) {
                    ctx.error(entry.keyNode, "invalid-value", refused);
                    continue;
                  }
                  const how = readString(ctx, entry.value, `"pick" of ${name} in ${where}`);
                  if (how === "list" || how === "search") pick[name] = how;
                  else if (how !== undefined)
                    ctx.error(
                      entry.value,
                      "invalid-value",
                      `"pick" of ${name} in ${where} is list or search.`,
                    );
                }
                if (Object.keys(pick).length) result.filterPick = pick;
                continue;
              }
              const names = readNameList(ctx, option.value, `"shown" of the filters of ${where}`);
              const shown: string[] = [];
              for (const { name, at } of names) {
                if (!offered.includes(name))
                  ctx.error(
                    at,
                    "unknown-filter",
                    `${page.key} has no filter named "${name}" to show first; its filters are ${offered.length ? offered.join(", ") : "none"} (smithable.yml).`,
                    didYouMean(name, offered),
                  );
                else if (!shown.includes(name)) shown.push(name);
              }
              // An empty list is no choice: every filter shows.
              if (shown.length) result.filtersShown = shown;
            }
            continue;
          }
          if (part.key === "sections") {
            result.looks = readSectionLooks(
              ctx,
              part.value,
              spec,
              where,
              bands,
              fieldLooks,
              ir,
              auth,
            );
            continue;
          }
          if (part.key === "header") {
            // The header is a landing page's own frame's; other pages' frames are the app's.
            if (spec.pattern.kind !== "landing")
              ctx.error(
                part.keyNode,
                "invalid-key",
                `A header's look is for a landing page; ${page.key} is not one.`,
              );
            else {
              const header = readHeaderLook(ctx, part.value, where);
              if (Object.keys(header).length) result.header = header;
              headerNode = part.value;
            }
            continue;
          }
          if (part.key === "theme") {
            // Only a landing page, which has its own frame: a crud page in another theme would
            // look like another app.
            if (spec.pattern.kind !== "landing")
              ctx.error(
                part.keyNode,
                "invalid-key",
                `A theme of its own is for a landing page; ${page.key} is not one.`,
              );
            else {
              result.theme = {};
              readTheme(ctx, part.value, `the theme of ${where}`, themes, result.theme);
            }
            continue;
          }
          if (part.key === "record") {
            const record = readRecord(ctx, part.value, ir, model, where, auth);
            if (Object.keys(record.lists).length) result.lists = record.lists;
            if (record.summaryFields) result.summaryFields = record.summaryFields;
            if (record.subtitle) result.subtitle = record.subtitle;
            if (record.detail?.length) result.detail = record.detail;
            if (record.header) result.recordHeader = record.header;
            if (record.first) result.recordFirst = record.first;
            if (record.pictures) result.recordPictures = record.pictures;
            if (record.read) result.recordRead = record.read;
            continue;
          }
          if (part.key === "icon") {
            const icon = readString(ctx, part.value, `"icon"`);
            if (icon !== undefined && !(ICONS as readonly string[]).includes(icon))
              ctx.error(
                part.value,
                "unknown-icon",
                `There is no icon "${icon}".`,
                didYouMean(icon, ICONS) ?? `Available: ${ICONS.join(", ")}.`,
              );
            else if (icon !== undefined) result.icon = icon as Icon;
            continue;
          }
          const partWhere = `the ${part.key} of ${where}`;
          for (const option of checkKeys(
            ctx,
            mapEntries(ctx, part.value, partWhere) ?? [],
            partWhere,
            {
              allowed:
                part.key === "table"
                  ? [
                      "columns",
                      "below",
                      "sort",
                      "view",
                      "cover",
                      "open",
                      "totals",
                      "mark",
                      "actions",
                    ]
                  : ["fieldOrder", "sections", "columns", "control", "results", "aside"],
              later: part.key === "table" ? ["pageSize"] : [],
            },
          )) {
            if (part.key === "form" && option.key === "aside") {
              const aside = readString(ctx, option.value, `"aside" of the form of ${where}`);
              if (aside === "summary") result.formAside = aside;
              else if (aside !== undefined && aside !== "none")
                ctx.error(option.value, "invalid-value", `"aside" of a form is summary or none.`);
            } else if (part.key === "form" && option.key === "columns") {
              const n = isScalar(option.value) ? option.value.value : undefined;
              if (n === 1 || n === 2) result.formColumns = n;
              else ctx.error(option.value, "invalid-value", `"columns" of a form is 1 or 2.`);
            } else if (option.key === "sort") {
              const sort = readString(ctx, option.value, `"sort" of ${where}`);
              if (sort === undefined) continue;
              const name = sort.replace(/^-/, "");
              if (fields.some((f) => f.name === name)) result.sort = sort;
              else
                ctx.error(
                  option.value,
                  "unknown-field",
                  `${owner} has no field named "${name}" to sort by.`,
                  didYouMean(
                    name,
                    fields.map((f) => f.name),
                  ),
                );
            } else if (option.key === "view") {
              const view = readString(ctx, option.value, `"view" of ${where}`);
              if (view === "table" || view === "cards") result.view = view;
              else if (view !== undefined)
                ctx.error(option.value, "invalid-value", `"view" is table or cards.`);
            } else if (option.key === "cover") {
              // The picture on top of each card: a picture field, named; unsaid, the first (cardCover).
              const cover = readString(ctx, option.value, `"cover" of ${where}`);
              if (cover === undefined) continue;
              const field = fields.find((f) => f.name === cover);
              if (!field)
                ctx.error(
                  option.value,
                  "unknown-field",
                  `${owner} has no field named "${cover}" to show on its cards.`,
                  didYouMean(
                    cover,
                    fields.map((f) => f.name),
                  ),
                );
              else if (
                field.formula ||
                field.type.kind !== "scalar" ||
                (field.type.name !== "picture" && field.type.name !== "pictures")
              )
                ctx.error(
                  option.value,
                  "invalid-value",
                  `A card's cover is a picture field; "${cover}" is not one.`,
                );
              else {
                result.cover = cover;
                cardOnly.push({ key: "cover", node: option.keyNode });
              }
            } else if (option.key === "open") {
              // A card's picture opens whole: the model needs a picture to show.
              const open = readString(ctx, option.value, `"open" of ${where}`);
              const picture = fields.some(
                (f) =>
                  !f.formula &&
                  f.type.kind === "scalar" &&
                  (f.type.name === "picture" || f.type.name === "pictures"),
              );
              if (open === "picture" && picture) {
                result.open = open;
                cardOnly.push({ key: "open", node: option.keyNode });
              } else if (open === "picture")
                ctx.error(
                  option.value,
                  "invalid-value",
                  `${owner} has no picture field for its cards to open.`,
                );
              else if (open !== undefined)
                ctx.error(option.value, "invalid-value", `"open" of ${where} is picture.`);
            } else if (option.key === "mark") {
              // A picture mark needs a picture to show: the model's first picture field.
              const mark = readString(ctx, option.value, `"mark" of ${where}`);
              const picture = fields.some(
                (f) =>
                  !f.formula &&
                  f.type.kind === "scalar" &&
                  (f.type.name === "picture" || f.type.name === "pictures"),
              );
              if (mark === "initials" || (mark === "picture" && picture)) result.mark = mark;
              else if (mark === "picture")
                ctx.error(
                  option.value,
                  "invalid-value",
                  `${owner} has no picture field to show; "initials" works for any model.`,
                );
              else if (mark !== undefined && mark !== "none")
                ctx.error(
                  option.value,
                  "invalid-value",
                  `"mark" of ${where} is initials, picture or none.`,
                );
            } else if (option.key === "actions") {
              const actions = readString(ctx, option.value, `"actions" of ${where}`);
              if (actions === "menu") result.rowActions = "menu";
              else if (actions !== undefined && actions !== "below")
                ctx.error(
                  option.value,
                  "invalid-value",
                  `"actions" of ${where} is below (buttons in the row) or menu.`,
                );
            } else if (option.key === "sections") {
              result.sections = readSections(ctx, option.value, where, names);
            } else if (option.key === "control") {
              result.control = {};
              for (const pair of mapEntries(ctx, option.value, `"control" of ${where}`) ?? []) {
                const field = fields.find((f) => f.name === pair.key);
                const control = readString(ctx, pair.value, `"${pair.key}" in "control"`);
                if (!field) {
                  ctx.error(
                    pair.keyNode,
                    "unknown-field",
                    `${owner} has no field named "${pair.key}".`,
                    didYouMean(
                      pair.key,
                      fields.map((f) => f.name),
                    ),
                  );
                  continue;
                }
                if (control === undefined) continue;
                if (!(CONTROLS as readonly string[]).includes(control)) {
                  ctx.error(
                    pair.value,
                    "unknown-control",
                    `"${control}" is not a control.`,
                    didYouMean(control, CONTROLS) ?? `Available: ${CONTROLS.join(", ")}.`,
                  );
                  continue;
                }
                const unfit = field.formula
                  ? "a computed field is shown, not entered"
                  : controlUnfit(field, control as Control);
                if (unfit)
                  ctx.error(
                    pair.value,
                    "invalid-control",
                    `${pair.key} cannot be a ${control}: ${unfit}.`,
                  );
                else if (control !== "input") result.control[pair.key] = control as Control;
              }
            } else if (option.key === "columns")
              result.columns = names(option.value, `the columns of ${where}`, true);
            else if (option.key === "totals") {
              const totals: string[] = [];
              for (const { name, at } of readNameList(
                ctx,
                option.value,
                `the totals of ${where}`,
              )) {
                const field = fields.find((f) => f.name === name);
                if (!field) {
                  ctx.error(
                    at,
                    "unknown-field",
                    `${owner} has no field named "${name}" to total.`,
                    didYouMean(
                      name,
                      fields.map((f) => f.name),
                    ),
                  );
                  continue;
                }
                if (!(field.type.kind === "scalar" && NUMBERS.includes(field.type.name)))
                  ctx.error(
                    at,
                    "invalid-field",
                    `"${name}" is not a number or an amount, so it has no total.`,
                  );
                else if (field.formula)
                  ctx.error(
                    at,
                    "invalid-field",
                    `"${name}" is computed per record, so the list has no total of it.`,
                  );
                else if (!totals.includes(name)) totals.push(name);
              }
              if (totals.length) result.totals = totals;
            } else if (option.key === "below") {
              result.below = {};
              for (const pair of mapEntries(ctx, option.value, `"below" of ${where}`) ?? []) {
                const known = (name: string, at: ParsedNode | null) => {
                  if (fields.some((f) => f.name === name)) return true;
                  ctx.error(
                    at,
                    "unknown-field",
                    `${model?.name} has no field named "${name}" to show.`,
                    didYouMean(
                      name,
                      fields.map((f) => f.name),
                    ),
                  );
                  return false;
                };
                const second = readString(ctx, pair.value, `"${pair.key}" in "below"`);
                if (
                  known(pair.key, pair.keyNode) &&
                  second !== undefined &&
                  known(second, pair.value)
                )
                  result.below[pair.key] = second;
              }
            } else if (option.key === "results") {
              // Where a calculator's results go on a wide screen; a phone shows them below.
              const results = readString(ctx, option.value, `"results" of ${where}`);
              if (!calculator)
                ctx.error(
                  option.keyNode,
                  "invalid-key",
                  `"results" is for a calculator page; ${page.key} is not one.`,
                );
              else if (results !== "beside" && results !== "below")
                ctx.error(
                  option.value,
                  "invalid-value",
                  `"results" of ${where} is "beside" or "below".`,
                );
              else result.results = results;
            } else result.fieldOrder = names(option.value, `the field order of ${where}`, false);
          }
        }
        if (result.view !== "cards")
          for (const { key, node } of cardOnly)
            ctx.error(
              node,
              "invalid-key",
              `"${key}" is for cards; ${where} shows a table.`,
              "Add view: cards.",
            );
        if (result.sections && result.fieldOrder)
          ctx.error(
            page.keyNode,
            "conflict",
            `${capitalize(where)} has both "sections" and "fieldOrder"; sections order the fields.`,
          );
        // A tiles hero draws its shortcuts as tiles: two or three (a fourth makes a gallery).
        if (spec.pattern.kind === "landing") {
          const hero = spec.pattern.sections.find((s) => s.kind === "hero");
          const count = hero?.shortcuts?.length ?? 0;
          if (hero && result.looks?.[hero.name]?.layout === "tiles" && (count < 2 || count > 3))
            ctx.error(
              (doc.getIn(
                ["pages", page.key, "sections", hero.name, "layout"],
                true,
              ) as ParsedNode) ?? page.keyNode,
              "invalid-value",
              `A tiles hero shows its shortcuts as tiles, two or three; ${page.key}'s hero has ${count}.`,
              `Give it two or three shortcuts in smithable.yml (setShortcuts ${page.key} <page> <page>).`,
            );
        }
        if (spec.pattern.kind === "landing")
          inheritLooks(page.key, spec, result, pageField, headerNode);
        // A mixed page's sections say their own looks only: still, cards where none are drawn go.
        else if (result.looks) dropUndrawnCards(spec, result);
        // Over the hero: a hero whose picture runs across the width, for the header to stand on.
        if (result.header?.over === "hero") {
          const hero =
            spec.pattern.kind === "landing"
              ? spec.sections.find((s) => s.kind === "hero")
              : undefined;
          const heroLook = hero ? result.looks?.[hero.name] : undefined;
          const layout = heroLook?.layout;
          // A text hero on its field: the bar stands on the field, in the page's own text color,
          // which the field's contrast check reads (checkFields).
          const field = !!heroLook?.field && heroLook.field !== "none";
          // The bar is fixed at the top: the hero must be what the page starts with.
          const first =
            spec.pattern.kind === "landing" && spec.pattern.sections[0]?.kind === "hero";
          if (!first) {
            ctx.error(
              (doc.getIn(["pages", page.key, "header", "over"], true) as ParsedNode) ?? headerNode,
              "invalid-value",
              `"over: hero" needs the hero first on ${page.key}, under the header.`,
            );
            delete result.header.over;
            if (!Object.keys(result.header).length) delete result.header;
          } else if (layout !== "cover" && layout !== "photo" && !field) {
            ctx.error(
              (doc.getIn(["pages", page.key, "header", "over"], true) as ParsedNode) ?? headerNode,
              "invalid-value",
              `"over: hero" needs a cover or photo hero, whose picture runs across the width, or a hero on its field; ${page.key}'s hero is ${hero ? (layout ?? "split") : "missing"}.`,
            );
            delete result.header.over;
            if (!Object.keys(result.header).length) delete result.header;
          }
        }
        ux.pages[page.key] = result;
      }
    }
  }
  // Landing pages the file does not name take the app's looks too.
  if (ux.field !== undefined || ux.cards !== undefined || ux.header?.look !== undefined)
    for (const spec of ir.pages.filter((p) => p.pattern.kind === "landing" && !ux.pages[p.id])) {
      const result: PageUx = {};
      inheritLooks(spec.id, spec, result, null, null);
      if (Object.keys(result).length) ux.pages[spec.id] = result;
    }
  // Reuse control compatibility for inherited no-op choices which legacy explicit UX
  // permits. Explicit settings retain their existing diagnostic contract.
  for (const fact of ctx.prepared?.facts ?? []) {
    if (!fact.capability || !fact.page || ctx.prepared?.skipped.has(fact)) continue;
    const page = ir.pages.find((page) => page.id === fact.page);
    const model = ir.models.find((model) => model.name === (page && pageModel(page)));
    const own = ux.pages[fact.page];
    if (!page || !own) continue;
    const summary = model && recordSummary(model, ux.tones, own.summaryFields);
    const hero = page.sections.find((section) => section.kind === "hero");
    const problem = uxChoiceProblem(fact.capability, String(fact.value), {
      kind: page.pattern.kind,
      hasPicture: !!model && !!recordPicture(model),
      hasFilters: !!page.filters?.length,
      hasThread: Object.values(own.lists ?? {}).includes("thread"),
      hasSummary: !!summary && !!(summary.status || summary.amount || summary.dates.length),
      ...(own.summaryFields
        ? { summaryReason: "No summary fields are selected on this page." }
        : {}),
      headerOverHero:
        !!hero &&
        (["cover", "photo"].includes(own.looks?.[hero.name]?.layout ?? "") ||
          (!!own.looks?.[hero.name]?.field && own.looks?.[hero.name]?.field !== "none")),
    });
    if (problem) ctx.prepared?.skipped.set(fact, problem);
  }
  checkBands(ctx, ux, bands, themes);
  checkFields(ctx, ux, fieldLooks, themes, ir, auth, images);
  // A menu tone where it is written: the page's own, else the app's.
  checkMenuTones(
    ctx,
    ux,
    themes,
    (page) =>
      (page ? (doc.getIn(["pages", page, "menu", "tone"], true) as ParsedNode) : null) ??
      (doc.getIn(["menu", "tone"], true) as ParsedNode) ??
      null,
  );
  // Glass where it is written: a section's own, else its page's (inherited, the page's line).
  checkGlass(ctx, ux, themes, (page, section) =>
    section === undefined
      ? ((doc.getIn(["pages", page, "header", "look"], true) as ParsedNode) ??
        (doc.getIn(["header", "look"], true) as ParsedNode) ??
        null)
      : ((doc.getIn(["pages", page, "sections", section, "cards"], true) as ParsedNode) ??
        (doc.getIn(["pages", page, "cards"], true) as ParsedNode) ??
        (doc.getIn(["cards"], true) as ParsedNode) ??
        null),
  );
  // The site's menu needs the frames, which are here, and who may open a page.
  if (auth) checkSiteMenu(ctx, root, ir, auth, ux);
  return done();
}
