import { AI_BADGE_OFF_REFUSAL, badgedByDefault, type PictureKind } from "../content.js";
import { formatDiagnostic } from "../diagnostics.js";
import type { SpecIR } from "../ir.js";
import { LOOK_KEYS, type LookKey, type LookReset, sameLookTheme } from "../look.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../operation.js";
import { pageModel } from "../patterns.js";
import { SUMMARY_PARTS } from "../record-emphasis.js";
import { parseTheme } from "../theme.js";
import { resetThemeSetting, writeThemeSettings } from "../theme-look-edit.js";
import {
  ACTIVES,
  CHROMES,
  CONTROLS,
  FONTS,
  HEADER_LOOKS,
  ICONS,
  NAVIGATIONS,
  notPickable,
  PICTURE_STYLE,
  SECTION_LOOKS,
  THEME_PRESETS,
  TONES,
  VOICES,
  type Voice,
} from "../ux.js";
import { UX_CAPABILITIES } from "../ux-capabilities.js";
import { partText, readNamePart } from "./name-parts.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import { pageNamed } from "./ux-operations/shared.js";

const setTheme: Operation<{
  preset?: string;
  primary?: string;
  background?: string;
  font?: string;
  density?: string;
  motion?: string;
  page?: string;
}> = {
  name: "setTheme",
  sets: [
    "smithable.ux.yml:theme.preset",
    "smithable.ux.yml:theme.motion",
    "smithable.ux.yml:theme.density",
    "smithable.ux.yml:theme.brand.primary",
    "smithable.ux.yml:theme.brand.background",
    "smithable.ux.yml:theme.brand.font",
    "smithable.ux.yml:pages.*.theme.preset",
    "smithable.ux.yml:pages.*.theme.motion",
    "smithable.ux.yml:pages.*.theme.density",
    "smithable.ux.yml:pages.*.theme.brand",
  ],
  summary:
    'Choose the theme preset, primary (brand) color, background color, font, density or motion. The color argument is primary (a hex color). Use preset for a named theme ("none" removes a color or the font; for motion it means no motion).',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      preset: {
        type: "string",
        description: `A built-in theme (${THEME_PRESETS.join(", ")}) or one of the project's themes/<name>.yml.`,
      },
      primary: { type: "string", description: 'A color like "#2563eb", or "none".' },
      background: {
        type: "string",
        description:
          'A background color like "#f5efe6" (a wash in light and dark mode), or "none".',
      },
      font: { type: "string", description: `${FONTS.join(", ")}, or "none".` },
      density: {
        type: "string",
        enum: ["comfortable", "standard", "compact", "none"],
        description:
          'How much space the lists and forms take; on a page, "none" returns to the app\'s.',
      },
      motion: {
        type: "string",
        enum: ["none", "subtle", "lively"],
        description: "How much the app moves; a visitor's reduced-motion setting always wins.",
      },
      page: refTo(
        { ref: "page", label: "Landing page" },
        { description: "A landing page given its own theme; without it, the app's theme." },
      ),
    },
  },
  positional: [],
  // "Use the corporate theme", "Set the look: primary color #1d4ed8, compact density".
  describe: ({ page, ...args }) => {
    const { preset, ...rest } = args as Record<string, unknown>;
    const where = page ? ` on the ${page} page` : "";
    const WORDS: Record<string, string> = { primary: "primary color", background: "background" };
    const others = Object.entries(rest).map(([k, v]) =>
      k === "motion" && v === "none"
        ? "no motion"
        : k === "density" || k === "font" || k === "motion"
          ? `${v} ${k}`
          : `${WORDS[k] ?? k} ${v}`,
    );
    const named = String(preset);
    const theme =
      preset === undefined
        ? ""
        : `Use the ${named.charAt(0).toUpperCase()}${named.slice(1)} theme${where}`;
    if (!others.length) return theme || `Set the look${where}`;
    return theme
      ? `${theme}, with ${others.join(", ")}`
      : `Set the look${where}: ${others.join(", ")}`;
  },
  destructive: () => false,
  apply({ ux }, args, ir) {
    writeThemeSettings(ux, args, ir);
    return [];
  },
};

const setFrame: Operation<{ page: string; frame: "site" | "app" | "none" | "default" }> = {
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
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    ux.put(["pages", page, "frame"], frame === "default" ? undefined : frame, { prune: 0 });
    return [];
  },
};

/** A calendar's blocks coloured by a field (look-gap §4); none takes the colour away. */
const setCalendarColor: Operation<{ page: string; field: string }> = {
  name: "setCalendarColor",
  sets: ["smithable.ux.yml:pages.*.calendar.colorBy"],
  summary:
    "Colour a calendar's blocks by a choice field (its values' tones), a reference (each record its own colour) or a choice one reference away (classType.level); none takes it away.",
  schema: {
    type: "object",
    required: ["page", "field"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      field: {
        type: "string",
        description: "A field of the calendar's model, a.b one reference away, or none.",
      },
    },
  },
  positional: ["page", "field"],
  describe: ({ page, field }) =>
    field === "none"
      ? `Show the ${page} calendar in one colour`
      : `Colour the ${page} calendar by ${field}`,
  destructive: () => false,
  apply({ ux }, { page, field }, ir) {
    calendarPage(ir, page);
    ux.put(["pages", page, "calendar", "colorBy"], field === "none" ? undefined : field, {
      prune: 0,
    });
    return [];
  },
};

/** How a calendar shows its records (A 215): week (the default), agenda or days. */
const setCalendarView: Operation<{ page: string; view: "week" | "agenda" | "days" | "inherit" }> = {
  name: "setCalendarView",
  sets: ["smithable.ux.yml:pages.*.calendar.view"],
  summary:
    "Show a calendar as the week's grid (the default), an agenda (the coming weeks as one list by day) or days (the coming days side by side, each a list). week keeps an explicit choice; inherit leaves it to the theme.",
  schema: {
    type: "object",
    required: ["page", "view"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      view: {
        enum: [...UX_CAPABILITIES.calendarView.values, "inherit"],
        description: "week, agenda, days, or inherit.",
      },
    },
  },
  positional: ["page", "view"],
  describe: ({ page, view }) =>
    view === "inherit"
      ? `Inherit the calendar view of ${page} from its theme`
      : `Show the ${page} calendar as ${view === "week" ? "the week's grid" : view === "agenda" ? "an agenda" : "days side by side"}`,
  destructive: () => false,
  apply({ ux }, { page, view }, ir) {
    calendarPage(ir, page);
    ux.put(["pages", page, "calendar", "view"], view === "inherit" ? undefined : view, {
      prune: 0,
    });
    return [];
  },
};

/** A calendar's own filters (A 215): timeOfDay, or none. */
const setCalendarFilters: Operation<{ page: string; filters?: string[] }> = {
  name: "setCalendarFilters",
  sets: [
    "smithable.ux.yml:pages.*.calendar.filters",
    "smithable.ux.yml:pages.*.calendar.filters.*",
  ],
  summary:
    "Give a calendar its own filters: timeOfDay (morning before 12, afternoon 12 to 17, evening from 17, by the start hour); none takes them away.",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      filters: {
        type: "array",
        items: { enum: ["timeOfDay"] },
        description: "timeOfDay, or none.",
      },
    },
  },
  positional: ["page", "...filters"],
  describe: ({ page, filters }) =>
    filters?.length
      ? `Filter the ${page} calendar by time of day`
      : `No filters of its own on the ${page} calendar`,
  destructive: () => false,
  apply({ ux }, { page, filters }, ir) {
    calendarPage(ir, page);
    ux.put(["pages", page, "calendar", "filters"], filters?.length ? filters : undefined, {
      prune: 0,
    });
    return [];
  },
};

