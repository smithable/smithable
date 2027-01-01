// A page's sections (../page-operations.ts): adding, removing and moving one, and changing its kind.

import { validateAuth } from "../../auth.js";
import { conditionArgs } from "../../condition.js";
import { sectionTextKeys } from "../../content.js";
import type { YamlEditor, YamlValue } from "../../edit.js";
import { type PageIR, SECTION_KINDS } from "../../ir.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { isOwnSection, LANDING_SECTIONS, partSections } from "../../patterns.js";
import { noSection, noSuch, plainMissingIn, takenIn } from "../../plain.js";
import { nearOrNames } from "../../suggest.js";
import { checkFieldArg, FIELD_ARG, type FieldArg } from "../model-operations.js";
import { componentName, sectionsPath } from "./shared.js";

/** A landing page's section kinds other than records, which any name can have. */
const KINDS = SECTION_KINDS.filter(
  (k) => k !== "records" && k !== "calculator" && k !== "custom" && k !== "text",
);

export const addSection: Operation<{
  page: string;
  section: string;
  records?: string;
  view?: "cards" | "table" | "calendar";
  starts?: string;
  where?: Record<string, string | boolean | string[]>;
  form?: string;
  button?: string;
  custom?: string;
  text?: boolean;
  kind?: string;
  calculator?: Record<string, FieldArg>;
  before?: string;
  after?: string;
}> = {
  name: "addSection",
  summary: `Add a section to a page, below its others (above its footer) or where before or after says: one named after its kind (${KINDS.join(", ")}), or any name with records (a model's records as cards, a table or a calendar), text (a heading and paragraphs), calculator (its fields) or custom. Its texts go in smithable.content.yml.`,
  sets: [
    "smithable.yml:pages.*.landing.*",
    "smithable.yml:pages.*.sections.*",
    "smithable.yml:pages.*.landing.*.records",
    "smithable.yml:pages.*.landing.*.view",
    "smithable.yml:pages.*.landing.*.starts",
    "smithable.yml:pages.*.landing.*.where",
    "smithable.yml:pages.*.landing.*.form",
    "smithable.yml:pages.*.landing.*.button",
    "smithable.yml:pages.*.landing.*.custom",
    "smithable.yml:pages.*.landing.*.text",
    "smithable.yml:pages.*.landing.*.hero",
    "smithable.yml:pages.*.landing.*.features",
    "smithable.yml:pages.*.landing.*.pricing",
    "smithable.yml:pages.*.landing.*.testimonials",
    "smithable.yml:pages.*.landing.*.faq",
    "smithable.yml:pages.*.landing.*.callToAction",
    "smithable.yml:pages.*.landing.*.contact",
    "smithable.yml:pages.*.landing.*.gallery",
    "smithable.yml:pages.*.landing.*.footer",
    "smithable.yml:pages.*.landing.*.mediaText",
    "smithable.yml:pages.*.landing.*.calculator",
    "smithable.yml:pages.*.landing.*.calculator.fields",
    "smithable.yml:pages.*.sections.*.calculator",
    "smithable.yml:pages.*.sections.*.calculator.fields",
    "smithable.yml:pages.*.sections.*.records",
    "smithable.yml:pages.*.sections.*.view",
    "smithable.yml:pages.*.sections.*.starts",
    "smithable.yml:pages.*.sections.*.where",
    "smithable.yml:pages.*.sections.*.form",
    "smithable.yml:pages.*.sections.*.button",
    "smithable.yml:pages.*.sections.*.custom",
    "smithable.yml:pages.*.sections.*.text",
    "smithable.yml:pages.*.sections.*.hero",
    "smithable.yml:pages.*.sections.*.features",
    "smithable.yml:pages.*.sections.*.pricing",
    "smithable.yml:pages.*.sections.*.testimonials",
    "smithable.yml:pages.*.sections.*.faq",
    "smithable.yml:pages.*.sections.*.callToAction",
    "smithable.yml:pages.*.sections.*.contact",
    "smithable.yml:pages.*.sections.*.gallery",
    "smithable.yml:pages.*.sections.*.footer",
    "smithable.yml:pages.*.sections.*.mediaText",
  ],
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. home or about." }),
      section: {
        type: "string",
        description: `A kind (${KINDS.join(", ")}) or, with records, text or custom, any name.`,
      },
      records: refTo(
        { ref: "model", label: "Records of" },
        { description: "A model whose records the section shows." },
      ),
      view: {
        type: "string",
        enum: ["cards", "table", "calendar"],
        description: "With records: as cards (the default), a table or a calendar.",
      },
      starts: {
        type: "string",
        description: "A calendar view: the date field the records are placed by.",
      },
      text: {
        type: "boolean",
        description:
          "A text section, any name: a heading and paragraphs from smithable.content.yml.",
      },
      kind: {
        type: "string",
        enum: [...KINDS],
        description: "A section of this kind under another name, e.g. a second faq called more.",
      },
      where: {
        type: "object",
        description:
          'With records: only those with these values, e.g. { "status": "investigating | identified" } or { "featured": "true" }.',
      },
      form: refTo(
        { ref: "model", label: "Form for" },
        {
          description:
            "A contact section's form: the model visitors add. A contact section that is there without a form gets it, and keeps its place and its texts.",
        },
      ),
      button: refTo(
        { ref: "page", label: "Button opens" },
        { description: "The page a hero's or call to action's button opens." },
      ),
      custom: {
        type: "string",
        description:
          "A section of your own, any name: its component in src/custom/sections/, e.g. RepaymentChart.",
      },
      calculator: {
        type: "object",
        additionalProperties: FIELD_ARG,
        description:
          'A calculator, any name: its fields as a model\'s, the entered ones its inputs and the formula fields its results, e.g. { "price": "money = 300000", "monthly": { "type": "money", "formula": "price / 12" } }.',
      },
      before: refTo(
        { ref: "section", page: "page", label: "Above" },
        { description: "The section it goes above; not with after." },
      ),
      after: refTo(
        { ref: "section", page: "page", label: "Below" },
        { description: "The section it goes below; not with before." },
      ),
    },
  },
  positional: ["page", "section"],
  describe: ({ page, section, form }, ir) =>
    ir.pages.find((p) => p.id === page)?.sections.some((s) => s.name === section)
      ? `Put a form for ${form} in the ${section} section of the ${page} page`
      : `Add a ${section} section to the ${page} page`,
  destructive: () => false,
  apply(
    { spec, auth },
    {
      page,
      section,
      records,
      view,
      starts,
      where,
      form,
      button,
      custom,
      text,
      kind,
      calculator,
      before,
      after,
    },
    ir,
  ) {
    const existing = ir.pages.find((p) => p.id === page);
    if (!existing) throw noSuch("page", page, ir);
    const there = existing.sections.find((s) => s.name === section);
    // A contact section without a form gets it where it is: taken away for one with a form, it
    // would lose its texts, and a button that leads to it would lead nowhere.
    const filled =
      form &&
      there?.kind === "contact" &&
      !there.form &&
      (kind ?? "contact") === "contact" &&
      !(records || custom || text || calculator || button || view || starts || where);
    if (there && !filled)
      throw takenIn(
        page,
        "section",
        section,
        `The ${page} page already has a section named "${section}".`,
      );
    if (custom) componentName(custom);
    if ([records, custom, text, kind, calculator].filter(Boolean).length > 1)
      throw new OperationError(
        "A section shows records, or is text, a calculator or custom, or of a kind: one of them.",
        {
          hint: "Add a section for each.",
          plain:
            "A new section shows one thing only, such as records or a text. Ask for each as a section of its own.",
        },
      );
    if (before && after)
      throw new OperationError("A section goes above one (before) or below one (after), not both.");
    if (calculator) {
      if (!Object.keys(calculator).length)
        throw new OperationError("A calculator needs at least one field, e.g. price=money.");
      for (const [f, value] of Object.entries(calculator)) checkFieldArg(f, value);
    }
    const named =
      kind ?? ((KINDS as readonly string[]).includes(section) ? section : there && "contact");
    if (!records && !custom && !text && !calculator && !named)
      throw new OperationError(
        `There is no section kind "${section}". Kinds: ${KINDS.join(", ")}; or give it records, text or custom.`,
      );
    if ((button || form) && !named)
      throw new OperationError(
        "Only a hero, call to action or contact section has a button or a form.",
      );
    if (where && Object.keys(where).length && !records)
      throw new OperationError('Only a section with records has a "where".');
    if ((view || starts) && !records)
      throw new OperationError("Only a section with records has a view.");
    if (starts && view !== "calendar")
      throw new OperationError('"starts" goes with the calendar view.');
    const options = {
      ...(records ? { records } : {}),
      ...(view && view !== "cards" ? { view } : {}),
      ...(starts ? { starts } : {}),
      ...(where && Object.keys(where).length ? { where: conditionArgs(where) } : {}),
      ...(form ? { form } : {}),
      ...(button ? { button } : {}),
      ...(custom ? { custom } : {}),
      ...(text ? { text: null } : {}),
      ...(kind ? { [kind]: null } : {}),
      ...(calculator ? { calculator: { fields: calculator as Record<string, YamlValue> } } : {}),
    };
    if (there) {
      const at = [...sectionsPath(existing), section];
      spec.set(at, {
        ...((spec.get(at) ?? {}) as Record<string, YamlValue>),
        form: form as string,
      });
      if (before || after) moveBy(spec, existing, section, { before, after });
    } else
      placeSection(spec, existing, section, options, { before, after, footer: named === "footer" });

    if (!form || named !== "contact" || !auth) return [];
    const access = validateAuth({ path: "smithable.auth.yml", text: auth.text }).auth;
    if (!access || (access.signIn !== "none" && !access.public.pages.includes(page))) return [];
    const fields = ir.models
      .find((model) => model.name === form)
      ?.fields.filter((field) => field.default !== undefined && !field.byApp && !field.formula)
      .map((field) => field.name);
    if (!fields?.length) return [];
    return [
      {
        note: `visitors will see fields with defaults (${fields.join(", ")}). Use setFieldRules ${form} <field> --by app to keep a field out of forms`,
      },
    ];
  },
};

