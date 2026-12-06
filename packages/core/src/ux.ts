import { readSummaryFields, recordSummary, type SummaryFields } from "./record-emphasis.js";
import { rejectUnsafeText } from "./text-safety.js";

export { recordSummary } from "./record-emphasis.js";

import { isScalar, isSeq, LineCounter, type ParsedNode, parseDocument } from "yaml";
import type { AuthIR } from "./auth.js";
import { brandColors } from "./brand.js";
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
import type { FieldIR, ModelIR, NamePartIR, PageIR, SpecIR } from "./ir.js";
import { finishUxDefaults, prepareUxDefaults, type UxInherited } from "./look-defaults.js";
import { capitalize, humanize } from "./naming.js";
import { pageModel, patternInfo } from "./patterns.js";
import { type Band, SECTION_LOOKS } from "./section-looks.js";
import { readNamePart } from "./sections/name-parts.js";
import { didYouMean } from "./suggest.js";
import {
  bandLowContrast,
  FONTS,
  fieldLowContrast,
  type ThemeIR,
  themeNamed,
  themeNames,
  tokensOf,
  withBackground,
} from "./theme.js";
import { PICKED_THEME_NAMES } from "./theme-picked.js";
import {
  ACTIVES,
  CHROMES,
  HEADER_LOOKS,
  type LANDING_WIDTHS,
  NAVIGATIONS,
  uxChoiceProblem,
} from "./ux-capabilities.js";

export { ACTIVES, CHROMES, HEADER_LOOKS, LANDING_WIDTHS, NAVIGATIONS } from "./ux-capabilities.js";

import { threadBindings } from "./thread.js";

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
  };
  pages: Record<string, PageUx>;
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
  /** Ask's manner (docs/design/ask-defaults.md §2): a fixed set of prompt lines each, plain by default. */
  assistant: { voice: Voice };
}

/** Where the menu sits, and its surface (look-gap.md §4). */

/** The assistant's voices: plain (short, no pleasantries), friendly, formal. */
export const VOICES = ["plain", "friendly", "formal"] as const;
export type Voice = (typeof VOICES)[number];