/** The places left on each of a calendar's blocks (look-gap §4); none takes them away. */
const setCalendarCapacity: Operation<{ page: string; left: string; of?: string; look?: string }> = {
  name: "setCalendarCapacity",
  summary:
    "Show the places left on a calendar's blocks, from two number fields, as a number, pips or a bar; none takes it away.",
  sets: [
    "smithable.ux.yml:pages.*.calendar.capacity",
    "smithable.ux.yml:pages.*.calendar.capacity.left",
    "smithable.ux.yml:pages.*.calendar.capacity.of",
    "smithable.ux.yml:pages.*.calendar.capacity.look",
  ],
  schema: {
    type: "object",
    required: ["page", "left"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      left: {
        type: "string",
        description: "The number field of places left (placesLeft), or none.",
      },
      of: { type: "string", description: "The number field of places there are (capacity)." },
      look: {
        type: "string",
        enum: UX_CAPABILITIES.capacityLook.values,
        description: "number (default), pips or bar.",
      },
    },
  },
  positional: ["page", "left", "of"],
  describe: ({ page, left, of }) =>
    left === "none"
      ? `Show no places left on the ${page} calendar`
      : `Show ${left} of ${of} on the ${page} calendar`,
  destructive: () => false,
  apply({ ux }, { page, left, of, look }, ir) {
    calendarPage(ir, page);
    if (left !== "none" && !of)
      throw new OperationError("Name both fields: the places left and the places there are.");
    ux.put(
      ["pages", page, "calendar", "capacity"],
      left === "none"
        ? undefined
        : { left, of: of as string, ...(look && look !== "number" ? { look } : {}) },
      { prune: 0 },
    );
    return [];
  },
};

/** A calendar page by its name, or the refusal that says what it is instead. */
function calendarPage(ir: SpecIR, page: string) {
  const found = ir.pages.find((p) => p.id === page);
  if (!found) throw new OperationError(`There is no page named "${page}".`);
  if (found.pattern.kind !== "calendar")
    throw new OperationError(`${page} is not a calendar page.`);
}

/** A list's mark before each title (look-gap §4); none takes it away. */
const setTableMark: Operation<{ page: string; mark: "initials" | "picture" | "none" | "inherit" }> =
  {
    name: "setTableMark",
    summary:
      "Put a round mark before each record's title in a list: its initials, or its picture; none takes it away.",
    sets: ["smithable.ux.yml:pages.*.table.mark"],
    schema: {
      type: "object",
      required: ["page", "mark"],
      additionalProperties: false,
      properties: {
        page: refTo({ ref: "page", label: "Page" }),
        mark: {
          type: "string",
          enum: [...UX_CAPABILITIES.mark.values, "inherit"],
          description: "initials, picture, none, or inherit.",
        },
      },
    },
    positional: ["page", "mark"],
    describe: ({ page, mark }) =>
      mark === "inherit"
        ? `Inherit the record mark of ${page} from its theme`
        : mark === "none"
          ? `Show no mark before the titles on ${page}`
          : `Mark each record on ${page} with its ${mark === "picture" ? "picture" : "initials"}`,
    destructive: () => false,
    apply({ ux }, { page, mark }, ir) {
      pageNamed(ir, page);
      ux.put(["pages", page, "table", "mark"], mark === "inherit" ? undefined : mark, { prune: 0 });
      return [];
    },
  };

/** A list's rows' actions: buttons (below) or a menu at the row's end (look-gap §4). */
const setRowActions: Operation<{ page: string; actions: "below" | "menu" | "inherit" }> = {
  name: "setRowActions",
  sets: ["smithable.ux.yml:pages.*.table.actions"],
  summary:
    "Show each row's actions as buttons (below, the default) or in a … menu at the row's end. below keeps an explicit choice; inherit leaves it to the theme.",
  schema: {
    type: "object",
    required: ["page", "actions"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      actions: {
        type: "string",
        enum: [...UX_CAPABILITIES.rowActions.values, "inherit"],
        description: "below, menu, or inherit.",
      },
    },
  },
  positional: ["page", "actions"],
  describe: ({ page, actions }) =>
    actions === "inherit"
      ? `Inherit the row actions of ${page} from its theme`
      : actions === "menu"
        ? `Put each row's actions on ${page} in a menu`
        : `Show each row's actions on ${page} as buttons`,
  destructive: () => false,
  apply({ ux }, { page, actions }, ir) {
    pageNamed(ir, page);
    ux.put(["pages", page, "table", "actions"], actions === "inherit" ? undefined : actions, {
      prune: 0,
    });
    return [];
  },
};

const setColumns: Operation<{ page: string; columns?: string[] }> = {
  name: "setColumns",
  sets: ["smithable.ux.yml:pages.*.table.columns", "smithable.ux.yml:pages.*.table.columns.*"],
  summary: "Choose which fields a page's table shows, in order (none: back to the default).",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      columns: refTo({ ref: "field", page: "page", label: "Columns" }, {}, true),
    },
  },
  positional: ["page", "...columns"],
  describe: ({ page, columns }) =>
    columns?.length
      ? `Show ${columns.join(", ")} in the ${page} table`
      : `Show the default columns in the ${page} table`,
  destructive: () => false,
  apply(editors, { page, columns }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    editors.ux.put(["pages", page, "table", "columns"], columns?.length ? columns : undefined, {
      prune: 0,
    });
    return [];
  },
};

/** The field types a totals row adds up. */
const NUMBERS = ["int", "decimal", "money"];

const setTotals: Operation<{ page: string; totals?: string[] }> = {
  name: "setTotals",
  sets: ["smithable.ux.yml:pages.*.table.totals", "smithable.ux.yml:pages.*.table.totals.*"],
  summary:
    "Give a page's table a last row with the sum of these number or amount fields, and the count, over every record the viewer may see that fits the filters (none: no totals row).",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      totals: refTo({ ref: "field", page: "page", label: "Totals" }, {}, true),
    },
  },
  positional: ["page", "...totals"],
  describe: ({ page, totals }) =>
    totals?.length
      ? `Total ${totals.join(", ")} under the ${page} table`
      : `No totals under the ${page} table`,
  destructive: () => false,
  apply(editors, { page, totals }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    if (!found) throw new OperationError(`There is no page named "${page}".`);
    const model = ir.models.find((m) => m.name === pageModel(found));
    for (const name of totals ?? []) {
      const field = model?.fields.find((f) => f.name === name);
      if (!field) throw new OperationError(`${model?.name ?? page} has no field named "${name}".`);
      if (!(field.type.kind === "scalar" && NUMBERS.includes(field.type.name)))
        throw new OperationError(`"${name}" is not a number or an amount, so it has no total.`);
      if (field.formula)
        throw new OperationError(
          `"${name}" is computed per record, so the list has no total of it.`,
        );
    }
    const once = [...new Set(totals ?? [])];
    editors.ux.put(["pages", page, "table", "totals"], once.length ? once : undefined, {
      prune: 0,
    });
    return [];
  },
};

/** No detail parts: none given, or the one word "none". */
const noDetail = (detail?: string[]) =>
  !detail?.length || (detail.length === 1 && detail[0] === "none");