/**
 * Writes a new section into its page's sections: where `before` or `after` says, among the
 * sections as written, or else last, above the footer, which stays the page's last part.
 */
function placeSection(
  spec: YamlEditor,
  existing: PageIR,
  section: string,
  options: Record<string, YamlValue>,
  where: { before?: string; after?: string; footer?: boolean },
): void {
  const page = existing.id;
  const path = sectionsPath(existing);
  if (spec.has(path) && spec.get(path) != null) spec.add(path, section, options);
  else if (spec.has(path)) spec.set(path, { [section]: options });
  else spec.add(["pages", page], path[2] as string, { [section]: options });
  if (where.before ?? where.after) moveBy(spec, existing, section, where);
  else {
    const footer = existing.sections.find((s) => s.kind === "footer" && !s.own);
    if (footer && !where.footer && spec.has([...path, footer.name]))
      spec.move(path, section, { before: footer.name });
  }
}

/** Places a section, written by now, where it was asked: by another among the sections as written. */
function moveBy(
  spec: YamlEditor,
  existing: PageIR,
  section: string,
  { before, after }: { before?: string | undefined; after?: string | undefined },
): void {
  const page = existing.id;
  const path = sectionsPath(existing);
  const other = before ?? after ?? "";
  // It cannot be placed by itself.
  const anchors = Object.keys((spec.get(path) ?? {}) as object).filter((name) => name !== section);
  if (!anchors.includes(other))
    throw new OperationError(
      `The ${page} page has no section named "${other}" among its sections as written${existing.sections.some((s) => s.name === other) ? " (a page kind's own part is placed with moveSection first)" : ""}.`,
      {
        hint: nearOrNames(other, anchors, `sections of ${page} to place it by`),
        plain: plainMissingIn(page, "section", other, anchors),
      },
    );
  spec.move(path, section, before ? { before } : { after: other });
}

