// The page keys of the ux file (../ux.ts): one reader per key in a table, then a page's checks
// across its keys.

import { type Document, isScalar, type ParsedNode } from "yaml";
import type { AuthIR } from "../auth.js";
import {
  checkKeys,
  type Entry,
  mapEntries,
  type ParseContext,
  readNameList,
  readString,
} from "../context.js";
import {
  type FieldIR,
  isLongText,
  type ModelIR,
  type PageIR,
  type PatternOf,
  type SpecIR,
  storesPictures,
} from "../ir.js";
import { CARDS_LOOKS } from "../look-plugins.js";
import { capitalize } from "../naming.js";
import { orderOf } from "../order-lines.js";
import { pageModel } from "../patterns.js";
import { missingIn, missingName } from "../plain.js";
import { didYouMean } from "../suggest.js";
import type { ThemeIR } from "../theme.js";
import type { MenuUx, PageUx, UxIR } from "../ux.js";
import { MENU_PLACEMENTS, MENU_TONES } from "../ux-capabilities.js";
import type { BandAt, FieldAt } from "./contrast.js";
import { readFieldLook } from "./field-look.js";
import { CONTROLS, type Control, controlUnfit, notPickable } from "./fields.js";
import { ICONS, type Icon } from "./icons.js";
import { readListReading } from "./read.js";
import { readRecord, readSections } from "./record.js";
import { dropUndrawnCards, readHeaderLook, readSectionLooks } from "./sections.js";
import { readTheme } from "./theme.js";

/** The field types a table's totals row adds up. */
const NUMBERS = ["int", "decimal", "money"];

/** What reading any page needs of the whole file. */
export interface PagesContext {
  ctx: ParseContext;
  doc: Document.Parsed;
  ux: UxIR;
  ir: SpecIR;
  themes: readonly ThemeIR[];
  auth: AuthIR | undefined;
  /** The bands and fields given, for their contrast once every page is read. */
  bands: BandAt[];
  fieldLooks: FieldAt[];
  /** Gives a landing page's sections the app's looks where the page says none of its own. */
  inheritLooks: (
    id: string,
    spec: PageIR,
    result: PageUx,
    pageField: ParsedNode | null,
    headerNode: ParsedNode | null,
  ) => void;
}

/** One page while its keys are read: what its readers share, and what they leave for the checks. */
interface PageRead extends PagesContext {
  page: Entry;
  spec: PageIR;
  model: ModelIR | undefined;
  calculator: PatternOf<"calculator">["calculator"] | undefined;
  /** What the page's fields belong to, as messages name it. */
  owner: string;
  fields: FieldIR[];
  where: string;
  result: PageUx;
  names: (
    node: ParsedNode | null,
    what: string,
    allowComputed: boolean,
    also?: FieldIR,
  ) => string[];
  /** The list of an order's lines, which its list page may have as a column. */
  lines: FieldIR | undefined;
  pageField: ParsedNode | null;
  /** Where `cover` and `open` were said: both are for cards, checked once the view is read. */
  cardOnly: { key: "cover" | "open"; node: ParsedNode }[];
  /** Where the header's look is written, for a check once the sections are read too. */
  headerNode: ParsedNode | null;
}