const setRecordLines: Operation<{ page: string; subtitle?: string; detail?: string[] }> = {
  name: "setRecordLines",
  summary:
    'What a page shows under a record\'s name on cards and in pickers (docs/design/record-names.md §3): a subtitle and detail parts, each a field, a reference or a field one reference away; "none" takes the subtitle away, an empty detail list the details.',
  sets: ["smithable.ux.yml:pages.*.record.subtitle", "smithable.ux.yml:pages.*.record.detail"],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      subtitle: {
        type: "string",
        description: 'The line under the name, e.g. instructor.name; "none" removes it.',
      },
      detail: {
        type: "array",
        items: { type: "string" },
        description:
          "Smaller parts after it, e.g. classType.level capacity; none (or no parts) removes them.",
      },
    },
  },
  positional: ["page", "subtitle"],
  describe: ({ page, subtitle, detail }) =>
    subtitle === "none" && noDetail(detail)
      ? `Show only the name on the ${page} page's records`
      : `Under a record's name on the ${page} page, show ${[subtitle && subtitle !== "none" ? subtitle : "", ...(noDetail(detail) ? [] : (detail ?? []))].filter(Boolean).join(", ")}`,
  destructive: () => false,
  apply(editors, { page, subtitle, detail }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    if (!found) throw new OperationError(`There is no page named "${page}".`);
    const model = ir.models.find((m) => m.name === pageModel(found));
    if (!model) throw new OperationError(`The ${page} page shows no records to name.`);
    if (subtitle === undefined && detail === undefined)
      throw new OperationError("Say what to show: a subtitle, detail parts, or none.");
    const check = (text: string) => {
      const read = readNamePart(text, model, ir.models);
      if ("problem" in read)
        throw new OperationError(`${read.problem}${read.hint ? ` ${read.hint}` : ""}`);
      return partText(read.part);
    };
    if (subtitle !== undefined)
      editors.ux.put(
        ["pages", page, "record", "subtitle"],
        subtitle === "none" ? undefined : check(subtitle),
        { prune: 0 },
      );
    if (detail !== undefined) {
      const parts = noDetail(detail) ? undefined : detail.map(check);
      const line =
        subtitle === undefined ? editors.ux.get(["pages", page, "record", "subtitle"]) : subtitle;
      const twice = parts?.find((p, i) => parts.indexOf(p) !== i || p === line);
      if (twice) throw new OperationError(`The ${page} page would show ${twice} twice.`);
      editors.ux.put(["pages", page, "record", "detail"], parts, { prune: 0 });
    }
    return [];
  },
};

const setLandingWidth: Operation<{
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
    if (!found) throw new OperationError(`There is no page named "${page}".`);
    if (found.pattern.kind !== "landing")
      throw new OperationError(`A width is for a landing page; ${page} is not one.`);
    editors.ux.put(["pages", page, "width"], width === "inherit" ? undefined : width, { prune: 0 });
    return [];
  },
};

const setRecordList: Operation<{
  page: string;
  field: string;
  look: "thread" | "table" | "inline";
}> = {
  name: "setRecordList",
  summary:
    "Show a list of related records on a page's record as a table (the default), a thread (a conversation with a reply box) or inline (rows edited in place, each saved on its own). The last thread shown as a table or inline takes record.first with it.",
  sets: ["smithable.ux.yml:pages.*.record.lists", "smithable.ux.yml:pages.*.record.lists.*"],
  schema: {
    type: "object",
    required: ["page", "field", "look"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      field: refTo({ ref: "field", page: "page", label: "List" }),
      look: { enum: UX_CAPABILITIES.recordList.values, description: "table, thread or inline." },
    },
  },
  positional: ["page", "field", "look"],
  describe: ({ page, field, look }) =>
    look === "thread"
      ? `Show ${field} on the ${page} page's records as a conversation`
      : look === "inline"
        ? `Edit ${field} in place on the ${page} page's records`
        : `Show ${field} on the ${page} page's records as a table`,
  destructive: () => false,
  apply(editors, { page, field, look }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    // A table is the default: setting it takes the key away, and an empty record block with it.
    editors.ux.put(["pages", page, "record", "lists", field], look === "table" ? undefined : look, {
      prune: 0,
    });
    // A page that led with its thread leads with its form once no thread is left (A 215 (10)):
    // `first: thread` goes, since the file would not be valid with it. An explicit `first: form`
    // stays; it may mask a theme's default.
    const lists = ["pages", page, "record", "lists"];
    const first = ["pages", page, "record", "first"];
    if (
      editors.ux.has(first) &&
      editors.ux.get(first) === "thread" &&
      !Object.values(editors.ux.has(lists) ? (editors.ux.get(lists) as object) : {}).includes(
        "thread",
      )
    )
      editors.ux.put(first, undefined, { prune: 0 });
    return [];
  },
};

const setRecordPictures: Operation<{ page: string; look: "aside" | "top" | "none" | "inherit" }> = {
  name: "setRecordPictures",
  sets: ["smithable.ux.yml:pages.*.record.pictures"],
  summary:
    "Show a record's pictures large on its view: aside (beside the fields), top (across the top, with a strip to switch them) or none (among the fields, the default). none keeps an explicit choice; inherit leaves it to the theme.",
  schema: {
    type: "object",
    required: ["page", "look"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      look: {
        enum: [...UX_CAPABILITIES.recordPictures.values, "inherit"],
        description: "aside, top, none, or inherit.",
      },
    },
  },
  positional: ["page", "look"],
  describe: ({ page, look }) =>
    look === "inherit"
      ? `Inherit the record picture presentation of ${page} from its theme`
      : look === "none"
        ? `Show the ${page} page's pictures among the fields`
        : `Show the ${page} page's pictures ${look === "aside" ? "beside the fields" : "across the top"}`,
  destructive: () => false,
  apply(editors, { page, look }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    editors.ux.put(["pages", page, "record", "pictures"], look === "inherit" ? undefined : look, {
      prune: 0,
    });
    return [];
  },
};

const setRecordSummary: Operation<{
  page: string;
  place: "header" | "aside";
  look: "summary" | "none" | "inherit";
}> = {
  name: "setRecordSummary",
  summary:
    "Show a record's summary (its status, its amount, its key dates) in the title row (header) or in a panel beside the form (aside); none takes it away as an explicit choice, inherit leaves it to the theme.",
  sets: ["smithable.ux.yml:pages.*.record.header", "smithable.ux.yml:pages.*.form.aside"],
  schema: {
    type: "object",
    required: ["page", "place", "look"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      place: { enum: ["header", "aside"], description: "header or aside." },
      look: {
        enum: [...UX_CAPABILITIES.recordHeader.values, "inherit"],
        description: "summary, none, or inherit.",
      },
    },
  },
  positional: ["page", "place", "look"],
  describe: ({ page, place, look }) =>
    look === "inherit"
      ? `Inherit the record summary of ${page} from its theme`
      : look === "none"
        ? `No summary ${place === "header" ? "in the title row" : "beside the form"} of the ${page} page's records`
        : `A summary ${place === "header" ? "in the title row" : "beside the form"} of the ${page} page's records`,
  destructive: () => false,
  apply(editors, { page, place, look }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    // Keep an explicit none distinct from inheriting a theme default.
    editors.ux.put(
      ["pages", page, place === "header" ? "record" : "form", place],
      look === "inherit" ? undefined : look,
      { prune: 0 },
    );
    return [];
  },
};