/** A chart's measure, as a tile and a chart section take it. */
const CHART_MEASURES = ["count", "sum", "average"] as const;

export const addChartSection: Operation<{
  page: string;
  section: string;
  measure: (typeof CHART_MEASURES)[number];
  of: string;
  by: string;
  period?: string;
  view?: string;
  series?: string;
  where?: Record<string, string | boolean | string[]>;
  before?: string;
  after?: string;
}> = {
  name: "addChartSection",
  summary:
    "Add a chart to a page of sections or a landing page (docs/design/dashboard-and-section-charts.md): a count, sum or average by a date or a choice, drawn as bars unless view says otherwise. Its title goes in smithable.content.yml.",
  sets: ["landing", "sections"].flatMap((under) => [
    `smithable.yml:pages.*.${under}.*.chart`,
    ...[...CHART_MEASURES, "where"].map((k) => `smithable.yml:pages.*.${under}.*.chart.${k}`),
  ]),
  schema: {
    type: "object",
    required: ["page", "section", "measure", "of", "by"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. report." }),
      section: { type: "string", description: "The section's name, e.g. intake." },
      measure: { type: "string", enum: [...CHART_MEASURES] },
      of: {
        type: "string",
        description:
          'A model to count ("Sample"), or a number field to sum or average ("Sample.volume").',
      },
      by: {
        type: "string",
        description:
          "A date field (a bar or point per period), a choice field, or a reference's choice field like customer.segment.",
      },
      period: {
        type: "string",
        enum: ["week", "month", "quarter", "year"],
        description: "For a date by: the span of each bar; month unless said.",
      },
      view: {
        type: "string",
        enum: ["bar", "line", "pie", "donut", "groupedBar", "stackedBar"],
        description:
          "How the chart is drawn: bar (unsaid), line over a date, pie or donut over a choice (count or sum), groupedBar or stackedBar split by series.",
      },
      series: {
        type: "string",
        description:
          "With groupedBar or stackedBar: a choice field of the model itself, five values at most, that splits each bar (none is no series).",
      },
      where: {
        type: "object",
        description: 'Only records with these values, e.g. { "status": "sent" }.',
      },
      before: { type: "string", description: "Place it above this section." },
      after: { type: "string", description: "Place it below this section." },
    },
  },
  positional: ["page", "section", "measure", "of"],
  describe: ({ page, section, measure, of, by }) =>
    `Add chart ${section} (${measure} of ${of} by ${by}) to ${page}`,
  destructive: () => false,
  apply(
    { spec },
    { page, section, measure, of, by, period, view, series, where, before, after },
    ir,
  ) {
    const existing = ir.pages.find((p) => p.id === page);
    if (!existing) throw noSuch("page", page, ir);
    if (existing.sections.some((s) => s.name === section))
      throw takenIn(
        page,
        "section",
        section,
        `The ${page} page already has a section named "${section}".`,
      );
    if (before && after)
      throw new OperationError("A section goes above one (before) or below one (after), not both.");
    const chart = {
      [measure]: of,
      by,
      ...(period ? { period } : {}),
      ...(view && view !== "bar" ? { view } : {}),
      ...(series && series !== "none" ? { series } : {}),
      ...(where && Object.keys(where).length ? { where: conditionArgs(where) } : {}),
    };
    // What the chart can draw is the reader's to say: a refused chart leaves nothing written.
    placeSection(spec, existing, section, { chart }, { before, after });
    return [];
  },
};