export interface PageUx {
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
   * The filters shown when the list is first reached; the rest fold behind "More filters" (one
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
  /** The line under a record's name on cards and in pickers (record-names.md §3): a name part. */
  subtitle?: NamePartIR;
  /** Smaller parts after the subtitle. */
  detail?: NamePartIR[];
}

/**
 * The fields a row of an inline list shows (`record.lists: { lines: inline }`, A 215): its values,
 * the entered ones as inputs and the computed ones as text, and its references as pickers. Not the
 * reference back to the parent (the row is on it, the first one as addable takes it), nor lists,
 * files, pictures, the record's owner or what the app fills.
 */
export function inlineFields(target: ModelIR, parent: string): FieldIR[] {
  const back = target.fields.find(
    (f) => f.type.kind === "relation" && !f.type.many && f.type.model === parent,
  );
  return target.fields.filter(
    (f) =>
      f !== back &&
      !f.byApp &&
      f.name !== target.ownedBy &&
      !(f.type.kind === "relation" && f.type.many) &&
      !(f.type.kind === "scalar" && ["file", "files", "picture", "pictures"].includes(f.type.name)),
  );
}

/** The field a record's pictures come from (record.pictures, A 215): its first picture field, by type. */
export function recordPicture(model: ModelIR): FieldIR | undefined {
  return model.fields.find(
    (f) =>
      !f.formula &&
      f.type.kind === "scalar" &&
      (f.type.name === "picture" || f.type.name === "pictures"),
  );
}

/**
 * The picture field on top of a list's cards: the one `cover` names, else the model's first
 * picture field in the spec's order, never one picked by its name.
 */
export function cardCover(
  model: ModelIR,
  look: Pick<PageUx, "cover"> | undefined,
): { field: FieldIR; byRule: boolean } | undefined {
  const named = look?.cover && model.fields.find((f) => f.name === look.cover);
  if (named) return { field: named, byRule: false };
  const first = recordPicture(model);
  return first && { field: first, byRule: true };
}

/** How a record page shows a list of related records (`record.lists`). */
export const RECORD_LISTS = ["table", "thread", "inline"] as const;
export type RecordList = (typeof RECORD_LISTS)[number];

/** The ways a field can be entered, chosen by name in the ux file. */
export const CONTROLS = [
  "input",
  "slider",
  "stepper",
  "radio",
  "select",
  "combobox",
  "textarea",
  "switch",
] as const;
export type Control = (typeof CONTROLS)[number];

/** Why a control does not fit a field, or undefined when it does. */
export function controlUnfit(field: FieldIR, control: Control): string | undefined {
  const scalar = field.type.kind === "scalar" ? field.type.name : undefined;
  const number = scalar === "int" || scalar === "decimal" || scalar === "money";
  switch (control) {
    case "input":
      return undefined;
    case "slider":
      return number && field.min !== undefined && field.max !== undefined
        ? undefined
        : "a slider needs a number field with both min and max";
    case "stepper":
      return scalar === "int" ? undefined : "a stepper needs a whole-number field";
    case "radio":
      return (field.type.kind === "choice" && field.type.values.length <= 5) || scalar === "bool"
        ? undefined
        : "radio buttons need a choice of at most five values, or a yes/no";
    case "select":
      return field.type.kind === "choice" || (field.type.kind === "relation" && !field.type.many)
        ? undefined
        : "a select needs a choice or a reference";
    case "combobox":
      return field.type.kind === "relation" && !field.type.many
        ? undefined
        : "a combobox needs a reference";
    case "textarea":
      return scalar === "string" || scalar === "text" || scalar === "markdown"
        ? undefined
        : "a textarea needs a text field";
    case "switch":
      return scalar === "bool" ? undefined : "a switch needs a yes/no field";
  }
}

/** How a landing section looks; which keys a section takes depends on its kind (SECTION_LOOKS). */
export interface SectionLook {
  rhythm?: "standard" | "compact" | "airy";
  measure?: "reading" | "wide";
  fit?: "cover" | "contain";
  aspect?: "landscape" | "portrait" | "square";
  focal?: "center" | "top" | "bottom" | "left" | "right";
  layout?: string;
  image?: "left" | "right";
  columns?: number;
  highlight?: string;
  band?: Band;
  /** A field behind the text (FIELDS): a plain or centered hero, an inverse mediaText, a call to action. */
  field?: "none" | "aurora";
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
  /** A records card's second line, under its title: the field it shows; unsaid, none. */
  line?: string;
}

/**
 * The field a records card shows as its second line (`line`): a stored field read as words, a
 * choice or a number, never a picture, a file or a list.
 */
export function cardLine(model: ModelIR, line?: string): FieldIR | undefined {
  const f = line === undefined ? undefined : model.fields.find((x) => x.name === line);
  if (!f) return undefined;
  if (f.type.kind === "choice") return f;
  return f.type.kind === "scalar" &&
    ["string", "text", "int", "decimal", "email", "phone", "url"].includes(f.type.name)
    ? f
    : undefined;
}

/**
 * The field a records section laid out as a week places each record by (A 215): the one its
 * `by` names, else the model's first date or date-time field, by type.
 */
export function weekBy(model: ModelIR, by?: string): FieldIR | undefined {
  const dated = (f: FieldIR) =>
    f.type.kind === "scalar" && (f.type.name === "date" || f.type.name === "datetime");
  return by === undefined
    ? model.fields.find(dated)
    : model.fields.find((f) => f.name === by && dated(f));
}

/**
 * A section's band (docs/design/look-references.md §3, gap 5): the section across the page's
 * width on one of the theme's surfaces, its text in that surface's own color. none (the default)
 * is today's open section. Not on a hero (its layouts are its own) or a footer (the frame's).
 */
export { BANDS, type Band, SECTION_LOOKS } from "./section-looks.js";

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

/** Navigation icons, named by what they show. */
export const ICONS = [
  "users",
  "user",
  "file",
  "receipt",
  "cart",
  "package",
  "calendar",
  "layers",
  "book",
  "briefcase",
  "building",
  "chart",
  "clipboard",
  "home",
  "mail",
  "settings",
  "star",
  "tag",
  "truck",
  "list",
] as const;
export type Icon = (typeof ICONS)[number];

/** Words in a model's name and the icon they suggest; the first match wins. */
const ICON_WORDS: [RegExp, Icon][] = [
  [
    /customer|client|contact|member|people|person|user|staff|team|instructor|teacher|employee|student|author|coach/i,
    "users",
  ],
  [/invoice|document|contract|quote/i, "file"],
  [/payment|receipt|expense|transaction/i, "receipt"],
  [/order|purchase|cart/i, "cart"],
  [/product|item|inventory|stock|asset/i, "package"],
  [/session|booking|event|appointment|schedule|shift|meeting|reservation/i, "calendar"],
  [/type|category|class|group|kind/i, "layers"],
  [/shipment|delivery/i, "truck"],
  [/task|todo|ticket|issue/i, "clipboard"],
  [/project|deal|opportunity/i, "briefcase"],
  [/company|organi[sz]ation|supplier|vendor|account/i, "building"],
  [/article|post|page|lesson|course/i, "book"],
  [/message|email|mail/i, "mail"],
  [/report|metric|stat/i, "chart"],
  [/tag|label/i, "tag"],
];

/** A page's navigation icon: the one set in smithable.ux.yml, or one suggested by its kind or model. */
export function pageIcon(ux: UxIR, page: PageIR): Icon {
  const set = ux.pages[page.id]?.icon;
  if (set) return set;
  const { icon, manages } = patternInfo(page);
  if (icon) return icon as Icon;
  const model = manages() ?? "";
  return ICON_WORDS.find(([words]) => words.test(model))?.[1] ?? "list";
}
/** The built-in themes' names: the design delivery's four, then the theme library's nine and the theme lab's three. */
export const THEME_PRESETS = [
  ...PICKED_THEME_NAMES,
  "modern",
  "minimal",
  "playful",
  "corporate",
  "coastal",
  "navy",
  "editorial",
  "woodland",
  "contrast",
  "nordic",
  "pastel",
  "midnight",
  "craft",
  "restaurant",
  "street-food",
  "cafe",
  "warm-service",
  "quiet-workspace",
  "ink-and-brass",
  "workbench",
  "stillwater",
  "brass",
  "paperwork",
  "monochrome",
  "softbox",
  "helpdesk",
] as const;
export type ThemePreset = (typeof THEME_PRESETS)[number];

export { FONTS };

/** An image style's id in the image library: lowercase words joined by "-" (ink-wash). */
export const PICTURE_STYLE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

export function emptyUx(): UxIR {
  return {
    theme: { preset: "modern", density: "comfortable", motion: "subtle" },
    pages: {},
    tones: {},
    assistant: { voice: "plain" },
  };
}

/**
 * `record.lists` of a page (docs/design/conversation.md): each a list field of the page's model,
 * shown as a table or a thread. A thread reads its text from the listed model's first long text
 * field, so a model without one cannot be a thread; a required field the reply box cannot fill
 * (no default, not filled by the app, not the reference back) is warned about.
 */
function readRecord(
  ctx: ParseContext,
  node: ParsedNode | null,
  ir: SpecIR,
  model: ModelIR | undefined,
  where: string,
): {
  lists: Record<string, RecordList>;
  summaryFields?: SummaryFields;
  subtitle?: NamePartIR;
  detail?: NamePartIR[];
  header?: "summary";
  first?: "thread";
  pictures?: "aside" | "top";
} {
  const lists: Record<string, RecordList> = {};
  let summaryFields: SummaryFields | undefined;
  let header: "summary" | undefined;
  let first: { at: ParsedNode } | undefined;
  let pictures: "aside" | "top" | undefined;
  let subtitle: NamePartIR | undefined;
  let detail: NamePartIR[] | undefined;
  // A line under the name: a part as namedBy takes them, checked against the page's model.
  const part = (text: string, at: ParsedNode): NamePartIR | undefined => {
    if (!model) {
      ctx.error(at, "invalid-key", `${where} shows no records to name.`);
      return undefined;
    }
    const read = readNamePart(text, model, ir.models);
    if ("problem" in read) {
      ctx.error(
        at,
        read.code ?? "invalid-value",
        `The record of ${where}: ${read.problem}`,
        read.hint,
      );
      return undefined;
    }
    return read.part;
  };
  for (const option of checkKeys(
    ctx,
    mapEntries(ctx, node, `the record of ${where}`) ?? [],
    `the record of ${where}`,
    {
      allowed: ["lists", "subtitle", "detail", "header", "first", "pictures", "summary"],
    },
  )) {
    if (option.key === "summary") {
      const selected = readSummaryFields(ctx, option.value, model);
      if (Object.keys(selected).length) summaryFields = selected;
      continue;
    }
    if (option.key === "first") {
      const look = readString(ctx, option.value, `"first" of the record of ${where}`);
      if (look === "thread") first = { at: option.value as ParsedNode };
      else if (look !== undefined && look !== "form")
        ctx.error(option.value, "invalid-value", `"first" of a record is form or thread.`);
      continue;
    }
    if (option.key === "pictures") {
      const look = readString(ctx, option.value, `"pictures" of the record of ${where}`);
      if (look !== "aside" && look !== "top") {
        if (look !== undefined && look !== "none")
          ctx.error(option.value, "invalid-value", `"pictures" of a record is aside, top or none.`);
        continue;
      }
      if (model && !recordPicture(model))
        ctx.error(
          option.value,
          "invalid-value",
          `${model.name} has no picture or pictures field to show ${look === "aside" ? "beside its fields" : "across its top"}.`,
        );
      else pictures = look;
      continue;
    }
    if (option.key === "header") {
      const look = readString(ctx, option.value, `"header" of the record of ${where}`);
      if (look === "summary") header = look;
      else if (look !== undefined && look !== "none")
        ctx.error(option.value, "invalid-value", `"header" of a record is summary or none.`);
      continue;
    }
    if (option.key === "subtitle") {
      const text = readString(ctx, option.value, `"subtitle" of the record of ${where}`);
      if (text !== undefined) subtitle = part(text, option.value as ParsedNode);
      continue;
    }
    if (option.key === "detail") {
      detail = [];
      for (const { name, at } of readNameList(
        ctx,
        option.value,
        `"detail" of the record of ${where}`,
      )) {
        const p = part(name, at as ParsedNode);
        if (!p) continue;
        if (detail.some((d) => d.field === p.field && d.through === p.through))
          ctx.error(at, "duplicate-name", `The record of ${where} shows ${name} twice.`);
        else detail.push(p);
      }
      continue;
    }
    for (const pair of mapEntries(ctx, option.value, `"lists" of ${where}`) ?? []) {
      const field = model?.fields.find((f) => f.name === pair.key);
      const look = readString(ctx, pair.value, `"${pair.key}" in "lists"`);
      if (!field || field.type.kind !== "relation" || !field.type.many) {
        ctx.error(
          pair.keyNode,
          "unknown-field",
          `${model?.name ?? where} has no list named "${pair.key}".`,
          didYouMean(
            pair.key,
            (model?.fields ?? [])
              .filter((f) => f.type.kind === "relation" && f.type.many)
              .map((f) => f.name),
          ),
        );
        continue;
      }
      if (!(RECORD_LISTS as readonly string[]).includes(look ?? "")) {
        if (look !== undefined)
          ctx.error(
            pair.value,
            "invalid-value",
            `"${pair.key}" in "lists" is table, thread or inline.`,
          );
        continue;
      }
      const target = ir.models.find((m) => m.name === (field.type as { model: string }).model);
      if (look === "inline" && target) {
        // A row asks for the fields inlineFields gives; a required one it leaves out, with no
        // default and not the reference back, has nowhere to be given.
        // A row is added on its parent: the related model refers back to it.
        const back = target.fields.find(
          (f) => f.type.kind === "relation" && !f.type.many && f.type.model === model?.name,
        );
        if (!back) {
          ctx.error(
            pair.value,
            "invalid-value",
            `${target.name} cannot be edited inline: it does not refer back to ${model?.name ?? "the record"}, so a new row would belong to nothing.`,
          );
          continue;
        }
        const asked = inlineFields(target, model?.name ?? "");
        const unasked = target.fields.find(
          (f) =>
            f.required &&
            f !== back &&
            !asked.includes(f) &&
            !f.formula &&
            !f.byApp &&
            f.default === undefined &&
            !f.defaultMe &&
            !f.defaultFormula,
        );
        if (unasked) {
          ctx.error(
            pair.value,
            "invalid-value",
            `${target.name} cannot be edited inline: its ${unasked.name} is required, and a row has no place to give it (a row asks for values and references, not files or pictures).`,
          );
          continue;
        }
        // Its own page in the menu too: the records are edited on their parent, and the page is
        // a second way in that reads as the first.
        const own = ir.pages.find(
          (p) =>
            p.pattern.kind === "crud" &&
            p.pattern.model === target.name &&
            ir.navigation.some((m) => m.pages.includes(p.id)),
        );
        if (own)
          ctx.warning(
            pair.value,
            "inline-in-menu",
            `${humanize(pair.key)} are edited on their ${humanize(model?.name ?? "record").toLowerCase()}; ${own.id} is a page of its own in the menu too.`,
            `Leave ${own.id} out of the navigation in smithable.yml; it stays reachable by its address.`,
          );
      }
      if (look === "thread" && target) {
        const bindings = threadBindings(target);
        const text = bindings.body;
        if (!text) {
          ctx.error(
            pair.value,
            "invalid-value",
            `${target.name} cannot be a thread: it has no long text field (text or markdown) to show as the message.`,
          );
          continue;
        }
        // Where the rule had to pick one of several fields, the model should say which
        // (docs/design/conversation.md §2, `thread`).
        if (bindings.ambiguous.length)
          ctx.warning(
            pair.value,
            "thread-ambiguous",
            `${target.name} has several fields that could be the thread's ${bindings.ambiguous.join(", ")}: the first is used (${bindings.ambiguous.map((p) => (p === "side" ? bindings.side?.field.name : bindings[p]?.name) ?? "?").join(", ")}).`,
            `Say which in smithable.yml: ${target.name}: { thread: { ${bindings.ambiguous.map((p) => (p === "side" ? `side: { field: ${bindings.side?.field.name}, ours: ${bindings.side?.ours} }` : `${p}: ${bindings[p]?.name}`)).join(", ")} } } (setThread).`,
          );
        // What the reply box cannot fill: it asks for the text and the attachments, fixes the
        // reference back, and leaves the rest to defaults and the app.
        for (const f of target.fields) {
          const filled =
            f === text ||
            !f.required ||
            f.formula ||
            f.default !== undefined ||
            f.defaultMe ||
            f.defaultFormula ||
            (f.type.kind === "relation" && f.type.model === model?.name && !f.type.many) ||
            (f.type.kind === "scalar" &&
              ["file", "files", "picture", "pictures"].includes(f.type.name));
          if (!filled)
            ctx.warning(
              pair.value,
              "thread-needs-form",
              `${target.name}.${f.name} is required and the reply box does not ask for it: give it a default, or \`by: app\`, or the thread shows Add ${humanize(target.name).toLowerCase()} instead.`,
            );
        }
      }
      lists[pair.key] = look as RecordList;
    }
  }
  const threaded = Object.values(lists).includes("thread");
  if (first && !threaded)
    ctx.error(
      first.at,
      "invalid-value",
      `The record of ${where} shows no list as a thread to put before the form.`,
      "Show one as a conversation first: lists: { <list>: thread }.",
    );
  return {
    lists,
    ...(summaryFields ? { summaryFields } : {}),
    ...(subtitle ? { subtitle } : {}),
    ...(detail ? { detail } : {}),
    ...(header ? { header } : {}),
    ...(first && threaded ? { first: "thread" as const } : {}),
    ...(pictures ? { pictures } : {}),
  };
}

/** Parses smithable.ux.yml and checks every page and field it names against the spec. */
/**
 * Why a page's filter cannot be picked by `filters.pick` (A 208), in the words the ux file's check
 * and setFilterPick both give; undefined for a filter on a reference to a record.
 */
export function notPickable(name: string, field: FieldIR | undefined): string | undefined {
  if (field?.type.kind === "relation" && field.type.model === "User")
    return `${name} refers to a person; its filter is Mine, Unassigned and the people by name, never a search.`;
  if (field?.type.kind === "relation" && !field.type.many) return undefined;
  const kind =
    field?.type.kind === "choice"
      ? "a choice"
      : field
        ? `a ${field.type.kind === "scalar" ? field.type.name : "list"}`
        : "not a field";
  return `${name} is ${kind}; only a filter on a reference can be a search.`;
}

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
      ],
      later: ["menus", "sections"],
    },
  );

  for (const { key, value } of known) {
    if (key === "theme") readTheme(ctx, value, `"theme"`, themes, ux.theme);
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
          allowed: ["voice"],
        },
      )) {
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
            "calendar",
            "width",
          ],
          later: ["detail"],
        })) {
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
            const record = readRecord(ctx, part.value, ir, model, where);
            if (Object.keys(record.lists).length) result.lists = record.lists;
            if (record.summaryFields) result.summaryFields = record.summaryFields;
            if (record.subtitle) result.subtitle = record.subtitle;
            if (record.detail?.length) result.detail = record.detail;
            if (record.header) result.recordHeader = record.header;
            if (record.first) result.recordFirst = record.first;
            if (record.pictures) result.recordPictures = record.pictures;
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
          const field = heroLook?.field === "aurora";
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
          own.looks?.[hero.name]?.field === "aurora"),
    });
    if (problem) ctx.prepared?.skipped.set(fact, problem);
  }
  checkBands(ctx, ux, bands, themes);
  checkFields(ctx, ux, fieldLooks, themes);
  return done();
}