const setRecordEmphasis: Operation<{
  page: string;
  part: "status" | "amount" | "dates";
  fields?: string[];
}> = {
  name: "setRecordEmphasis",
  summary:
    "Select summary fields: one status or money amount, up to two dates; an empty list shows none, omitted fields restore automatic selection.",
  sets: [
    "smithable.ux.yml:pages.*.record.summary.status",
    "smithable.ux.yml:pages.*.record.summary.amount",
    "smithable.ux.yml:pages.*.record.summary.dates",
  ],
  schema: {
    type: "object",
    required: ["page", "part"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      part: { enum: SUMMARY_PARTS },
      fields: refTo({ ref: "field", page: "page", label: "Summary fields" }, { maxItems: 2 }, true),
    },
  },
  positional: ["page", "part", "...fields"],
  describe: ({ page, part, fields }) =>
    fields === undefined
      ? `Use automatic summary ${part} on ${page}`
      : fields.length
        ? `Summarize ${fields.join(", ")} as ${part} on ${page}`
        : `Show no summary ${part} on ${page}`,
  destructive: () => false,
  apply({ ux }, { page, part, fields }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    if (!found || !pageModel(found))
      throw new OperationError(`A summary needs a record page; ${page} has no model.`);
    const path = ["pages", page, "record", "summary", part];
    ux.put(path, fields, { prune: 0 });
    return [];
  },
};

const setRecordFirst: Operation<{ page: string; first: "form" | "thread" | "inherit" }> = {
  name: "setRecordFirst",
  sets: ["smithable.ux.yml:pages.*.record.first"],
  summary:
    "What a record page shows first: its form (the default), or its conversation (a list shown as a thread) before the form. form keeps an explicit choice; inherit leaves it to the theme.",
  schema: {
    type: "object",
    required: ["page", "first"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      first: {
        enum: [...UX_CAPABILITIES.recordFirst.values, "inherit"],
        description: "form, thread, or inherit.",
      },
    },
  },
  positional: ["page", "first"],
  describe: ({ page, first }) =>
    first === "inherit"
      ? `Inherit the record opening of ${page} from its theme`
      : first === "thread"
        ? `The ${page} page's records lead with their conversation`
        : `The ${page} page's records lead with their form`,
  destructive: () => false,
  apply(editors, { page, first }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    // Keep an explicit form opening distinct from inheritance.
    editors.ux.put(["pages", page, "record", "first"], first === "inherit" ? undefined : first, {
      prune: 0,
    });
    return [];
  },
};

const setFieldOrder: Operation<{ page: string; fields?: string[] }> = {
  name: "setFieldOrder",
  sets: ["smithable.ux.yml:pages.*.form.fieldOrder", "smithable.ux.yml:pages.*.form.fieldOrder.*"],
  summary: "Order the fields of a page's form; fields not listed follow (none: the spec's order).",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      fields: refTo({ ref: "field", page: "page", label: "Fields" }, {}, true),
    },
  },
  positional: ["page", "...fields"],
  describe: ({ page, fields }) =>
    fields?.length
      ? `Order the ${page} form: ${fields.join(", ")}`
      : `Use the spec's field order in the ${page} form`,
  destructive: () => false,
  apply(editors, { page, fields }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    editors.ux.put(["pages", page, "form", "fieldOrder"], fields?.length ? fields : undefined, {
      prune: 0,
    });
    return [];
  },
};

const setTone: Operation<{ model: string; field: string; value: string; tone: string }> = {
  name: "setTone",
  summary:
    "Give a choice value a color by meaning, e.g. paid: success, overdue: warning (neutral: the default).",
  sets: ["smithable.ux.yml:tones.*", "smithable.ux.yml:tones.*.*"],
  schema: {
    type: "object",
    required: ["model", "field", "value", "tone"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      field: refTo({ ref: "field", model: "model", label: "Field" }),
      value: refTo({ ref: "choiceValue", model: "model", field: "field", label: "Value" }),
      tone: { type: "string", enum: [...TONES] },
    },
  },
  positional: ["model", "field", "value", "tone"],
  describe: ({ model, field, value, tone }) => `Show ${model}.${field} ${value} as ${tone}`,
  destructive: () => false,
  apply(editors, { model, field, value, tone }, ir) {
    const type = ir.models
      .find((m) => m.name === model)
      ?.fields.find((f) => f.name === field)?.type;
    if (type?.kind !== "choice")
      throw new OperationError(`${model}.${field} is not a choice field.`);
    if (!type.values.includes(value))
      throw new OperationError(`${model}.${field} has no value "${value}".`);
    editors.ux.put(["tones", `${model}.${field}`, value], tone === "neutral" ? undefined : tone, {
      prune: 0,
    });
    return [];
  },
};

const setIcon: Operation<{ page: string; icon: string }> = {
  name: "setIcon",
  sets: ["smithable.ux.yml:pages.*.icon"],
  summary: 'Choose the icon a page has in navigation ("auto": chosen from its model\'s name).',
  schema: {
    type: "object",
    required: ["page", "icon"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      icon: { type: "string", enum: [...ICONS, "auto"] },
    },
  },
  positional: ["page", "icon"],
  describe: ({ page, icon }) => `Show the ${page} page with the ${icon} icon`,
  destructive: () => false,
  apply(editors, { page, icon }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    editors.ux.put(["pages", page, "icon"], icon === "auto" ? undefined : icon, { prune: 0 });
    return [];
  },
};

const setBelow: Operation<{ page: string; column: string; field: string }> = {
  name: "setBelow",
  summary:
    'Show a second field under a table column\'s value, e.g. phone under email ("none" removes it).',
  sets: ["smithable.ux.yml:pages.*.table.below", "smithable.ux.yml:pages.*.table.below.*"],
  schema: {
    type: "object",
    required: ["page", "column", "field"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      column: refTo({ ref: "field", page: "page", label: "Column" }),
      field: refTo({ ref: "field", page: "page", label: "Under it" }),
    },
  },
  positional: ["page", "column", "field"],
  describe: ({ page, column, field }) =>
    field === "none"
      ? `Show nothing under ${column} in the ${page} table`
      : `Show ${field} under ${column} in the ${page} table`,
  destructive: () => false,
  apply(editors, { page, column, field }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    editors.ux.put(
      ["pages", page, "table", "below", column],
      field === "none" ? undefined : field,
      { prune: 0 },
    );
    return [];
  },
};