export const removeSection: Operation<{ page: string; section: string }> = {
  name: "removeSection",
  sets: ["smithable.yml:pages.*.landing.*", "smithable.yml:pages.*.sections.*"],
  summary:
    "Remove a section from a page, with its texts. A page kind's own part (a crud page's list) stays.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: refTo({ ref: "section", page: "page", label: "Section" }),
    },
  },
  positional: ["page", "section"],
  describe: ({ page, section }) => `Remove the ${section} section from the ${page} page`,
  destructive: () => false,
  apply({ spec }, { page, section }, ir) {
    const existing = ir.pages.find((p) => p.id === page);
    const found = existing?.sections.find((s) => s.name === section);
    if (!existing || !found) throw noSection(page, section, ir);
    if (isOwnSection(found))
      throw new OperationError(
        `The ${section} section is the ${page} page's own, as a ${existing.pattern.kind} page; remove the page or change its kind instead.`,
      );
    if (
      (existing.pattern.kind === "landing" || existing.pattern.kind === "sections") &&
      partSections(existing).length === 1
    )
      throw new OperationError(
        `A ${existing.pattern.kind === "landing" ? "landing page" : "page of sections"} needs at least one section.`,
      );
    // The last part taken away takes the empty "sections" with it; a landing keeps its map.
    spec.removeAndPrune(
      [...sectionsPath(existing), section],
      existing.pattern.kind === "landing" ? 3 : 2,
    );
    return [{ kind: "remove-section", page, section }];
  },
};

