// Pages of sections: a landing page, a page of parts alone, every page's own sections.

import { isMap, isScalar as isScalarNode, type ParsedNode } from "yaml";
import { followRenamed, lostValues, readCondition } from "../condition.js";
import {
  type At,
  checkKeys,
  mapEntries,
  type ParseContext,
  readBoolean,
  readNameList,
  readNumber,
  readString,
} from "../context.js";
import type { YamlEditor } from "../edit.js";
import {
  type Condition,
  type ModelIR,
  type PageIR,
  type PageSection,
  SECTION_KINDS,
  type SectionKind,
  type SpecIR,
} from "../ir.js";
import { capitalize, listed } from "../naming.js";
import type { Effect, Note, Refusal } from "../operation.js";
// patterns.ts imports this file: PATTERN_KINDS is read only when a page is parsed, never at load.
import { PATTERN_KINDS, type PagePattern } from "../patterns.js";
import { called, missingIn, plainly } from "../plain.js";
import type { JsonSchema } from "../section.js";
import { ASKED_SCHEMA, readAsked } from "../sections/asked.js";
import { checkFilterFields } from "../sections/list-keys.js";
import { landingOperations, sectionsOperations } from "../sections/page-operations.js";
import { didYouMean } from "../suggest.js";
import { CALCULATOR_SCHEMA, readCalculator } from "./calculator.js";
import { readComponent } from "./custom.js";
import { CHART_SCHEMA, followTile, readTile } from "./dashboard.js";
import { fieldEffect, followInList } from "./shared.js";

/** A button's target that is a section: of its own page when no page is said. */
const SECTION_TARGET = {
  type: "object",
  properties: {
    page: {
      type: "string",
      description: "The page the section is on; this button's own page when not said.",
    },
    section: { type: "string", description: "The section of that page the button leads to." },
  },
  required: ["section"],
  additionalProperties: false,
} as const;

/**
 * What each landing section kind may be given: a button (the page it opens), a form (the model
 * visitors add a record of). `records: <Model>` makes a section of any name a records section.
 */
export const LANDING_SECTIONS: Record<
  SectionKind,
  { button?: true; secondButton?: true; form?: true; shortcuts?: true; pictures?: true }
> = {
  hero: { button: true, secondButton: true, shortcuts: true },
  features: {},
  records: {},
  pricing: {},
  testimonials: {},
  faq: {},
  callToAction: { button: true },
  contact: { form: true },
  gallery: { pictures: true },
  footer: {},
  calculator: {},
  custom: {},
  text: {},
  mediaText: { button: true, pictures: true },
  chart: {},
};

/** The schema of a page's sections (a landing page's `landing`, any page's `sections`). */
const SECTIONS_SCHEMA = (of: string): JsonSchema => ({
  type: "object",
  description: `Sections of ${of}, in order: ${SECTION_KINDS.join(", ")}.`,
  additionalProperties: {
    type: ["object", "null"],
    additionalProperties: false,
    properties: {
      records: { type: "string", description: "A model whose records the section shows." },
      view: {
        enum: ["cards", "table", "calendar"],
        description: "A records section's view: cards (the default), a table, or a calendar.",
      },
      starts: {
        type: "string",
        description: "A calendar view: the date field the records are placed by.",
      },
      text: {
        type: ["boolean", "null"],
        description: "A text section: a heading and paragraphs from smithable.content.yml.",
      },
      chart: {
        ...CHART_SCHEMA,
        description:
          "A chart section: a count, sum or average with by (and period, where, view), as a dashboard's chart.",
      },
      ...Object.fromEntries(
        SECTION_KINDS.filter(
          (k) => !["records", "calculator", "custom", "text", "chart"].includes(k),
        ).map((k) => [
          k,
          {
            type: ["boolean", "null"],
            description: `A ${k} section under another name, written alone.`,
          },
        ]),
      ),
      search: {
        type: "boolean",
        description: "A records section with a search box, leading to the model's list page.",
      },
      filters: {
        type: "array",
        items: { type: "string" },
        description: "A records section's filters (fields of the model), leading to its list page.",
      },
      where: {
        type: "object",
        description:
          "A records section shows only records with these choice values (or lists of them) or yes/no values, e.g. { status: [investigating, identified] }.",
      },
      button: {
        oneOf: [{ type: "string" }, { const: false }, SECTION_TARGET],
        description:
          "The page the section's button opens, or a section of a page it leads to ({ section: contact } is one of this page, { page: about, section: team } of another); false hides a hero's first button.",
      },
      pictures: {
        enum: ["work"],
        description:
          "A gallery's or media-and-text section's pictures present the owner's own work (finished jobs, a project): the publish review lists generated ones.",
      },
      secondButton: {
        oneOf: [{ type: "string" }, SECTION_TARGET],
        description:
          "A hero's second button, an outline one beside the first: the page it opens, or a section of a page as for button. None when not given.",
      },
      shortcuts: {
        type: "array",
        items: { type: "string" },
        maxItems: 4,
        description: "A hero's shortcuts: up to four pages, shown as round icons.",
      },
      limit: {
        type: "integer",
        minimum: 1,
        description: "A records section: how many it shows.",
      },
      form: {
        type: "string",
        description: "A contact section's form: the model visitors add a record of.",
      },
      calculator: CALCULATOR_SCHEMA,
      custom: {
        type: "string",
        description: "A section of your own: the component in src/custom/sections/<Name>.tsx.",
      },
      input: ASKED_SCHEMA,
    },
  },
});