/** A landing section's look (docs/design/look.md §1.4), e.g. a split hero or a carousel. */
const setSectionLook: Operation<{ page: string; section: string; key: string; value: string }> = {
  name: "setSectionLook",
  summary:
    'Choose how a landing section looks, e.g. hero layout split|centered|plain|cover|photo, records layout cards|list|grid, features/records/gallery columns 2-6, faq layout accordion|list and columns 1|2, any section but the hero and footer band none|muted|inverse|primary; and a landing page\'s header (section "header": the top bar with the app\'s name and menu) position sticky (the default: the menu sticks and stays at the top when the page scrolls) or scrolling, away with the page ("default" removes it).',
  sets: [
    "smithable.ux.yml:pages.*.sections.*.rhythm",
    "smithable.ux.yml:pages.*.sections.*.fit",
    "smithable.ux.yml:pages.*.sections.*.aspect",
    "smithable.ux.yml:pages.*.sections.*.focal",
    "smithable.ux.yml:pages.*.sections.*.measure",
    "smithable.ux.yml:pages.*.sections.*.layout",
    "smithable.ux.yml:pages.*.sections.*.image",
    "smithable.ux.yml:pages.*.sections.*.band",
    "smithable.ux.yml:pages.*.sections.*.overlay",
    "smithable.ux.yml:pages.*.sections.*.field",
    "smithable.ux.yml:pages.*.sections.*.mark",
    "smithable.ux.yml:pages.*.sections.*.eyebrow",
    "smithable.ux.yml:pages.*.sections.*.facts",
    "smithable.ux.yml:pages.*.sections.*.stage",
    "smithable.ux.yml:pages.*.sections.*.height",
    "smithable.ux.yml:pages.*.sections.*.columns",
    "smithable.ux.yml:pages.*.sections.*.by",
    "smithable.ux.yml:pages.*.sections.*.line",
    "smithable.ux.yml:pages.*.sections.*.highlight",
    "smithable.ux.yml:pages.*.header.position",
    "smithable.ux.yml:pages.*.header.over",
    "smithable.ux.yml:pages.*.header.compact",
  ],
  schema: {
    type: "object",
    required: ["page", "section", "key", "value"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: {
        type: "string",
        description: "The section's name, e.g. hero, or \"header\" for the page's header.",
      },
      key: {
        type: "string",
        description:
          "layout, image, columns, highlight or band, as the section takes (a hero also overlay, mark, eyebrow and facts; a hero, mediaText or callToAction field); position, over or compact for the header.",
      },
      value: {
        type: "string",
        description:
          'A value the key allows, models for a hero\'s facts ("Instructor ClassType"), or "default".',
      },
    },
  },
  positional: ["page", "section", "key", "value"],
  describe: ({ page, section, key, value }) =>
    section === "header"
      ? value === "default"
        ? `Show the header of ${page} with its own ${key}`
        : `Show the header of ${page} with ${key} ${value}`
      : value === "default"
        ? `Show the ${section} section of ${page} with its own ${key}`
        : `Show the ${section} section of ${page} with ${key} ${value}`,
  destructive: () => false,
  apply(editors, { page, section, key, value }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    if (!found) throw new OperationError(`There is no page named "${page}".`);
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
    const kind = found.sections.find((s) => s.name === section && !s.own)?.kind;
    if (!kind) throw new OperationError(`${page} has no section named "${section}".`);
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
    // A page by its name (a stage hero's list): the ux check says whether it is one.
    if (allowed === "page") {
      editors.ux.put(
        ["pages", page, "sections", section, key],
        value === "default" || value === "inherit" ? undefined : value,
        { prune: 0 },
      );
      return [];
    }
    const number = Number(value);
    const typed =
      allowed !== "text" && typeof allowed[0] === "number"
        ? number
        : allowed !== "text" && typeof allowed[0] === "boolean"
          ? value === "true" || (value === "false" ? false : value)
          : value;
    if (
      value !== "default" &&
      value !== "inherit" &&
      allowed !== "text" &&
      !allowed.includes(typed)
    )
      throw new OperationError(`"${key}" of a ${kind} section is one of ${allowed.join(", ")}.`);
    editors.ux.put(
      ["pages", page, "sections", section, key],
      value === "default" || value === "inherit" ? undefined : typed,
      { prune: 0 },
    );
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
    // A hero's field stands where the text is on the page's own surface: a plain hero. Any other
    // layout drops it, the default and the theme's included (neither is plain for sure).
    if (kind === "hero" && key === "layout" && value !== "plain")
      editors.ux.put(["pages", page, "sections", section, "field"], undefined, { prune: 0 });
    // The dark aurora is an inverse band's (a band left to the theme is not one for sure); a call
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

const setControl: Operation<{ page: string; field: string; control: string }> = {
  name: "setControl",
  summary:
    'How a field is entered on a page\'s form: slider, stepper, radio, select, combobox, textarea or switch ("input" is the default for its kind).',
  sets: ["smithable.ux.yml:pages.*.form.control", "smithable.ux.yml:pages.*.form.control.*"],
  schema: {
    type: "object",
    required: ["page", "field", "control"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      field: refTo({ ref: "field", page: "page", label: "Field" }),
      control: { type: "string", enum: [...CONTROLS], description: "The control." },
    },
  },
  positional: ["page", "field", "control"],
  describe: ({ page, field, control }) =>
    control === "input"
      ? `Enter ${field} the usual way on the ${page} form`
      : `Enter ${field} with a ${control} on the ${page} form`,
  destructive: () => false,
  apply(editors, { page, field, control }, ir) {
    pageNamed(ir, page);
    editors.ux.put(
      ["pages", page, "form", "control", field],
      control === "input" ? undefined : control,
      { prune: 0 },
    );
    return [];
  },
};

const setFormSections: Operation<{ page: string; sections?: string[] }> = {
  name: "setFormSections",
  summary:
    'Group a page\'s form into sections with headings, each "name:field,field"; fields in none follow at the end (none: one form).',
  sets: [
    "smithable.ux.yml:pages.*.form.sections",
    "smithable.ux.yml:pages.*.form.sections.*",
    "smithable.ux.yml:pages.*.form.sections.*.name",
    "smithable.ux.yml:pages.*.form.sections.*.fields",
    "smithable.ux.yml:pages.*.form.sections.*.fields.*",
  ],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      sections: {
        type: "array",
        items: { type: "string" },
        description: 'Each "name:field,field", e.g. "contact:name,email,phone".',
      },
    },
  },
  positional: ["page", "...sections"],
  describe: ({ page, sections }) =>
    sections?.length
      ? `Group the ${page} form into ${sections.map((s) => s.split(":")[0]).join(", ")}`
      : `Show the ${page} form as one`,
  destructive: () => false,
  apply(editors, { page, sections }, ir) {
    pageNamed(ir, page);
    const groups = (sections ?? []).map((text) => {
      const [name, fields] = text.split(":");
      if (!name || !fields)
        throw new OperationError(`A section is written "name:field,field", not "${text}".`);
      return { name, fields: fields.split(",").map((f) => f.trim()) };
    });
    if (groups.length && editors.ux.has(["pages", page, "form", "fieldOrder"]))
      editors.ux.removeAndPrune(["pages", page, "form", "fieldOrder"], 0);
    editors.ux.put(
      ["pages", page, "form", "sections"],
      groups.length ? (groups as never) : undefined,
      { prune: 0 },
    );
    return [];
  },
};

const setFormColumns: Operation<{ page: string; columns: number }> = {
  name: "setFormColumns",
  sets: ["smithable.ux.yml:pages.*.form.columns"],
  summary:
    "Short fields of a page's form one under the other (1) or two abreast on wide screens (2).",
  schema: {
    type: "object",
    required: ["page", "columns"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      columns: { type: "integer", enum: [1, 2] },
    },
  },
  positional: ["page", "columns"],
  describe: ({ page, columns }) =>
    `${columns === 2 ? "Two columns" : "One column"} on the ${page} form`,
  destructive: () => false,
  apply(editors, { page, columns }, ir) {
    pageNamed(ir, page);
    editors.ux.put(["pages", page, "form", "columns"], columns === 2 ? 2 : undefined, { prune: 0 });
    return [];
  },
};

const setResults: Operation<{ page: string; results: "beside" | "below" }> = {
  name: "setResults",
  sets: [
    "smithable.ux.yml:pages",
    "smithable.ux.yml:pages.*",
    "smithable.ux.yml:pages.*.form",
    "smithable.ux.yml:pages.*.form.results",
  ],
  summary:
    "Show a calculator page's results beside its inputs on wide screens (the default) or below them; a phone shows them below.",
  schema: {
    type: "object",
    required: ["page", "results"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Calculator page" }),
      results: { type: "string", enum: ["beside", "below"] },
    },
  },
  positional: ["page", "results"],
  describe: ({ page, results }) =>
    `The ${page} calculator's results ${results === "below" ? "below" : "beside"} its inputs`,
  destructive: () => false,
  apply(editors, { page, results }, ir) {
    pageNamed(ir, page);
    if (ir.pages.find((p) => p.id === page)?.pattern.kind !== "calculator")
      throw new OperationError(`${page} is not a calculator page.`);
    editors.ux.put(["pages", page, "form", "results"], results === "below" ? "below" : undefined, {
      prune: 0,
    });
    return [];
  },
};