/** Operations of the landing pattern. */
export const moveSection: Operation<{
  page: string;
  section: string;
  before?: string;
  after?: string;
}> = {
  name: "moveSection",
  summary:
    "Move a page's section above another (before: that section) or below one (after: that section), one of the two: sections show in the order written. A page kind's own part moves once its name is among the sections.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: refTo({ ref: "section", page: "page", label: "Section" }),
      before: refTo(
        { ref: "section", page: "page", label: "Above" },
        { description: "The section it goes above (one of before and after)." },
      ),
      after: refTo(
        { ref: "section", page: "page", label: "Below" },
        { description: "The section it goes below (one of before and after)." },
      ),
    },
  },
  positional: ["page", "section"],
  describe: ({ page, section, before, after }) =>
    `Move the ${section} section of the ${page} page ${before ? `above ${before}` : `below ${after}`}`,
  destructive: () => false,
  apply({ spec }, { page, section, before, after }, ir) {
    const existing = ir.pages.find((p) => p.id === page);
    // The sections as written: a page kind's own part is among them only when placed by name.
    let written = existing ? spec.get(sectionsPath(existing)) : undefined;
    // The page kind's own part is placed by writing its name among the sections, first.
    const own = existing?.sections.find((s) => s.own);
    if (existing && own && (section === own.name || before === own.name || after === own.name)) {
      const has = written && typeof written === "object" && own.name in (written as object);
      if (!has) {
        const path = sectionsPath(existing);
        const rest =
          written && typeof written === "object" ? (written as Record<string, unknown>) : {};
        if (spec.has(path)) spec.set(path, { [own.name]: null, ...rest } as YamlValue);
        else spec.add(["pages", page], path[2] as string, { [own.name]: null });
        written = spec.get(path);
      }
    }
    const names = written && typeof written === "object" ? Object.keys(written as object) : [];
    if (!existing || !names.includes(section)) throw noSection(page, section, ir);
    if ((before ? 1 : 0) + (after ? 1 : 0) !== 1)
      throw new OperationError(
        "Say which section it goes above (before) or below (after), one of them.",
      );
    const other = (before ?? after) as string;
    if (!names.includes(other)) throw noSection(page, other, ir);
    if (other === section) throw new OperationError("A section cannot be moved beside itself.");
    spec.move(sectionsPath(existing), section, before ? { before } : { after: other });
    return [];
  },
};

/** The options only a records section takes. */
const RECORDS_OPTIONS = ["view", "starts", "search", "filters", "where", "limit"];
/** The options that say what a section is; a change of kind writes its own. */
const KIND_OPTIONS = ["records", "calculator", "custom", "text", ...KINDS];