export const landing: PagePattern<"landing"> = {
  kind: "landing",
  schema: SECTIONS_SCHEMA("a landing page"),
  example: "landing",
  parse: (ctx, value, where, parsed) => ({
    kind: "landing",
    sections: readSections(ctx, value, where, parsed),
  }),
  // Its sections' models, forms, texts and following are every page's (patternInfo).
  models: () => [],
  icon: "home",
  inMenu: false,
  operations: landingOperations,
};

/** A page of parts and no kind (docs/design/page-sections.md §2): its `sections` alone. */
export const sectionsPage: PagePattern<"sections"> = {
  kind: "sections",
  schema: SECTIONS_SCHEMA("a page"),
  example: "sections",
  parse: () => ({ kind: "sections" }),
  models: () => [],
  inMenu: true,
  operations: sectionsOperations,
};

/** Whether a section is a page kind's own (a crud page's list, a dashboard's tiles), not a part. */
export function isOwnSection(section: PageSection): boolean {
  return section.own === true;
}

/** A page's sections that are parts (not the page kind's own): what the generic page adds. */
export function partSections(page: PageIR): PageSection[] {
  return (page.sections ?? []).filter((s) => !isOwnSection(s));
}

/**
 * Keeps a page's sections in step with an effect elsewhere: a removed page leaves a hero's
 * button and shortcuts; a records section's condition follows a renamed field, and keeps the
 * field and the values it names, since losing them would silently show every record.
 */