const setView: Operation<{
  page: string;
  view: "table" | "cards";
  cover?: string;
  open?: "picture";
}> = {
  name: "setView",
  sets: [
    "smithable.ux.yml:pages.*.table.view",
    "smithable.ux.yml:pages.*.table.cover",
    "smithable.ux.yml:pages.*.table.open",
  ],
  summary:
    "Show a page's list as a table or as cards on wide screens (a phone shows cards anyway). Cards show the model's first picture field on top unless a cover is named; open: picture opens a card's picture whole, two cards across. It writes the whole choice: a cover or open left out is taken away.",
  schema: {
    type: "object",
    required: ["page", "view"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      view: { type: "string", enum: ["table", "cards"] },
      cover: refTo({ ref: "field", page: "page", label: "Cover" }),
      open: { type: "string", enum: ["picture"] },
    },
  },
  positional: ["page", "view", "cover"],
  describe: ({ page, view, cover, open }) =>
    view === "cards"
      ? `Show the ${page} list as cards${cover ? ` with ${cover} on top` : ""}${open ? ", their pictures opening whole" : ""}`
      : `Show the ${page} list as a table`,
  destructive: () => false,
  apply(editors, { page, view, cover, open }, ir) {
    pageNamed(ir, page);
    if ((cover || open) && view !== "cards")
      throw new OperationError("A cover and open: picture are for cards: use the view cards.");
    editors.ux.put(["pages", page, "table", "view"], view === "cards" ? "cards" : undefined, {
      prune: 0,
    });
    editors.ux.put(["pages", page, "table", "cover"], view === "cards" ? cover : undefined, {
      prune: 0,
    });
    editors.ux.put(["pages", page, "table", "open"], view === "cards" ? open : undefined, {
      prune: 0,
    });
    return [];
  },
};

/**
 * Whether the app marks the pictures an AI made (docs/design/picture-kinds.md §3): on for every
 * one, off for none, or default (the key removed: each by its kind, on where it looks real).
 * Switching it off while a realistic one is placed needs the owner's acknowledgement; core checks
 * the content file's pictures and the host the placed ones (the ai-badge-off effect).
 */
const setAiBadge: Operation<{ value?: "on" | "off" | "default"; acknowledged?: boolean }> = {
  name: "setAiBadge",
  sets: ["smithable.ux.yml:aiBadge"],
  summary:
    "Mark pictures an AI made with the EU’s common icon for AI-generated content: on for every one, off for none, or default (on for pictures that look real, off for drawn ones). Off with realistic AI pictures needs acknowledged: whether your audience must be told is your responsibility.",
  schema: {
    type: "object",
    required: ["value"],
    additionalProperties: false,
    properties: {
      value: {
        type: "string",
        enum: ["on", "off", "default"],
        description: "on, off, or default (each picture by its kind).",
      },
      acknowledged: {
        type: "boolean",
        description:
          "Needed to switch it off while a realistic AI picture is placed: you answer for whether your audience must be told.",
      },
    },
  },
  positional: ["value"],
  describe: ({ value }) =>
    value === "off"
      ? "Show no badge on pictures an AI made"
      : value === "on"
        ? "Mark every picture an AI made with a badge"
        : "Mark pictures an AI made by their kind",
  destructive: () => false,
  apply(editors, { value, acknowledged }) {
    if (value !== "on" && value !== "off" && value !== "default")
      throw new OperationError(`"${String(value)}" is not on, off or default.`);
    if (value === "off" && acknowledged !== true && realisticIn(editors.content.get(["pages"])))
      throw new OperationError(AI_BADGE_OFF_REFUSAL);
    editors.ux.put(["aiBadge"], value === "default" ? undefined : value === "on", { prune: 0 });
    return value === "off" && acknowledged !== true ? [{ kind: "ai-badge-off" }] : [];
  },
};

/** Whether a content file's pages hold a picture an AI made that looks real (a mark is never one). */
function realisticIn(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(realisticIn);
  if (!node || typeof node !== "object") return false;
  const o = node as Record<string, unknown>;
  if (typeof o.src === "string" && o.generated === true)
    return badgedByDefault(o.kind as PictureKind | undefined);
  return Object.values(o).some(realisticIn);
}

/**
 * The image style of the app's library pictures (first-look.md §4.3). Core writes the key and
 * reports the pictures to place; the host fetches, checks and writes them before the one commit,
 * or refuses, so the key never names a style whose pictures are not there.
 */
const setPictureStyle: Operation<{ style: string; recolour?: boolean }> = {
  name: "setPictureStyle",
  sets: ["smithable.ux.yml:pictures.style"],
  summary:
    "Put the app's library pictures (the hero and the sample pictures) in an image style of the image library, e.g. pastel; pictures you changed or added yourself stay. Needs the network.",
  schema: {
    type: "object",
    required: ["style"],
    additionalProperties: false,
    properties: {
      style: {
        type: "string",
        pattern: PICTURE_STYLE.source,
        description: "A style of the image library, e.g. lifelike, pastel or ink-wash.",
      },
      recolour: {
        type: "boolean",
        description: "Tint the Ink wash drawings with the app's current theme colours.",
      },
    },
  },
  positional: ["style"],
  describe: ({ style }) => `Put the app's pictures in the ${style} style`,
  destructive: () => false,
  apply(editors, { style, recolour }) {
    if (!PICTURE_STYLE.test(style))
      throw new OperationError(
        `"${style}" is not a style id: lowercase words joined by "-", e.g. pastel or ink-wash.`,
      );
    editors.ux.put(["pictures", "style"], style, { prune: 0 });
    return [{ kind: "place-pictures", style, ...(recolour ? { recolour: true } : {}) }];
  },
};

/** Where the app's menu sits (look-gap.md §4); default removes the key, back to the sidebar. */
const setMenuLayout: Operation<{ navigation: string }> = {
  name: "setMenuLayout",
  sets: ["smithable.ux.yml:navigation"],
  summary:
    "Put the app's menu in a sidebar (the default), a bar across the top (topbar) or a bar with the name centred between the links (topbar-centered).",
  schema: {
    type: "object",
    required: ["navigation"],
    additionalProperties: false,
    properties: {
      navigation: {
        type: "string",
        enum: [...NAVIGATIONS, "default", "inherit"],
        description: "sidebar, topbar, topbar-centered, inherit, or the legacy default reset.",
      },
    },
  },
  positional: ["navigation"],
  describe: ({ navigation }) =>
    navigation === "inherit" || navigation === "default"
      ? "Inherit the menu layout from the theme"
      : navigation === "sidebar"
        ? "Put the menu in a sidebar"
        : navigation === "topbar"
          ? "Put the menu in a bar across the top"
          : "Put the menu in a bar across the top, the name centred",
  destructive: () => false,
  apply(editors, { navigation }) {
    // Literal platform choices remain authored; only inheritance removes the key.
    editors.ux.put(
      ["navigation"],
      navigation === "default" || navigation === "inherit" ? undefined : navigation,
      { prune: 0 },
    );
    return [];
  },
};

