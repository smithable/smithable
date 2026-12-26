// The ux file's form operations (../ux-operations.ts): a form's field order, controls, groups and
// columns, and where a calculator's results sit.

import { type Operation, OperationError, refTo } from "../../operation.js";
import { noSuch } from "../../plain.js";
import { CONTROLS } from "../../ux.js";
import { pageNamed } from "./shared.js";

export const setFieldOrder: Operation<{ page: string; fields?: string[] }> = {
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
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    editors.ux.put(["pages", page, "form", "fieldOrder"], fields?.length ? fields : undefined, {
      prune: 0,
    });
    return [];
  },
};

export const setControl: Operation<{ page: string; field: string; control: string }> = {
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

export const setFormSections: Operation<{ page: string; sections?: string[] }> = {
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

export const setFormColumns: Operation<{ page: string; columns: number }> = {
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

export const setResults: Operation<{ page: string; results: "beside" | "below" }> = {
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