export function followSections(
  spec: YamlEditor,
  page: PageIR,
  effect: Effect,
): Refusal | Note | undefined {
  const under = page.pattern.kind === "landing" ? "landing" : "sections";
  const sections = partSections(page);
  if (effect.kind === "remove-page") {
    const linked = sections.filter(
      (s) =>
        s.button === effect.page ||
        s.secondButton === effect.page ||
        s.shortcuts?.includes(effect.page),
    );
    for (const section of linked) {
      const at = ["pages", page.id, under, section.name];
      if (section.button === effect.page) spec.removeAndPrune([...at, "button"], 4);
      if (section.secondButton === effect.page) spec.removeAndPrune([...at, "secondButton"], 4);
      const rest = section.shortcuts?.filter((p) => p !== effect.page) ?? [];
      if (section.shortcuts?.includes(effect.page))
        if (rest.length) spec.set([...at, "shortcuts"], rest);
        else spec.removeAndPrune([...at, "shortcuts"], 4);
    }
    return linked.length
      ? {
          note: `the ${page.id} page's ${linked.map((s) => s.name).join(" and ")} no longer ${linked.length > 1 ? "link" : "links"} to it`,
        }
      : undefined;
  }
  // A button that led to the section taken away opens its page, or does what it does unsaid.
  if (effect.kind === "remove-section") {
    const led: string[] = [];
    for (const section of sections) {
      if (page.id === effect.page && section.name === effect.section) continue;
      for (const key of ["button", "secondButton"] as const) {
        if (section[key] !== effect.page || section[`${key}Section`] !== effect.section) continue;
        const at = ["pages", page.id, under, section.name, key];
        if (effect.page === page.id) spec.removeAndPrune(at, 4);
        else spec.set(at, effect.page);
        led.push(section.name);
      }
    }
    return led.length
      ? {
          note: `the ${page.id} page's ${led.join(" and ")} no longer ${led.length > 1 ? "lead" : "leads"} to that section`,
        }
      : undefined;
  }
  if (
    effect.kind !== "rename-field" &&
    effect.kind !== "remove-field" &&
    effect.kind !== "change-field"
  )
    return undefined;
  for (const section of sections) {
    // A chart follows as a dashboard's tile does, under its section's "chart".
    if (section.chart) {
      const at = ["pages", page.id, under, section.name, "chart"];
      const what = `the ${section.name} section of the ${page.id} page`;
      const refused = followTile(spec, section.chart, at, effect, what, "section");
      if (refused) return refused;
      continue;
    }
    if (section.model === effect.model && section.starts !== undefined) {
      const path = ["pages", page.id, under, section.name, "starts"];
      if (effect.kind === "rename-field" && section.starts === effect.from && spec.has(path))
        spec.set(path, effect.to);
      else if (effect.kind === "remove-field" && section.starts === effect.field)
        return {
          refusal: `The ${section.name} section of the ${page.id} page places ${effect.model} records by ${effect.field}; give it another date first.`,
        };
    }
    // Its filters follow a renamed field, as a list's do, and lose a removed one.
    const f = fieldEffect(effect);
    if (f && section.model === f.model)
      followInList(spec, ["pages", page.id, under, section.name, "filters"], f.from, f.to, 4);
    if (!section.where || section.model !== effect.model) continue;
    const path = ["pages", page.id, under, section.name, "where"];
    const field = effect.kind === "rename-field" ? effect.from : effect.field;
    if (!Object.hasOwn(section.where, field)) continue;
    const at = `the ${section.name} section of the ${page.id} page`;
    if (effect.kind === "remove-field")
      return {
        refusal: `${capitalize(at)} shows only ${effect.model} records where ${field} fits; change its "where" first.`,
      };
    if (effect.kind === "change-field") {
      const wanted = followRenamed(
        spec,
        [...path, field],
        section.where[field] as Condition[string],
        effect.renamed,
      );
      const lost = lostValues(wanted, effect.choices);
      if (lost.length)
        return {
          refusal: `${capitalize(at)} shows only ${effect.model} records where ${field} is ${lost.join(" or ")}; change its "where" first.`,
        };
    }
    if (effect.kind === "rename-field") spec.renameKey([...path, field], effect.to);
  }
  return undefined;
}

type ButtonKey = "button" | "secondButton";

/** Where each button names a section, for the check once every page is read. */
const targetNodes = new WeakMap<PageSection, Partial<Record<ButtonKey, ParsedNode>>>();

function readTarget(
  ctx: ParseContext,
  option: ParsedNode | null,
  section: PageSection,
  key: ButtonKey,
  where: string,
): void {
  if (!option || !isMap(option)) {
    const page = readString(ctx, option, where);
    if (page !== undefined) {
      ctx.reference("page", page, option);
      section[key] = page;
    }
    return;
  }
  for (const entry of mapEntries(ctx, option, where) ?? []) {
    if (entry.key !== "page" && entry.key !== "section") {
      ctx.error(entry.keyNode, "invalid-key", `${where} takes "page" and "section".`);
      continue;
    }
    const name = readString(ctx, entry.value, `"${entry.key}" of ${where}`);
    if (name === undefined) continue;
    if (entry.key === "page") {
      ctx.reference("page", name, entry.value);
      section[key] = name;
    } else {
      section[`${key}Section`] = name;
      targetNodes.set(section, { ...targetNodes.get(section), [key]: entry.value });
    }
  }
  if (!section[`${key}Section`])
    ctx.error(option, "invalid-value", `${where} names a section: { section: contact }.`);
}

/** Every section of a page: those it lists, and a landing page's. */
const allSections = (page: PageIR) =>
  new Set([...page.sections, ...("sections" in page.pattern ? page.pattern.sections : [])]);

/** The sections of a page a link can lead to: not the footer, nor the page's own part. */
export const linkedSections = (page: PageIR): string[] =>
  [...allSections(page)].filter((s) => s.kind !== "footer" && !s.own).map((s) => s.name);