/** A field a section's look gives: the light one, or an inverse band's dark aurora. */
type FieldAt = { page: string; section: string; field: "light" | "dark"; node: ParsedNode | null };

/** A page's theme's tokens in a mode, the brand's colours on top, as the kit draws them. */
function pageTokens(
  ux: UxIR,
  page: string,
  mode: "light" | "dark",
  themes: readonly ThemeIR[] | undefined,
) {
  const own = { ...ux.theme, ...ux.pages[page]?.theme };
  const named = themeNamed(own.preset ?? "modern", themes);
  if (!named) return undefined;
  const theme = (own.background && withBackground(named, own.background)) || named;
  // With a brand colour the app's primary, ring and accent are the brand's (brandColors), so
  // the band is checked with those, not the preset's own (kiosk's false warning, 2026-11-01).
  return tokensOf(
    theme,
    mode,
    own.primary && /^#[0-9a-f]{6}$/i.test(own.primary) ? brandColors(own.primary, theme, mode) : {},
  );
}

/** A field whose text would not read where its wash is strongest: a warning, as a band's. */
function checkFields(
  ctx: ParseContext,
  ux: UxIR,
  fields: FieldAt[],
  themes: readonly ThemeIR[] | undefined,
): void {
  for (const f of fields)
    for (const mode of ["light", "dark"] as const) {
      const tokens = pageTokens(ux, f.page, mode, themes);
      if (tokens && fieldLowContrast(tokens, f.field).length)
        ctx.warning(
          f.node,
          "field-contrast",
          `On the field of ${f.section} (page "${f.page}"), in ${mode} mode, the text may be hard to read.`,
          `Take the field away (setSectionLook ${f.page} ${f.section} field none), or choose a theme or brand colour that reads on it.`,
        );
    }
}