/** A `menu` mapping: its placement and tone, each one of the closed words. */
export function readMenu(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
): MenuUx | undefined {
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

function readField(read: PageRead, part: Entry): void {
  const { ctx, page, spec, where, result } = read;
  if (spec.pattern.kind !== "landing") {
    ctx.error(
      part.keyNode,
      "invalid-key",
      `A field is for a landing page's sections; ${page.key} is not one.`,
    );
    return;
  }
  const field = readFieldLook(ctx, part.value, `"field" of ${where}`);
  if (field !== undefined) {
    result.field = field;
    read.pageField = part.value;
  }
}

function readCards(read: PageRead, part: Entry): void {
  const { ctx, page, spec, where, result } = read;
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
}

function readWidth(read: PageRead, part: Entry): void {
  const { ctx, page, spec, where, result } = read;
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
}

function readCalendar(read: PageRead, part: Entry): void {
  const { ctx, ir, page, spec, where, result } = read;
  if (spec.pattern.kind !== "calendar") {
    ctx.error(
      part.keyNode,
      "invalid-key",
      `"calendar" belongs to a calendar page; ${page.key} is not one.`,
    );
    return;
  }
  const calendar: NonNullable<PageUx["calendar"]> = {};
  // The calendar's own model (its pattern names it).
  const model = ir.models.find((m) => m.name === (spec.pattern as { model?: string }).model);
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
        ctx.error(option.value, "invalid-value", `"view" of a calendar is week, agenda or days.`);
      continue;
    }
    if (option.key === "filters") {
      const names = readNameList(ctx, option.value, `"filters" of the calendar of ${where}`);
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
      else if (names.some((n) => n.name === "timeOfDay")) calendar.filters = ["timeOfDay"];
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
      const choice = second === undefined ? field : through?.fields.find((f) => f.name === second);
      if (!field)
        ctx.error(
          option.value,
          "unknown-field",
          `${model?.name} has no field named "${first}".`,
          ...missingIn(
            model?.name ?? page.key,
            "field",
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
          ...missingIn(
            through?.name ?? page.key,
            "field",
            second ?? "",
            through?.fields.map((f) => f.name) ?? [],
          ),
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
            ...missingIn(
              model?.name ?? page.key,
              "field",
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
}

function readPageMenu(read: PageRead, part: Entry): void {
  const { ctx, page, spec, where, result } = read;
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
}

function readFrame(read: PageRead, part: Entry): void {
  const { ctx, where, result } = read;
  const frame = readString(ctx, part.value, `"frame" of ${where}`);
  if (frame === "site" || frame === "app" || frame === "none") result.frame = frame;
  else if (frame !== undefined)
    ctx.error(part.value, "invalid-value", `"frame" of ${where} is site, app or none.`);
}

function readFilters(read: PageRead, part: Entry): void {
  const { ctx, ir, page, spec, where, result } = read;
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
      for (const entry of mapEntries(ctx, option.value, `"pick" of the filters of ${where}`) ??
        []) {
        const name = entry.key;
        const field = model?.fields.find((x) => x.name === name);
        if (!offered.includes(name)) {
          ctx.error(
            entry.keyNode,
            "unknown-filter",
            `${page.key} has no filter named "${name}" to pick; its filters are ${offered.length ? offered.join(", ") : "none"} (smithable.yml).`,
            ...missingIn(page.key, "filter", name, offered),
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
          ...missingIn(page.key, "filter", name, offered),
        );
      else if (!shown.includes(name)) shown.push(name);
    }
    // An empty list is no choice: every filter shows.
    if (shown.length) result.filtersShown = shown;
  }
}

function readLooks(read: PageRead, part: Entry): void {
  const { ctx, ir, auth, bands, fieldLooks, spec, where, result } = read;
  result.looks = readSectionLooks(ctx, part.value, spec, where, bands, fieldLooks, ir, auth);
}

function readHeader(read: PageRead, part: Entry): void {
  const { ctx, page, spec, where, result } = read;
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
    read.headerNode = part.value;
  }
}

function readPageTheme(read: PageRead, part: Entry): void {
  const { ctx, themes, page, spec, where, result } = read;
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
}

function readPageRecord(read: PageRead, part: Entry): void {
  const { ctx, ir, model, where, result, auth } = read;
  const record = readRecord(ctx, part.value, ir, model, where, auth);
  if (Object.keys(record.lists).length) result.lists = record.lists;
  if (record.summaryFields) result.summaryFields = record.summaryFields;
  if (record.subtitle) result.subtitle = record.subtitle;
  if (record.detail?.length) result.detail = record.detail;
  if (record.header) result.recordHeader = record.header;
  if (record.first) result.recordFirst = record.first;
  if (record.pictures) result.recordPictures = record.pictures;
  if (record.read) result.recordRead = record.read;
}

function readIcon(read: PageRead, part: Entry): void {
  const { ctx, result } = read;
  const icon = readString(ctx, part.value, `"icon"`);
  if (icon !== undefined && !(ICONS as readonly string[]).includes(icon))
    ctx.error(
      part.value,
      "unknown-icon",
      `There is no icon "${icon}".`,
      didYouMean(icon, ICONS) ?? `Available: ${ICONS.join(", ")}.`,
    );
  else if (icon !== undefined) result.icon = icon as Icon;
}

function readTableMark(read: PageRead, node: ParsedNode | null, where: string) {
  const { ctx, fields, owner } = read;
  const mark = readString(ctx, node, `"mark" of ${where}`);
  if (mark === "initials" || mark === "none") return mark;
  if (mark === "picture") {
    const picture = fields.some((f) => !f.formula && storesPictures(f));
    if (picture) return mark;
    ctx.error(
      node,
      "invalid-value",
      `${owner} has no picture field to show; "initials" works for any model.`,
    );
  } else if (mark !== undefined) {
    ctx.error(node, "invalid-value", `"mark" of ${where} is initials, picture or none.`);
  }
  return undefined;
}

function readPhoneCards(read: PageRead, option: Entry): void {
  const { ctx, names, spec, where, result } = read;
  if (spec.pattern.kind !== "crud") {
    ctx.error(
      option.keyNode,
      "invalid-key",
      `A phone card override needs a list page; ${where} is not one.`,
    );
    return;
  }
  const at = `the phone cards of ${where}`;
  const phone: NonNullable<PageUx["phone"]> = {};
  for (const setting of checkKeys(ctx, mapEntries(ctx, option.value, at) ?? [], at, {
    allowed: ["fields", "mark"],
  })) {
    if (setting.key === "fields")
      phone.fields = [...new Set(names(setting.value, `the fields of ${at}`, true))];
    if (setting.key === "mark") phone.mark = readTableMark(read, setting.value, at);
  }
  if (phone.fields || phone.mark) result.phone = phone;
}

function readTable(read: PageRead, part: Entry): void {
  const { ctx, spec, model, owner, fields, where, result, cardOnly, names } = read;
  const partWhere = `the table of ${where}`;
  let totalsAt: ParsedNode | null = null;
  for (const option of checkKeys(ctx, mapEntries(ctx, part.value, partWhere) ?? [], partWhere, {
    allowed: [
      "columns",
      "below",
      "sort",
      "view",
      "text",
      "cover",
      "open",
      "totals",
      "mark",
      "phone",
      "actions",
      "read",
    ],
    later: ["pageSize"],
  })) {
    if (option.key === "sort") {
      const sort = readString(ctx, option.value, `"sort" of ${where}`);
      if (sort === undefined) continue;
      const name = sort.replace(/^-/, "");
      const order = spec.pattern.kind === "order" ? spec.pattern : undefined;
      if (fields.some((f) => f.name === name)) result.sort = sort;
      else if (order)
        ctx.error(
          option.value,
          "invalid-key",
          `An order page has no order of its own: ${where} shows ${order.from} as its list page does.`,
          `Sort the list page of ${order.from} instead.`,
        );
      else
        ctx.error(
          option.value,
          "unknown-field",
          `${owner} has no field named "${name}" to sort by.`,
          ...missingIn(
            owner,
            "field",
            name,
            fields.map((f) => f.name),
          ),
        );
    } else if (option.key === "view") {
      const view = readString(ctx, option.value, `"view" of ${where}`);
      if (view === "table" || view === "cards") result.view = view;
      else if (view !== undefined)
        ctx.error(option.value, "invalid-value", `"view" is table or cards.`);
    } else if (option.key === "text") {
      // What each card says under its title: a long text, named, or false for none, which no field
      // can be called; unsaid, by rule (cardText).
      if (isScalar(option.value) && option.value.value === false) {
        result.cardText = false;
        continue;
      }
      const text = readString(ctx, option.value, `"text" of ${where}`);
      if (text === undefined) continue;
      const field = fields.find((f) => f.name === text);
      if (field && isLongText(field)) result.cardText = text;
      else if (field)
        ctx.error(
          option.value,
          "invalid-value",
          `A card's text is a long text (text or markdown); "${text}" is not one. "columns" shows the other fields.`,
        );
      else
        ctx.error(
          option.value,
          "unknown-field",
          `${owner} has no field named "${text}" to show on its cards; false shows no text.`,
          ...missingIn(
            owner,
            "field",
            text,
            fields.map((f) => f.name),
          ),
        );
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
          ...missingIn(
            owner,
            "field",
            cover,
            fields.map((f) => f.name),
          ),
        );
      else if (field.formula || !storesPictures(field))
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
      const picture = fields.some((f) => !f.formula && storesPictures(f));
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
      const mark = readTableMark(read, option.value, where);
      if (mark && mark !== "none") result.mark = mark;
    } else if (option.key === "phone") {
      readPhoneCards(read, option);
    } else if (option.key === "actions") {
      const actions = readString(ctx, option.value, `"actions" of ${where}`);
      if (actions === "menu") result.rowActions = "menu";
      else if (actions !== undefined && actions !== "below")
        ctx.error(
          option.value,
          "invalid-value",
          `"actions" of ${where} is below (buttons in the row) or menu.`,
        );
    } else if (option.key === "read") {
      const listed = readListReading(ctx, option.value, model, where);
      if (listed) result.listRead = listed;
    } else if (option.key === "columns")
      result.columns = names(option.value, `the columns of ${where}`, true, read.lines);
    else if (option.key === "totals") {
      const totals: string[] = [];
      for (const { name, at } of readNameList(ctx, option.value, `the totals of ${where}`)) {
        const field = fields.find((f) => f.name === name);
        if (!field) {
          ctx.error(
            at,
            "unknown-field",
            `${owner} has no field named "${name}" to total.`,
            ...missingIn(
              owner,
              "field",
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
      totalsAt = option.value;
    } else if (option.key === "below") {
      result.below = {};
      for (const pair of mapEntries(ctx, option.value, `"below" of ${where}`) ?? []) {
        const known = (name: string, at: ParsedNode | null) => {
          if (fields.some((f) => f.name === name)) return true;
          ctx.error(
            at,
            "unknown-field",
            `${model?.name} has no field named "${name}" to show.`,
            ...missingIn(
              owner,
              "field",
              name,
              fields.map((f) => f.name),
            ),
          );
          return false;
        };
        const second = readString(ctx, pair.value, `"${pair.key}" in "below"`);
        if (known(pair.key, pair.keyNode) && second !== undefined && known(second, pair.value))
          result.below[pair.key] = second;
      }
    }
  }
  // A total stands under its column, and in the line under cards with the columns' names.
  const apart = result.totals?.filter((name) => result.columns && !result.columns.includes(name));
  if (totalsAt && apart?.length)
    ctx.warning(
      totalsAt,
      "total-without-column",
      `${where} totals ${apart.join(" and ")}, which ${apart.length > 1 ? "are no columns" : "is no column"} of it, so the total is not shown.`,
      `Add ${apart.join(" and ")} to "columns", or take ${apart.length > 1 ? "them" : "it"} out of "totals".`,
    );
}

function readForm(read: PageRead, part: Entry): void {
  const { ctx, page, calculator, owner, fields, where, result, names } = read;
  const partWhere = `the form of ${where}`;
  for (const option of checkKeys(ctx, mapEntries(ctx, part.value, partWhere) ?? [], partWhere, {
    allowed: ["fieldOrder", "sections", "columns", "control", "results", "aside"],
  })) {
    if (option.key === "aside") {
      const aside = readString(ctx, option.value, `"aside" of the form of ${where}`);
      if (aside === "summary") result.formAside = aside;
      else if (aside !== undefined && aside !== "none")
        ctx.error(option.value, "invalid-value", `"aside" of a form is summary or none.`);
    } else if (option.key === "columns") {
      const n = isScalar(option.value) ? option.value.value : undefined;
      if (n === 1 || n === 2) result.formColumns = n;
      else ctx.error(option.value, "invalid-value", `"columns" of a form is 1 or 2.`);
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
            ...missingIn(
              owner,
              "field",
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
          ctx.error(pair.value, "invalid-control", `${pair.key} cannot be a ${control}: ${unfit}.`);
        else if (control !== "input") result.control[pair.key] = control as Control;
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
        ctx.error(option.value, "invalid-value", `"results" of ${where} is "beside" or "below".`);
      else result.results = results;
    } else result.fieldOrder = names(option.value, `the field order of ${where}`, false);
  }
}

/** The keys a page may have, in the order a mistyped one is compared with. */
const PAGE_KEYS = [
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
] as const;
type PageKey = (typeof PAGE_KEYS)[number];

/** How each key of a page is read. */
const KEY_READERS: Record<PageKey, (read: PageRead, part: Entry) => void> = {
  field: readField,
  cards: readCards,
  width: readWidth,
  calendar: readCalendar,
  menu: readPageMenu,
  frame: readFrame,
  filters: readFilters,
  sections: readLooks,
  header: readHeader,
  theme: readPageTheme,
  record: readPageRecord,
  icon: readIcon,
  table: readTable,
  form: readForm,
};

/** What one key of a page cannot tell alone: checked once all of them are read. */
function checkAcrossKeys(read: PageRead): void {
  const { ctx, doc, page, spec, where, result, cardOnly, pageField, headerNode, inheritLooks } =
    read;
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
        (doc.getIn(["pages", page.key, "sections", hero.name, "layout"], true) as ParsedNode) ??
          page.keyNode,
        "invalid-value",
        `A tiles hero shows its shortcuts as tiles, two or three; ${page.key}'s hero has ${count}.`,
        `Give it two or three shortcuts in smithable.yml (setShortcuts ${page.key} <page> <page>).`,
      );
  }
  if (spec.pattern.kind === "landing") inheritLooks(page.key, spec, result, pageField, headerNode);
  // A mixed page's sections say their own looks only: still, cards where none are drawn go.
  else if (result.looks) dropUndrawnCards(spec, result);
  // Over the hero: a hero whose picture runs across the width, for the header to stand on.
  if (result.header?.over === "hero") {
    const hero =
      spec.pattern.kind === "landing" ? spec.sections.find((s) => s.kind === "hero") : undefined;
    const heroLook = hero ? result.looks?.[hero.name] : undefined;
    const layout = heroLook?.layout;
    // A text hero on its field: the bar stands on the field, in the page's own text color,
    // which the field's contrast check reads (checkFields).
    const field = !!heroLook?.field && heroLook.field !== "none";
    // The bar is fixed at the top: the hero must be what the page starts with.
    const first = spec.pattern.kind === "landing" && spec.pattern.sections[0]?.kind === "hero";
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
}

/** Reads `pages`: each page's keys, checked against the page it names in the spec. */
export function readPages(context: PagesContext, node: ParsedNode | null): void {
  const { ctx, ux, ir } = context;
  for (const page of mapEntries(ctx, node, `"pages"`) ?? []) {
    const spec = ir.pages.find((p) => p.id === page.key);
    if (!spec) {
      ctx.error(
        page.keyNode,
        "unknown-page",
        `There is no page named "${page.key}" in smithable.yml.`,
        ...missingName(
          "page",
          page.key,
          ir.pages.map((p) => p.id),
        ),
      );
      continue;
    }
    const model = ir.models.find((m) => m.name === pageModel(spec));
    // A calculator's fields are the page's own (docs/design/calculator.md).
    const calculator = spec.pattern.kind === "calculator" ? spec.pattern.calculator : undefined;
    const owner = model?.name ?? (calculator ? page.key : `The page "${page.key}"`);
    const fields = (model?.fields ?? calculator?.fields ?? []).filter(
      (f) => !(f.type.kind === "relation" && f.type.many),
    );
    const where = `page "${page.key}"`;
    const result: PageUx = {};
    // An order's lines are a column of its list, in short (order-lines.ts), and no other list is.
    const listed =
      model && spec.pattern.kind === "crud" ? orderOf(ir, model.name)?.lines : undefined;
    const lines = model?.fields.find((f) => f.name === listed);
    const names = (node: ParsedNode | null, what: string, allowComputed: boolean, also?: FieldIR) =>
      readNameList(ctx, node, what).flatMap(({ name, at }) => {
        const field = also?.name === name ? also : fields.find((f) => f.name === name);
        if (!field) {
          ctx.error(
            at,
            "unknown-field",
            `${owner} has no field named "${name}" to show.`,
            ...missingIn(
              owner,
              "field",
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
    const read: PageRead = {
      ...context,
      page,
      spec,
      model,
      calculator,
      owner,
      fields,
      where,
      result,
      names,
      lines,
      pageField: null,
      cardOnly: [],
      headerNode: null,
    };
    for (const part of checkKeys(ctx, mapEntries(ctx, page.value, where) ?? [], where, {
      allowed: PAGE_KEYS,
      later: ["detail"],
    }))
      KEY_READERS[part.key as PageKey](read, part);
    checkAcrossKeys(read);
    ux.pages[page.key] = result;
  }
}