/** How the menu marks the open page (A 215); default removes the key, back to the menu's own. */
const setMenuActive: Operation<{ active: string }> = {
  name: "setMenuActive",
  sets: ["smithable.ux.yml:menuActive"],
  summary:
    "Mark the menu's open page filled (the primary behind it), subtle (a tint behind it) or underline; default returns to the menu's own (filled in the sidebar, underlined in a bar).",
  schema: {
    type: "object",
    required: ["active"],
    additionalProperties: false,
    properties: {
      active: {
        type: "string",
        enum: [...ACTIVES, "default", "inherit"],
        description: "filled, subtle, underline, inherit, or the legacy default reset.",
      },
    },
  },
  positional: ["active"],
  describe: ({ active }) =>
    active === "default" || active === "inherit"
      ? "Mark the menu's open page as the menu does"
      : `Mark the menu's open page ${active}`,
  destructive: () => false,
  apply(editors, { active }) {
    editors.ux.put(
      ["menuActive"],
      active === "default" || active === "inherit" ? undefined : active,
      { prune: 0 },
    );
    return [];
  },
};

/** The menu's surface (look-gap.md §4); default removes the key, back to the theme's colours. */
const setChrome: Operation<{ chrome: string }> = {
  name: "setChrome",
  sets: ["smithable.ux.yml:chrome"],
  summary:
    "Give the menu a light surface (the page's colours) or a dark one (the text colour as its surface); default returns to the theme's own menu colours.",
  schema: {
    type: "object",
    required: ["chrome"],
    additionalProperties: false,
    properties: {
      chrome: {
        type: "string",
        enum: [...CHROMES, "default", "inherit"],
        description: "light, dark, inherit, or the legacy default reset.",
      },
    },
  },
  positional: ["chrome"],
  describe: ({ chrome }) =>
    chrome === "default" || chrome === "inherit"
      ? "Give the menu the theme's own colours"
      : `Give the menu a ${chrome} surface`,
  destructive: () => false,
  apply(editors, { chrome }) {
    editors.ux.put(["chrome"], chrome === "default" || chrome === "inherit" ? undefined : chrome, {
      prune: 0,
    });
    return [];
  },
};

/** Ask's manner (docs/design/ask-defaults.md §2): plain, the default, is written as nothing. */
const setAssistantVoice: Operation<{ voice: Voice }> = {
  name: "setAssistantVoice",
  sets: ["smithable.ux.yml:assistant.voice"],
  summary:
    "Set the manner of Ask, the assistant in the app: plain (the default: short, no pleasantries), friendly or formal.",
  schema: {
    type: "object",
    required: ["voice"],
    additionalProperties: false,
    properties: {
      voice: { type: "string", enum: [...VOICES], description: "plain, friendly or formal." },
    },
  },
  positional: ["voice"],
  describe: ({ voice }) => `Ask answers ${voice === "plain" ? "plainly" : `in a ${voice} voice`}`,
  destructive: () => false,
  apply(editors, { voice }) {
    editors.ux.put(["assistant", "voice"], voice === "plain" ? undefined : voice, { prune: 0 });
    return [];
  },
};

const setSort: Operation<{ page: string; field: string }> = {
  name: "setSort",
  sets: ["smithable.ux.yml:pages.*.table.sort"],
  summary:
    'The order of a page\'s list until someone sorts it: a field, or "-field" for the largest or latest first ("none": newest first).',
  schema: {
    type: "object",
    required: ["page", "field"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      field: {
        type: "string",
        description: 'A field, or "-field" descending; "none" for the default.',
      },
    },
  },
  positional: ["page", "field"],
  describe: ({ page, field }) =>
    field === "none"
      ? `Show the newest ${page} first`
      : `Sort the ${page} list by ${field.replace(/^-/, "")}${field.startsWith("-") ? ", largest or latest first" : ""}`,
  destructive: () => false,
  apply(editors, { page, field }, ir) {
    pageNamed(ir, page);
    editors.ux.put(["pages", page, "table", "sort"], field === "none" ? undefined : field, {
      prune: 0,
    });
    return [];
  },
};

const setFiltersShown: Operation<{ page: string; fields?: string[] }> = {
  name: "setFiltersShown",
  sets: ["smithable.ux.yml:pages.*.filters.shown", "smithable.ux.yml:pages.*.filters.shown.*"],
  summary:
    'Which of a page\'s filters show when the list is first reached; the rest fold behind "More filters" (no fields: every filter shows).',
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      fields: {
        type: "array",
        items: { type: "string" },
        description: "Filters of the page (smithable.yml's filters), in the order shown.",
      },
    },
  },
  positional: ["page", "...fields"],
  describe: ({ page, fields }) =>
    fields?.length
      ? `Show the ${fields.join(", ")} ${fields.length > 1 ? "filters" : "filter"} of ${page} first`
      : `Show every filter of ${page}`,
  destructive: () => false,
  apply(editors, { page, fields = [] }, ir) {
    pageNamed(ir, page);
    const offered = ir.pages.find((p) => p.id === page)?.filters ?? [];
    const wrong = fields.find((f) => !offered.includes(f));
    if (wrong !== undefined)
      throw new OperationError(
        `${page} has no filter named "${wrong}"; its filters are ${offered.length ? offered.join(", ") : "none"}.`,
      );
    editors.ux.put(
      ["pages", page, "filters", "shown"],
      fields.length ? [...new Set(fields)] : undefined,
      { prune: 0 },
    );
    return [];
  },
};

/** How a page's filters show (look-gap §4): today's controls (default) or a row of chips. */
const setFiltersLook: Operation<{ page: string; look: "default" | "chips" | "inherit" }> = {
  name: "setFiltersLook",
  sets: ["smithable.ux.yml:pages.*.filters.look"],
  summary:
    "Show a page's filters as today's controls (default: chips up to eight values, a list to pick from above) or every choice and reference as a row of chips (chips).",
  schema: {
    type: "object",
    required: ["page", "look"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      look: {
        type: "string",
        enum: [...UX_CAPABILITIES.filtersLook.values, "inherit"],
        description: "default, chips, or inherit.",
      },
    },
  },
  positional: ["page", "look"],
  describe: ({ page, look }) =>
    look === "inherit"
      ? `Inherit the filter presentation of ${page} from its theme`
      : look === "chips"
        ? `Show the filters of ${page} as chips`
        : `Show the filters of ${page} as they are by default`,
  destructive: () => false,
  apply(editors, { page, look }, ir) {
    pageNamed(ir, page);
    if (look === "chips" && !ir.pages.find((p) => p.id === page)?.filters?.length)
      throw new OperationError(
        `${page} has no filters (smithable.yml's filters) to show as chips.`,
      );
    editors.ux.put(["pages", page, "filters", "look"], look === "inherit" ? undefined : look, {
      prune: 0,
    });
    return [];
  },
};