/** A band a section's look gives, where it is written. */
type BandAt = { page: string; section: string; band: Band; node: ParsedNode | null };

/**
 * A band whose text would not read on its surface, in the page's theme (the app's, or the
 * landing page's own, with the brand's background) in light or dark mode: a warning, as the
 * theme's own colors are checked (checkContrast), not a silent result.
 */
function checkBands(
  ctx: ParseContext,
  ux: UxIR,
  bands: BandAt[],
  themes: readonly ThemeIR[] | undefined,
): void {
  for (const b of bands) {
    for (const mode of ["light", "dark"] as const) {
      const tokens = pageTokens(ux, b.page, mode, themes);
      if (!tokens) break;
      const low = bandLowContrast(tokens, b.band);
      if (low.length)
        ctx.warning(
          b.node,
          "band-contrast",
          // Plain words, as a theme's own contrast is said (hardToRead): no colour names, no ratios.
          `On the ${b.band} band of ${b.section} (page "${b.page}"), in ${mode} mode, ${low.every((l) => l.text === "primary") ? "its eyebrows and links" : "the text"} may be hard to read.`,
          `Choose another band (setSectionLook ${b.page} ${b.section} band muted|inverse|primary|none), or a theme whose colours read on that surface.`,
        );
    }
  }
}