export const changeSectionKind: Operation<{
  page: string;
  section: string;
  kind: string;
  records?: string;
  custom?: string;
  calculator?: Record<string, FieldArg>;
}> = {
  name: "changeSectionKind",
  summary:
    "Make a section another kind, keeping its name, its place and what the new kind also has (its options and texts); the rest goes, and the result says what. records needs --records <Model>, custom --custom <Component>, calculator its fields.",
  sets: ["smithable.yml:pages.*.landing.*", "smithable.yml:pages.*.sections.*"],
  schema: {
    type: "object",
    required: ["page", "section", "kind"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: refTo({ ref: "section", page: "page", label: "Section" }),
      kind: {
        type: "string",
        enum: [...KINDS, "records", "text", "custom", "calculator"],
        description: "The new kind.",
      },
      records: refTo(
        { ref: "model", label: "Records of" },
        { description: "For records: the model whose records it shows." },
      ),
      custom: { type: "string", description: "For custom: its component, e.g. RepaymentChart." },
      calculator: {
        type: "object",
        additionalProperties: FIELD_ARG,
        description:
          'For calculator: its fields, e.g. { "price": "money = 300000", "monthly": { "type": "money", "formula": "price / 12" } }.',
      },
    },
  },
  positional: ["page", "section", "kind"],
  describe: ({ page, section, kind }) => `Make the ${section} section of ${page} a ${kind} section`,
  // What the new kind does not have goes: its options, texts or items.
  destructive: () => true,
  apply({ spec, content }, { page, section, kind, records, custom, calculator }, ir) {
    const existing = ir.pages.find((p) => p.id === page);
    const found = existing?.sections.find((s) => s.name === section);
    if (!existing || !found) throw noSection(page, section, ir);
    if (isOwnSection(found))
      throw new OperationError(
        `The ${section} section is the ${page} page's own, as a ${existing.pattern.kind} page; it has no other kind.`,
      );
    const at = [...sectionsPath(existing), section];
    const options = (spec.get(at) ?? {}) as Record<string, YamlValue>;
    const was = found.kind;
    if (was === kind)
      throw new OperationError(`The ${section} section is a ${kind} section already.`);
    if ((kind === "records") !== (records !== undefined))
      throw new OperationError("--records goes with the records kind, and it needs it.");
    if ((kind === "custom") !== (custom !== undefined))
      throw new OperationError("--custom goes with the custom kind, and it needs it.");
    if ((kind === "calculator") !== (calculator !== undefined))
      throw new OperationError("--calculator goes with the calculator kind, and it needs it.");
    if (custom) componentName(custom);
    if (calculator) for (const [f, value] of Object.entries(calculator)) checkFieldArg(f, value);
    if (
      (KINDS as readonly string[]).includes(section) &&
      !(KINDS as readonly string[]).includes(kind)
    )
      throw new OperationError(
        `A section named ${section} is of that kind by its name; a ${kind} section needs another name.`,
      );
    const allows = Object.keys(LANDING_SECTIONS[kind as keyof typeof LANDING_SECTIONS] ?? {});
    const takes = kind === "records" ? [...allows, ...RECORDS_OPTIONS] : allows;
    const dropped: string[] = [];
    const kept: Record<string, YamlValue> = {};
    for (const [key, value] of Object.entries(options)) {
      if (KIND_OPTIONS.includes(key)) {
        // The old kind's own part goes with it: say so when it held something.
        if (key === "calculator") dropped.push("its calculator fields");
        else if (key === "records") dropped.push(`its records of ${value}`);
        else if (key === "custom") dropped.push(`its component ${value}`);
        continue;
      }
      if (takes.includes(key)) kept[key] = value;
      else dropped.push(key);
    }
    const defining: Record<string, YamlValue> =
      kind === "records"
        ? { records: records as string }
        : kind === "custom"
          ? { custom: custom as string }
          : kind === "calculator"
            ? { calculator: { fields: calculator as Record<string, YamlValue> } }
            : kind === "text"
              ? { text: null }
              : kind === section
                ? {}
                : { [kind]: null };
    const written = { ...defining, ...kept };
    spec.set(at, Object.keys(written).length ? written : null);
    // Its texts: those the new kind also has stay.
    const textsAt = ["pages", page, section];
    const texts = content.has(textsAt) ? content.get(textsAt) : undefined;
    if (texts && typeof texts === "object") {
      const after = sectionTextKeys(kind);
      // Items stay when every one of them has only texts the new kind's items have.
      const items = (texts as Record<string, YamlValue>).items;
      const itemsFit =
        after?.items !== undefined &&
        Array.isArray(items) &&
        items.every(
          (item) =>
            item !== null &&
            typeof item === "object" &&
            Object.keys(item).every((k) => after.items?.includes(k)),
        );
      for (const key of Object.keys(texts as object)) {
        const keeps =
          after?.texts.includes(key) ||
          (key === "items" && itemsFit) ||
          (key === "image" && after?.image) ||
          (key === "fields" && after?.fields) ||
          (key === "tiles" && kind === "hero");
        if (!keeps) {
          content.remove([...textsAt, key]);
          dropped.push(key === "items" ? "its items" : `its ${key} text`);
        }
      }
      if (!Object.keys((content.get(textsAt) ?? {}) as object).length)
        content.removeAndPrune(textsAt, 1);
    }
    return dropped.length ? [{ note: `it no longer has ${dropped.join(", ")}` }] : [];
  },
};