/**
 * A button's section must be one of its page's, with words or records of its own to show: not the
 * footer, which the page's frame draws, nor the page's own part. One with no page said is of the
 * button's own page.
 */
export function checkButtonSections(ctx: ParseContext, pages: PageIR[]): void {
  for (const page of pages)
    for (const section of allSections(page))
      for (const key of ["button", "secondButton"] as const) {
        const name = section[`${key}Section`];
        if (!name) continue;
        section[key] ??= page.id;
        const target = pages.find((p) => p.id === section[key]);
        if (!target) continue;
        const names = linkedSections(target);
        if (!names.includes(name))
          ctx.error(
            targetNodes.get(section)?.[key] ?? null,
            "unknown-section",
            `Page "${target.id}" has no section "${name}" a button can lead to.`,
            ...missingIn(target.id, "section", name, names),
          );
      }
}

/** Where each section names its form's model, for the check once every page is read. */
const formNodes = new WeakMap<PageSection, ParsedNode>();

/**
 * Visitors fill in a contact section's form: they cannot pick other records, which would show
 * them. A reference that may stay empty is left out of this form instead: staff set it later, or a
 * record page's contact block fills it (`contact: { keep }` on a page of the records it refers to).
 * One required while a condition holds is refused too, unless such a block fills it.
 */
export function checkForms(ctx: ParseContext, pages: PageIR[], models: ModelIR[]): void {
  for (const page of pages)
    for (const section of allSections(page)) {
      const at = formNodes.get(section);
      const links = models
        .find((m) => m.name === section.form)
        ?.fields.filter(
          (f) =>
            f.type.kind === "relation" &&
            !f.type.many &&
            !f.formula &&
            (f.required ||
              (f.requiredWhen &&
                !pages.some(
                  (p) => p.contact?.keep === section.form && p.contact?.link === f.name,
                ))),
        );
      if (at && links?.length) {
        const names = links.map((f) => `${section.form}.${f.name}`).join(", ");
        ctx.error(
          at,
          "invalid-value",
          `A contact form's model cannot require a link to another record (${names}): visitors would have to choose among them.`,
          `Make ${names} optional, and the form leaves it out; or use a model of its own for messages, e.g. Message with name, email and message.`,
          plainly(
            `The contact form cannot use ${called(section.form ?? "")}: its ${links.length > 1 ? "fields" : "field"} ${links.map((f) => called(f.name)).join(" and ")} must link to another record, which a visitor would have to choose. Make ${links.length > 1 ? "them" : "it"} optional, or give the form its own kind of record, such as “Message” with a name, an email and a message.`,
          ),
        );
      }
    }
}

/**
 * A page's sections (docs/design/page-sections.md §2): a section named like its kind (hero, faq,
 * …), or any name with `records`, `text`, `calculator` or `custom`. With `own`, the page's
 * kind, that kind's name places the kind's own section and takes no value; any other page kind
 * named here is refused, since a flow is written only as a page's kind.
 */
