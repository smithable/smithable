import { plainly, plainMissingIn } from "./plain.js";
import { recordSummary, type SummaryFields } from "./record-emphasis.js";
import { rejectUnsafeText } from "./text-safety.js";

export { recordSummary } from "./record-emphasis.js";

import { isScalar, LineCounter, type ParsedNode, parseDocument } from "yaml";
import type { AuthIR } from "./auth.js";
import type { ContentIR } from "./content.js";
import "./brand.js";
import { checkKeys, mapEntries, readBoolean, readString } from "./context.js";
import { UxDefaultContext } from "./default-context.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import { reportOtherVersion } from "./format-version.js";
import type { NamePartIR, PageIR, SpecIR } from "./ir.js";
import { finishUxDefaults, prepareUxDefaults, type UxInherited } from "./look-defaults.js";
import { pageModel } from "./patterns.js";
import "./section-looks.js";
import { CARDS_LOOKS, HEADER_MATERIALS } from "./look-plugins.js";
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
  type MENU_PLACEMENTS,
  type MENU_TONES,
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
  cardSpan,
  cardText,
  cardTexts,
  controlUnfit,
  datesBy,
  inlineFields,
  modelCardText,
  notPickable,
  orderOnly,
  RECORD_LISTS,
  type RecordList,
  recordPicture,
  weekBy,
} from "./ux/fields.js";
export { ICONS, type Icon, pageIcon } from "./ux/icons.js";
export {
  LIST_READ_KEYS,
  type ListReadIR,
  READ_KEYS,
  READ_OPENS,
  READ_SECONDS,
  READ_TURNS,
  type ReadIR,
  readableParts,
  screenFields,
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
import { readFieldLook } from "./ux/field-look.js";
import { type Control, type RecordList, recordPicture } from "./ux/fields.js";
import type { Icon } from "./ux/icons.js";
import { readMenu, readPages } from "./ux/pages.js";
import type { ListReadIR, ReadIR } from "./ux/read.js";
import { dropUndrawnCards, headerPair, inheritPageCards, inheritPageField } from "./ux/sections.js";
import { readTheme } from "./ux/theme.js";

/**
 * How the app looks, from smithable.ux.yml (ARCHITECTURE §3.2). Technology-neutral:
 * presets and choices, never CSS. Everything is optional.
 */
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
  /** The line "Built with Smithable" in the public site's footer; unsaid (or false), none. */
  builtWith?: true;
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
   * The long text each card says under its title, or false for none: unsaid, the model's first required one
   * (cardText). A phone shows cards of a table too.
   */
  cardText?: string | false;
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
  /** Field order and record mark overrides for the narrow cards of a list. */
  phone?: { fields?: string[]; mark?: "initials" | "picture" | "none" };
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
  /** The list's records read one after another (docs/design/reading-view.md §3.2). */
  listRead?: ListReadIR;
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
  /** The side a picture stands at; a records section's may stand behind its list. */
  image?: "left" | "right" | "behind";
  columns?: number;
  highlight?: string;
  /** Records', a text's and an FAQ's heading on a wide screen: over the content, or beside it at the start. */
  heading?: "above" | "aside";
  band?: Band;
  /** How this band meets the next section. */
  edge?: "straight" | "curve" | "slant";
  /** A field behind the text, a field look by name (look-plugins.ts) or none: a plain hero, an
   * inverse mediaText, a call to action. */
  field?: string;
  /** Its cards, a cards look by name (look-plugins.ts) or none: the theme's card, opaque. */
  cards?: string;
  /** A records section's cards drawn by a drawing of the project's (drawings/<name>.yml); where it
   * does not fit, the section is as the other keys say. */
  drawing?: string;
  /** A hero shows the app logo in place of its visible title. */
  mark?: "title" | "logo";
  /** A cover or photo hero's wash over its picture: the brand's, a dark scrim (look-gap §4), or
   * paper, the page's own background. */
  overlay?: "brand" | "dark" | "paper";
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
  /** A ledger's unit after a number, or false to omit the figure, including money. */
  figure?: string | false;
  /**
   * A records card's second line, under its title: the field it shows, or two dates, from the first
   * to the second; unsaid, none.
   */
  line?: string | string[];
  /**
   * A records section's own order: a stored field of its model, "-field" the largest or latest
   * first; unsaid, its list page's.
   */
  sort?: string;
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
    const at = version?.value ?? root;
    if (!reportOtherVersion(ctx, at, "ux file", versionText, UX_VERSION))
      ctx.error(at, "invalid-version", `The ux file must start with "smithableUx: ${UX_VERSION}".`);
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
        "builtWith",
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
    if (key === "field") {
      const said = readFieldLook(ctx, value, '"field"');
      if (said !== undefined) {
        ux.field = said;
        appNodes.field = value as ParsedNode;
      }
    }
    if (key === "cards") {
      const said = readString(ctx, value, '"cards"');
      if (said !== undefined && CARDS_LOOKS.includes(said)) {
        ux.cards = said;
        appNodes.cards = value as ParsedNode;
      } else if (said !== undefined)
        ctx.error(value, "invalid-value", `"cards" is one of ${CARDS_LOOKS.join(", ")}.`);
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
    if (key === "builtWith" && readBoolean(ctx, value, '"builtWith"')) ux.builtWith = true;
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
              plainly(plainMissingIn(field.name, "choice", choice.key, values)),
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
    if (key === "pages")
      readPages({ ctx, doc, ux, ir, themes, auth, bands, fieldLooks, inheritLooks }, value);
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