/** How a filter on a reference is picked (backlog A 208): list, search, or by the count (auto). */
const setFilterPick: Operation<{ page: string; filter: string; pick: "list" | "search" | "auto" }> =
  {
    name: "setFilterPick",
    summary:
      "How a list page's filter on a reference is picked: list (every related record as a choice), search (found as you type), or auto (by the count: a search from 200 records).",
    sets: ["smithable.ux.yml:pages.*.filters.pick", "smithable.ux.yml:pages.*.filters.pick.*"],
    schema: {
      type: "object",
      required: ["page", "filter", "pick"],
      additionalProperties: false,
      properties: {
        page: refTo({ ref: "page", label: "Page" }),
        filter: { type: "string", description: "A filter of the page on a reference field." },
        pick: { enum: ["list", "search", "auto"], description: "auto leaves it to the count." },
      },
    },
    positional: ["page", "filter", "pick"],
    describe: ({ page, filter, pick }) =>
      pick === "auto"
        ? `Pick the ${filter} filter of ${page} by the count`
        : `Pick the ${filter} filter of ${page} ${pick === "search" ? "by searching" : "from a list"}`,
    destructive: () => false,
    apply(editors, { page, filter, pick }, ir) {
      pageNamed(ir, page);
      const found = ir.pages.find((p) => p.id === page) as SpecIR["pages"][number];
      const offered = found.filters ?? [];
      if (!offered.includes(filter))
        throw new OperationError(
          `${page} has no filter named "${filter}"; its filters are ${offered.length ? offered.join(", ") : "none"}.`,
        );
      const model = ir.models.find((m) => m.name === pageModel(found));
      const field = model?.fields.find((x) => x.name === filter);
      const refused = notPickable(filter, field);
      if (refused) throw new OperationError(refused);
      editors.ux.put(
        ["pages", page, "filters", "pick", filter],
        pick === "auto" ? undefined : pick,
        { prune: 0 },
      );
      return [];
    },
  };

/** Explicit reset, including density/motion where "none" already has another meaning. */
const resetThemeOverride: Operation<{ key: LookKey; page?: string }> = {
  name: "resetThemeOverride",
  summary: "Remove one authored theme override so it inherits again.",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["key"],
    properties: {
      key: { type: "string", enum: LOOK_KEYS },
      page: refTo({ ref: "page", label: "Landing page" }),
    },
  },
  positional: ["key"],
  describe: ({ key, page }) => `Reset ${key} to inherited${page ? ` on ${page}` : ""}`,
  destructive: () => false,
  apply({ ux }, args, ir) {
    resetThemeSetting(ux, args, ir);
    return [];
  },
};

export type ApplyThemeArgs = {
  name: string;
  text: string;
  mode: "create" | "update" | "select";
  page?: string;
  resets?: LookReset[];
};

// The host's precondition (the source revision the draft was opened on) and its request id are
// not arguments of the operation: the host passes them beside it (the CLI's OpFlags), so they
// stay out of the operation log, the Smithable-Op trailer and a redo's record.
const applyTheme: Operation<ApplyThemeArgs> = {
  name: "applyTheme",
  summary:
    "Create or update a project theme and select it, with requested override resets, as one change. Built-ins must be forked under a new name.",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["name", "text", "mode"],
    properties: {
      name: { type: "string", pattern: "^[a-z][a-z0-9-]{0,63}$" },
      text: { type: "string" },
      mode: { type: "string", enum: ["create", "update", "select"] },
      page: refTo({ ref: "page", label: "Landing page" }),
      resets: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["key"],
          properties: {
            key: { type: "string", enum: LOOK_KEYS.filter((key) => key !== "preset") },
            page: { type: "string" },
          },
        },
      },
    },
  },
  positional: ["name"],
  describe: ({ name, mode, page }) =>
    `${mode === "update" ? "Update" : mode === "select" ? "Select" : "Create"} theme ${name} and use it${page ? ` on ${page}` : ""}`,
  destructive: () => false,
  apply(editors, args, ir) {
    const { name, text, mode, page, resets = [] } = args;
    if (text.length > 262144 || resets.length > 16)
      throw new OperationError(
        "A theme apply accepts at most 256 KiB of text and 16 override resets.",
      );
    if (mode !== "select" && THEME_PRESETS.includes(name as never))
      throw new OperationError(
        `The built-in theme "${name}" is immutable. Fork it under a new name.`,
      );
    const parsed = parseTheme({ path: `themes/${name}.yml`, text });
    if (!parsed.theme)
      throw new OperationError(
        `The theme is refused:\n${parsed.diagnostics.map(formatDiagnostic).join("\n")}`,
      );
    if (parsed.theme.name !== name)
      throw new OperationError(
        `The file says "name: ${parsed.theme.name}"; use that name or rename the draft.`,
      );
    if (mode === "select") {
      const saved = editors.themes.get?.(name);
      if (!saved || !sameLookTheme(saved, parsed.theme))
        throw new OperationError(
          "This draft differs from the saved theme; update a project theme or create a copy.",
        );
    }
    if (mode === "create" && editors.themes.names.includes(name))
      throw new OperationError(
        `There is already a theme "${name}"; update it or choose a new name.`,
      );
    if (
      mode === "update" &&
      (!editors.themes.projectNames?.includes(name) || !editors.themes.update)
    )
      throw new OperationError(`There is no project theme "${name}" to update.`);
    // Validate every scope before any host file is changed. Only explicitly requested resets go.
    for (const reset of resets) resetThemeOverride.apply(editors, reset, ir);
    setTheme.apply(editors, { preset: name, ...(page ? { page } : {}) }, ir);
    const source = text.endsWith("\n") ? text : `${text}\n`;
    if (mode === "create") editors.themes.add(parsed.theme, source);
    else if (mode === "update") editors.themes.update?.(parsed.theme, source);
    return [];
  },
};

const addTheme: Operation<{ name: string; text: string; use?: boolean }> = {
  name: "addTheme",
  summary: "Add a theme of the project's own (themes/<name>.yml), and use it with --use.",
  schema: {
    type: "object",
    required: ["name", "text"],
    additionalProperties: false,
    properties: {
      name: { type: "string", description: 'The theme\'s name, kebab-case, like "forest".' },
      text: {
        type: "string",
        description:
          "The theme file's text: smithableTheme: 0.1, a font, at least three colors per mode (see the spec, Themes). On the command line, --text @path reads a file.",
      },
      use: { type: "boolean", description: "Also make it the app's theme." },
    },
  },
  positional: ["name"],
  describe: ({ name, use }) => `Add theme ${name}${use ? " and use it" : ""}`,
  destructive: () => false,
  apply(editors, { name, text, use }) {
    const path = `themes/${name}.yml`;
    const parsed = parseTheme({ path, text });
    if (!parsed.theme)
      throw new OperationError(
        `The theme is refused:\n${parsed.diagnostics.map((d) => `  ${formatDiagnostic(d)}`).join("\n")}`,
      );
    if (parsed.theme.name !== name)
      throw new OperationError(
        `The file says "name: ${parsed.theme.name}": add it as that, or change the name in the file.`,
      );
    if (editors.themes.names.includes(name))
      throw new OperationError(
        `There is already a theme "${name}"${THEME_PRESETS.includes(name as never) ? ", built in" : ` (${path})`}: choose another name.`,
      );
    editors.themes.add(parsed.theme, text.endsWith("\n") ? text : `${text}\n`);
    if (use) editors.ux.put(["theme", "preset"], name, { prune: 0 });
    return [];
  },
};

export const uxOperations: AnyOperation[] = [
  addTheme,
  applyTheme,
  setTheme,
  resetThemeOverride,
  setSectionLook,
  setFrame,
  setColumns,
  setTotals,
  setRecordList,
  setLandingWidth,
  setRecordSummary,
  setRecordEmphasis,
  setRecordFirst,
  setRecordPictures,
  setRecordLines,
  setFieldOrder,
  setTone,
  setIcon,
  setBelow,
  setControl,
  setFormSections,
  setFormColumns,
  setResults,
  setView,
  setAiBadge,
  setPictureStyle,
  setAssistantVoice,
  setSort,
  setFiltersShown,
  setFilterPick,
  setFiltersLook,
  setMenuLayout,
  setChrome,
  setMenuActive,
  setCalendarColor,
  setCalendarCapacity,
  setCalendarView,
  setCalendarFilters,
  setTableMark,
  setRowActions,
];