export function readSections(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  parsed: Partial<SpecIR>,
  own?: { kind?: string; label?: string },
): PageSection[] {
  const sections: PageSection[] = [];
  // A records, text, calculator or custom section is known by its options, not its name.
  const named = SECTION_KINDS.filter(
    (k) => k !== "records" && k !== "calculator" && k !== "custom" && k !== "text" && k !== "chart",
  );
  const holder = own ? `the sections of ${where}` : `the landing of ${where}`;
  for (const { key: name, keyNode, value } of mapEntries(ctx, node, holder) ?? []) {
    const sectionWhere = `section "${name}" of ${where}`;
    const empty = value === null || (isScalarNode(value) && value.value === null);
    if (own?.kind && name === own.kind) {
      // The page's own section, placed here: a crud page's list, a dashboard's tiles.
      if (!empty)
        ctx.error(
          value,
          "invalid-value",
          `"${name}" in ${holder} places the page's own ${own.label ?? own.kind} and takes no value.`,
        );
      sections.push({ name, kind: own.kind as PageSection["kind"], own: true });
      continue;
    }
    // A page kind named as a section (crud, order, …) is a flow, written only as a page's kind;
    // calculator and custom are section kinds too, so they pass to the options below.
    // A page kind written as a section with a value ("crud: Session") is a flow: a page, never a
    // part; the same name with a part's options (records, text) is only a name.
    const partKeys = ["records", "text", "calculator", "custom", "chart", ...named];
    const makesPart =
      isMap(value) &&
      (mapEntries(ctx, value, sectionWhere) ?? []).some((e) => partKeys.includes(e.key));
    if (
      (PATTERN_KINDS as readonly string[]).includes(name) &&
      !(SECTION_KINDS as readonly string[]).includes(name) &&
      !makesPart
    ) {
      ctx.error(
        keyNode,
        "invalid-key",
        `"${name}" is a page's kind, not a section: a page has one kind, written as its own key${own?.kind ? ` (this page's is ${own.kind})` : ""}.`,
      );
      continue;
    }
    // "faq:" with nothing after it is a section with no options.
    if (!empty && !isMap(value)) {
      ctx.error(
        value,
        "expected-mapping",
        `${capitalize(sectionWhere)} takes options or nothing.`,
        `Write "${name}:" with nothing after it, or options like "hero: { button: <page> }" or "classes: { records: <Model> }". Its texts go in smithable.content.yml.`,
      );
      continue;
    }
    const entries = empty ? [] : (mapEntries(ctx, value, sectionWhere) ?? []);
    const sectionFilters: {
      filters?: { name: string; at: At }[];
      at?: At;
      searchAt?: At;
      where?: ParsedNode | null;
    } = {};
    const options = checkKeys(ctx, entries, sectionWhere, {
      allowed: [
        "records",
        "view",
        "starts",
        "search",
        "filters",
        "where",
        "button",
        "secondButton",
        "shortcuts",
        "pictures",
        "limit",
        "form",
        "calculator",
        "custom",
        "input",
        "text",
        "chart",
        // A kind as an option gives a section of that kind any name: "visit: { contact: }".
        ...named,
      ],
      content: ["title", "subtitle", "items"],
    });
    const byOption = options.find((o) => (named as readonly string[]).includes(o.key));
    const kindOf = byOption
      ? (byOption.key as SectionKind)
      : (named as readonly string[]).includes(name)
        ? (name as SectionKind)
        : undefined;
    const allows = kindOf ? LANDING_SECTIONS[kindOf] : {};
    const section: PageSection = { name, kind: "records" };
    let view: { value: string; at: At } | undefined;
    let starts: { value: string; at: At } | undefined;
    for (const { key, value: option, keyNode: optionKey } of options) {
      if (byOption && key === byOption.key) {
        const on = isScalarNode(option) ? option.value : option;
        if (on !== null && on !== true)
          ctx.error(
            option,
            "invalid-value",
            `"${key}" in ${sectionWhere} names its kind and is written alone, with nothing after it.`,
          );
        if (options.filter((o) => (named as readonly string[]).includes(o.key)).length > 1)
          ctx.error(optionKey, "invalid-key", `${capitalize(sectionWhere)} can be of one kind.`);
        if (
          options.some((o) => ["records", "calculator", "custom", "text", "chart"].includes(o.key))
        )
          ctx.error(
            optionKey,
            "invalid-key",
            `${capitalize(sectionWhere)} is a ${key} section, so it shows no records and is not text, a calculator or custom.`,
          );
      } else if (key === "text") {
        // A text section: a heading and paragraphs, from the content file; nothing else here.
        const on = isScalarNode(option) ? option.value : option;
        if (on !== null && on !== true)
          ctx.error(
            option,
            "invalid-value",
            `"text" in ${sectionWhere} is written alone, with nothing after it.`,
          );
        section.kind = "text";
        if (options.length > 1)
          ctx.error(
            optionKey,
            "invalid-key",
            `A text section has no other options; its heading and paragraphs are in smithable.content.yml (pages.${where.replace(/^page "(.*)"$/, "$1")}.${name}).`,
          );
      } else if (key === "view") {
        const v = readString(ctx, option, `"view" in ${sectionWhere}`);
        if (v === "cards" || v === "table" || v === "calendar") view = { value: v, at: option };
        else if (v !== undefined)
          ctx.error(
            option,
            "invalid-value",
            `"view" in ${sectionWhere} is cards, table or calendar.`,
          );
      } else if (key === "starts") {
        const v = readString(ctx, option, `"starts" in ${sectionWhere}`);
        if (v !== undefined) starts = { value: v, at: option };
      } else if (key === "custom") {
        const component = readComponent(ctx, option, sectionWhere);
        if (component) {
          section.kind = "custom";
          section.component = component;
        }
      } else if (key === "input") {
        if (!options.some((o) => o.key === "custom"))
          ctx.error(
            optionKey,
            "invalid-key",
            `Only a section of your own ("custom") has an input (${sectionWhere} has none).`,
          );
        else {
          const input = readAsked(ctx, option, sectionWhere);
          if (input.length) section.input = input;
        }
      } else if (key === "chart") {
        // A chart of any name: a dashboard chart's measure, "by" and view, beside other sections
        // (docs/design/dashboard-and-section-charts.md); its title is in smithable.content.yml.
        const item = readTile(ctx, option, optionKey, name, `"chart" in ${sectionWhere}`, parsed);
        section.kind = "chart";
        if (item && item.kind !== "chart")
          ctx.error(
            optionKey,
            "invalid-dashboard",
            `"chart" in ${sectionWhere} needs a count, sum or average with "by", as in { count: Order, by: placedOn }.`,
            undefined,
            plainly(
              "A chart needs something to count or add up, and a field to group it by. Choose both.",
            ),
          );
        else if (item) {
          section.chart = item;
          if (options.some((o) => o.key !== "chart"))
            ctx.error(
              optionKey,
              "invalid-key",
              `A chart section's options are inside "chart"; its title is in smithable.content.yml.`,
            );
        }
      } else if (key === "calculator") {
        // A calculator of any name: inputs and results, stored nowhere (docs/design/calculator.md).
        const calculator = readCalculator(
          ctx,
          option,
          sectionWhere,
          `${/^page "([^"]+)"/.exec(where)?.[1] ?? where}.${name}`,
        );
        if (calculator) {
          section.kind = "calculator";
          section.calculator = calculator;
        }
      } else if (key === "records") {
        const model = readString(ctx, option, `"records" in ${sectionWhere}`);
        if (model !== undefined) {
          ctx.reference("model", model, option);
          section.model = model;
        }
      } else if (key === "search") {
        const on = readBoolean(ctx, option, `"search" in ${sectionWhere}`);
        if (on) section.search = true;
        sectionFilters.searchAt = optionKey;
      } else if (key === "filters") {
        sectionFilters.filters = readNameList(ctx, option, `"filters" in ${sectionWhere}`);
        sectionFilters.at = optionKey;
      } else if (key === "where") {
        sectionFilters.where = option;
        sectionFilters.at ??= optionKey;
      } else if (key === "form") {
        const model = readString(ctx, option, `"form" in ${sectionWhere}`);
        if (!allows.form) {
          const kinds = named.filter((k) => LANDING_SECTIONS[k].form);
          ctx.error(optionKey, "invalid-key", `Only a ${kinds.join(" or ")} section has a form.`);
        } else if (model !== undefined) {
          ctx.reference("model", model, option);
          section.form = model;
          if (option) formNodes.set(section, option);
        }
      } else if (key === "shortcuts") {
        if (!allows.shortcuts) {
          ctx.error(optionKey, "invalid-key", "Only a hero section has shortcuts.");
          continue;
        }
        const pages = readNameList(ctx, option, `"shortcuts" in ${sectionWhere}`);
        if (pages.length > 4)
          ctx.error(option, "invalid-value", "A hero has at most four shortcuts.");
        for (const { name: page, at } of pages) ctx.reference("page", page, at);
        section.shortcuts = pages.slice(0, 4).map((p) => p.name);
      } else if (key === "pictures") {
        // Said by the spec, never guessed from a name: the publish review asks about these
        // pictures when an image model made them (docs/design/picture-kinds.md §6).
        const value = readString(ctx, option, `"pictures" in ${sectionWhere}`);
        if (!allows.pictures)
          ctx.error(
            optionKey,
            "invalid-key",
            'Only a gallery or mediaText section has "pictures".',
          );
        else if (value !== undefined && value !== "work")
          ctx.error(option, "invalid-value", `"pictures" is "work" or not said, not "${value}".`);
        else if (value === "work") section.pictures = "work";
      } else if (key === "secondButton") {
        readTarget(ctx, option, section, "secondButton", `"secondButton" in ${sectionWhere}`);
        if (!allows.secondButton)
          ctx.error(optionKey, "invalid-key", "Only a hero section has a second button.");
      } else if (key === "button") {
        if (isScalarNode(option) && option.value === false && kindOf === "hero")
          section.hideButton = true;
        else readTarget(ctx, option, section, "button", `"button" in ${sectionWhere}`);
        if (!allows.button) {
          const kinds = named.filter((k) => LANDING_SECTIONS[k].button);
          ctx.error(
            optionKey,
            "invalid-key",
            `Only a ${listed(kinds, "or")} section has a button.`,
          );
        }
      } else {
        const limit = readNumber(ctx, option, `"limit" in ${sectionWhere}`);
        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1))
          ctx.error(option, "invalid-value", `"limit" must be a whole number above 0.`);
        else if (limit !== undefined) section.limit = limit;
      }
    }
    // A search box, filters or a condition belong to a records section: the first two lead to the
    // model's list page, the condition keeps some of its records (open incidents, featured items).
    if (sectionFilters.searchAt || sectionFilters.filters || sectionFilters.where !== undefined) {
      if (!section.model) {
        ctx.error(
          sectionFilters.at ?? sectionFilters.searchAt ?? null,
          "invalid-key",
          `Only a records section has a search box, filters or "where" (${sectionWhere} shows no records).`,
        );
      } else if (sectionFilters.where !== undefined) {
        const model = parsed.models?.find((m) => m.name === section.model);
        const condition = readCondition(
          ctx,
          sectionFilters.where,
          `"where" in ${sectionWhere}`,
          model,
        );
        if (condition) section.where = condition;
      }
      if (section.model && sectionFilters.filters) {
        const checked = checkFilterFields(
          ctx,
          sectionFilters.filters,
          section.model,
          parsed,
          sectionWhere,
        );
        if (checked.length) section.filters = checked;
      }
    }
    // A view is a records section's; a calendar needs the date field the records are placed by.
    if ((view || starts) && !section.model) {
      ctx.error(
        (view ?? starts)?.at ?? null,
        "invalid-key",
        `Only a records section has a view (${sectionWhere} shows no records).`,
      );
    } else if (section.model && (view?.value === "calendar" || starts)) {
      const model = parsed.models?.find((m) => m.name === section.model);
      const dates =
        model?.fields.filter(
          (f) => f.type.kind === "scalar" && (f.type.name === "date" || f.type.name === "datetime"),
        ) ?? [];
      if (view?.value !== "calendar")
        ctx.error(
          starts?.at ?? null,
          "invalid-key",
          `"starts" in ${sectionWhere} goes with "view: calendar".`,
        );
      else if (starts && model && !dates.some((f) => f.name === starts?.value))
        ctx.error(
          starts.at,
          "unknown-field",
          `${section.model} has no date field named "${starts.value}" to place its records by.`,
          didYouMean(
            starts.value,
            dates.map((f) => f.name),
          ),
        );
      else if (starts) section.starts = starts.value;
      else if (dates.length === 1) section.starts = dates[0]?.name;
      else if (model)
        ctx.error(
          view.at,
          dates.length ? "missing-key" : "invalid-value",
          dates.length
            ? `A calendar of ${section.model} records needs "starts": which of ${dates.map((f) => f.name).join(", ")} places them.`
            : `${section.model} has no date field to place its records in a calendar by.`,
        );
    }
    if (view && section.model) section.view = view.value as PageSection["view"];
    if (section.view === "calendar" && section.limit !== undefined)
      ctx.warning(
        options.find((option) => option.key === "limit")?.keyNode,
        "calendar-limit-ignored",
        `"limit" in ${sectionWhere} is ignored because a calendar shows the whole period.`,
        'Leave out "limit" on this calendar section.',
      );
    if (section.kind === "chart") {
      // A chart refused above is said there once, and leaves no section behind.
      if (section.chart) sections.push(section);
      continue;
    }
    if (section.kind === "calculator" || section.kind === "custom" || section.kind === "text") {
      sections.push(section);
      continue;
    }
    if (!section.model) {
      if (!kindOf) {
        ctx.error(
          keyNode,
          "unknown-section",
          `There is no section kind "${name}". Name a section after its kind, or give it a kind ("${name}: { faq: }"), "records: <Model>" or "text".`,
          didYouMean(name, named) ?? `Kinds: ${named.join(", ")}.`,
        );
        continue;
      }
      section.kind = kindOf;
    }
    sections.push(section);
  }
  return sections;
}