/** A landing page's `header:` in the ux file, checked against HEADER_LOOKS. */
function readHeaderLook(ctx: ParseContext, node: ParsedNode | null, where: string): HeaderLook {
  const at = `the header of ${where}`;
  const look: HeaderLook = {};
  for (const option of checkKeys(ctx, mapEntries(ctx, node, at) ?? [], at, {
    allowed: Object.keys(HEADER_LOOKS),
  })) {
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
  return look;
}

/** A landing page's `sections:` in the ux file: each named section's look, checked by its kind. */
function readSectionLooks(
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
        didYouMean(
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
              didYouMean(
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
      const value = isScalar(option.value) ? option.value.value : undefined;
      // No wash at all would leave the hero's text on a bare photograph.
      if (section.kind === "hero" && option.key === "overlay" && value === "none") {
        ctx.error(
          option.value,
          "invalid-value",
          `The text of ${at.replace("the look of ", "")} stands on the picture; brand or dark keeps it readable.`,
        );
        continue;
      }
      if (
        values === "text"
          ? typeof value !== "string" || !value.trim()
          : !values?.includes(value as string | number | boolean)
      ) {
        ctx.error(
          option.value,
          "invalid-value",
          values === "text"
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
      // A field stands behind text on the page's own surface: a plain or centered hero.
      if (look.field === "aurora" && look.layout !== "plain" && look.layout !== "centered") {
        delete look.field;
        ctx.error(
          options.find((o) => o.key === "field")?.keyNode ?? null,
          "invalid-key",
          `"field" goes with a plain or centered hero, where the text stands on the page's own surface.`,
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
        `"columns" of ${at} is for the list layout; the accordion is one column.`,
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
    // A week places each record by a date: the one `by` names, else the model's first.
    if (section.kind === "records") {
      const model = ir.models.find((m) => m.name === section.model);
      if (look.by !== undefined && look.layout !== "week") {
        ctx.error(entry.value, "invalid-key", `"by" goes with layout: week.`);
        delete look.by;
      } else if (look.layout === "week" && model && !weekBy(model, look.by)) {
        ctx.error(
          options.find((option) => option.key === (look.by === undefined ? "layout" : "by"))
            ?.value ?? entry.value,
          "invalid-value",
          look.by === undefined
            ? `A week needs a date to place each record by; ${model.name} has none.`
            : `"by" needs a date or date-time field of ${model.name}: ${look.by} is not one.`,
        );
        delete look.by;
      }
      // A card's second line names a field of the model that reads as words or a number.
      if (look.line !== undefined && model && !cardLine(model, look.line)) {
        ctx.error(
          options.find((option) => option.key === "line")?.value ?? entry.value,
          "invalid-value",
          `"line" needs a field of ${model.name} shown as words or a number: ${look.line} is not one.`,
        );
        delete look.line;
      }
    }
    // The dark aurora is an inverse band's; a call to action's light field is on the page's own
    // surface, in place of its primary box, under no band.
    if (look.field === "aurora" && section.kind !== "hero") {
      const fieldNode = options.find((o) => o.key === "field");
      const refused =
        section.kind === "mediaText"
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
          field: section.kind === "mediaText" ? "dark" : "light",
          node: fieldNode?.value ?? entry.value,
        });
    } else if (look.field === "aurora")
      fields.push({
        page: page.id,
        section: entry.key,
        field: "light",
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

/** A theme's keys (preset, brand, density, motion) into `target`: the app's, or a landing page's own. */
function readTheme(
  ctx: ParseContext,
  value: ParsedNode | null,
  where: string,
  themes: readonly ThemeIR[] | undefined,
  target: Partial<UxIR["theme"]>,
): void {
  let densityGiven = false;
  let motionGiven = false;
  let backgroundAt: ParsedNode | null = null;
  for (const entry of checkKeys(ctx, mapEntries(ctx, value, where) ?? [], where, {
    allowed: ["preset", "brand", "density", "motion"],
    later: ["radius", "darkMode"],
  })) {
    if (entry.key === "preset") {
      const preset = readString(ctx, entry.value, `"preset"`);
      const names = themeNames(themes);
      if (preset !== undefined && !names.includes(preset)) {
        ctx.error(
          entry.value,
          "unknown-preset",
          `There is no theme "${preset}".`,
          didYouMean(preset, names) ?? `Available: ${names.join(", ")}.`,
        );
      } else if (preset !== undefined) target.preset = preset;
    } else if (entry.key === "density") {
      const density = readString(ctx, entry.value, `"density"`);
      densityGiven = true;
      if (density === "comfortable" || density === "standard" || density === "compact")
        target.density = density;
      else if (density !== undefined)
        ctx.error(
          entry.value,
          "invalid-value",
          `"density" must be comfortable, standard or compact.`,
        );
    } else if (entry.key === "motion") {
      const motion = readString(ctx, entry.value, `"motion"`);
      motionGiven = true;
      if (motion === "none" || motion === "subtle" || motion === "lively") target.motion = motion;
      else if (motion !== undefined)
        ctx.error(entry.value, "invalid-value", `"motion" must be none, subtle or lively.`);
    } else {
      for (const brand of checkKeys(ctx, mapEntries(ctx, entry.value, `"brand"`) ?? [], `"brand"`, {
        allowed: ["primary", "background", "font"],
      })) {
        const text = readString(ctx, brand.value, `"${brand.key}"`);
        if (text === undefined) continue;
        if (brand.key === "primary" || brand.key === "background") {
          if (/^#[0-9a-fA-F]{6}$/.test(text)) target[brand.key] = text.toLowerCase();
          else
            ctx.error(
              brand.value,
              "invalid-color",
              `"${brand.key}" must be a color like "#2563eb".`,
            );
          if (brand.key === "background") backgroundAt = brand.value;
        } else if ((FONTS as readonly string[]).includes(text)) {
          target.font = text;
        } else {
          ctx.error(
            brand.value,
            "unknown-font",
            `"${text}" is not one of the available fonts.`,
            didYouMean(text, FONTS) ?? `Available: ${FONTS.join(", ")}.`,
          );
        }
      }
    }
  }
  // A background the theme cannot keep readable (a color too loud for text) is said, not used.
  const theme = themeNamed(target.preset ?? "modern", themes);
  if (target.background && theme && !withBackground(theme, target.background)) {
    ctx.warning(
      backgroundAt,
      "unreadable-background",
      `On the background ${target.background}, the ${theme.name} theme's text would not read; it keeps its own background.`,
    );
    delete target.background;
  }
  // Without a density of its own, a theme's own (corporate is compact).
  const own = target.preset ? themeNamed(target.preset, themes)?.density : undefined;
  if (!densityGiven && own) target.density = own;
  // The same for motion (playful is lively).
  const moves = target.preset ? themeNamed(target.preset, themes)?.motion : undefined;
  if (!motionGiven && moves) target.motion = moves;
}

/** A form's groups: a list of { name, fields }, no field in two of them. */
function readSections(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  names: (node: ParsedNode | null, what: string, allowComputed: boolean) => string[],
): { name: string; fields: string[] }[] {
  if (!isSeq(node)) {
    ctx.error(node, "expected-list", `"sections" of ${where} is a list of { name, fields }.`);
    return [];
  }
  const sections: { name: string; fields: string[] }[] = [];
  const seen = new Set<string>();
  for (const item of node.items as ParsedNode[]) {
    const entries = checkKeys(
      ctx,
      mapEntries(ctx, item, `a section of ${where}`) ?? [],
      `a section of ${where}`,
      {
        allowed: ["name", "fields"],
      },
    );
    const name = readString(
      ctx,
      entries.find((e) => e.key === "name")?.value ?? null,
      `"name" of a section of ${where}`,
    );
    if (name === undefined) continue;
    if (!/^[a-z][A-Za-z0-9-]*$/.test(name) || sections.some((s) => s.name === name)) {
      ctx.error(
        item,
        "invalid-value",
        `A section's name is camelCase or kebab-case and used once: "${name}".`,
      );
      continue;
    }
    const fields = names(
      entries.find((e) => e.key === "fields")?.value ?? null,
      `the fields of section "${name}" of ${where}`,
      false,
    );
    for (const f of fields)
      if (seen.has(f)) ctx.error(item, "conflict", `"${f}" is in two sections of ${where}.`);
      else seen.add(f);
    sections.push({ name, fields });
  }
  return sections;
}
