// The crud pattern's operations (../page-operations.ts): a list page added, and its search,
// filters, sorting, export, import, favourites, own records, contact and document.
import type { YamlValue } from "../../edit.js";
import type { DocumentIR } from "../../ir.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../../operation.js";
import { pageModel } from "../../patterns.js";
import { DOCUMENT_BLOCKS, documentSchema } from "../document.js";
import { filterThrough, filterValueProblem } from "../list-keys.js";
import { NAME_PATTERN, nameRule } from "../names.js";
import { addToMainMenu } from "./shared.js";

const addPage: Operation<{ page: string; model: string; route?: string }> = {
  name: "addPage",
  summary:
    "Add a page that lists, shows, creates, edits and deletes a model, and add it to the main menu.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.route", "smithable.yml:pages.*.crud"],
  schema: {
    type: "object",
    required: ["page", "model"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. invoices." },
      model: refTo({ ref: "model", label: "Kind of record" }),
      route: { type: "string", description: "Defaults to / plus the page name." },
    },
  },
  positional: ["page", "model", "route"],
  describe: ({ page, model }) => `Add page ${page} for ${model}`,
  destructive: () => false,
  apply({ spec }, { page, model, route }, ir) {
    if (!NAME_PATTERN.test(page)) {
      throw new OperationError(nameRule("page", page));
    }
    if (ir.pages.some((p) => p.id === page))
      throw new OperationError(`Page "${page}" already exists.`);
    if (!ir.models.some((m) => m.name === model)) {
      // "crud=Thing", as smithable.yml writes the page: the operation takes the name alone.
      const alone = /^\w+\s*[=:]\s*(\w+)$/.exec(model)?.[1];
      const meant = ir.models.some((m) => m.name === alone);
      throw new OperationError(
        `There is no model named "${model}".${meant ? ` Give its name alone: ${alone}.` : ""}`,
      );
    }
    spec.add(["pages"], page, route ? { route, crud: model } : { crud: model });
    addToMainMenu(spec, page);
    return [];
  },
};

const setSearch: Operation<{ page: string; fields?: string[] }> = {
  name: "setSearch",
  sets: ["smithable.yml:pages.*.search", "smithable.yml:pages.*.search.*"],
  summary: "Let a page's list be searched by these fields, or remove the search (no fields).",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      fields: refTo(
        { ref: "field", page: "page", label: "Search by" },
        { description: "Text, email, phone, web address or choice fields of the page's model." },
        true,
      ),
    },
  },
  positional: ["page", "...fields"],
  describe: ({ page, fields }) =>
    fields?.length ? `Search ${page} by ${fields.join(", ")}` : `Remove the search from ${page}`,
  destructive: () => false,
  apply({ spec }, { page, fields = [] }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    const path = ["pages", page, "search"];
    spec.put(path, fields.length ? fields : undefined);
    return [];
  },
};

/** An operation like setSearch for one of a list's other field lists (filters, sortable). */
function listKeyOperation(
  key: "filters" | "sortable",
  summary: string,
  label: string,
  description: string,
  describe: (page: string, fields: string[]) => string,
): Operation<{ page: string; fields?: string[] }> {
  return {
    name: key === "filters" ? "setFilters" : "setSortable",
    sets: [`smithable.yml:pages.*.${key}`, `smithable.yml:pages.*.${key}.*`],
    summary,
    schema: {
      type: "object",
      required: ["page"],
      additionalProperties: false,
      properties: {
        page: refTo({ ref: "page", label: "Page" }),
        fields: refTo({ ref: "field", page: "page", label }, { description }, true),
      },
    },
    positional: ["page", "...fields"],
    describe: ({ page, fields }) => describe(page, fields ?? []),
    destructive: () => false,
    apply(editors, { page, fields = [] }, ir) {
      const { spec } = editors;
      if (!ir.pages.some((p) => p.id === page))
        throw new OperationError(`There is no page named "${page}".`);
      const path = ["pages", page, key];
      spec.put(path, fields.length ? fields : undefined);
      if (key === "filters") {
        // A filter that goes takes its default and its place among those shown first with it.
        const defaults = ["pages", page, "defaultFilter"];
        for (const name of Object.keys(
          spec.has(defaults) ? (spec.get(defaults) as Record<string, unknown>) : {},
        ))
          if (!fields.includes(name)) spec.removeAndPrune([...defaults, name], 3);
        const shown = ["pages", page, "filters", "shown"];
        const ux = editors.ux;
        if (ux?.has(shown)) {
          const kept = (ux.get(shown) as string[]).filter((name) => fields.includes(name));
          if (kept.length) ux.set(shown, kept);
          else ux.removeAndPrune(shown, 0);
        }
      }
      return [];
    },
  };
}

const setFilters = listKeyOperation(
  "filters",
  "Let a page's list be filtered by these fields (choices, references, numbers, dates, yes/no), or remove the filters (no fields).",
  "Filter by",
  "Choice, reference, number, amount, date or yes/no fields of the page's model.",
  (page, fields) =>
    fields.length ? `Filter ${page} by ${fields.join(", ")}` : `Remove the filters from ${page}`,
);

const setSortable = listKeyOperation(
  "sortable",
  "Let a page's list be sorted by these fields from a Sort by control, or remove the choice (no fields).",
  "Sort by",
  "Stored fields of the page's model with an order: not pictures or long text.",
  (page, fields) =>
    fields.length ? `Sort ${page} by ${fields.join(", ")}` : `Remove the sort choice from ${page}`,
);

const setDefaultFilter: Operation<{ page: string; field: string; value: string }> = {
  name: "setDefaultFilter",
  sets: ["smithable.yml:pages.*.defaultFilter", "smithable.yml:pages.*.defaultFilter.*"],
  summary:
    'What a page\'s list is filtered by until the viewer chooses: a filter and its value, as the address carries it (startsAt upcoming; status "open,pending"); "none" takes the default away.',
  schema: {
    type: "object",
    required: ["page", "field", "value"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      field: refTo(
        { ref: "field", page: "page", label: "Filter" },
        { description: "One of the page's filters." },
      ),
      value: {
        type: "string",
        description:
          'A date filter: upcoming, past, today, thisWeek, thisMonth or a range (2026-01-01..); a number: a range (10..500); a choice: its values, comma-separated; yes/no: true or false; owner: mine; a person: me or none. "none" removes the default.',
      },
    },
  },
  positional: ["page", "field", "value"],
  describe: ({ page, field, value }) =>
    value === "none"
      ? `Open ${page} without a default ${field} filter`
      : `Open ${page} filtered by ${field}: ${value}`,
  destructive: () => false,
  apply({ spec }, { page, field, value }, ir) {
    const p = ir.pages.find((x) => x.id === page);
    if (!p) throw new OperationError(`There is no page named "${page}".`);
    const path = ["pages", page, "defaultFilter", field];
    if (value === "none") {
      if (spec.has(path)) spec.removeAndPrune(path, 3);
      return [];
    }
    if (!p.filters?.includes(field))
      throw new OperationError(
        `"${field}" is not among the filters of ${page}${p.filters?.length ? ` (${p.filters.join(", ")})` : ""}; add it with setFilters first.`,
      );
    const model = ir.models.find((m) => m.name === pageModel(p));
    const problem = model ? filterValueProblem(model, field, value.trim(), ir.models) : undefined;
    if (problem) throw new OperationError(problem);
    // Several values are a list for a choice or a person; a range keeps its decimal comma.
    const away = model && field.includes(".") ? filterThrough(model, field, ir.models) : undefined;
    const f = away && "field" in away ? away.field : model?.fields.find((x) => x.name === field);
    const listed =
      f?.type.kind === "choice" || (f?.type.kind === "relation" && f.type.model === "User");
    const parts = listed ? value.split(",").map((v) => v.trim()) : [value.trim()];
    const written: YamlValue =
      parts.length > 1 ? parts : value === "true" ? true : value === "false" ? false : value.trim();
    spec.put(path, written);
    return [];
  },
};

const setExport: Operation<{ page: string; offered: "on" | "off" }> = {
  name: "setExport",
  sets: ["smithable.yml:pages.*.export"],
  summary:
    "Offer Export CSV on a list page shown as a table (on, as it does unless it says otherwise) or not (off). A list shown as cards never offers it.",
  schema: {
    type: "object",
    required: ["page", "offered"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      offered: {
        type: "string",
        enum: ["on", "off"],
        description:
          "on: the list offers Export CSV while it is shown as a table; off: no button, for anyone. Who may read the records does not change.",
      },
    },
  },
  positional: ["page", "offered"],
  describe: ({ page, offered }) =>
    offered === "off" ? `Offer no Export CSV on ${page}` : `Offer Export CSV on ${page}`,
  destructive: () => false,
  apply({ spec, ux }, { page, offered }, ir) {
    const p = ir.pages.find((x) => x.id === page);
    if (!p) throw new OperationError(`There is no page named "${page}".`);
    if (p.pattern.kind !== "crud") throw new OperationError(`${page} is not a list page.`);
    const path = ["pages", page, "export"];
    if (offered === "on") {
      if (spec.has(path)) spec.remove(path);
    } else if (!spec.has(path)) spec.add(["pages", page], "export", false);
    return offered === "on" && ux.get(["pages", page, "table", "view"]) === "cards"
      ? [{ note: "it is shown as cards, so the button comes only once it is shown as a table" }]
      : [];
  },
};

const setImport: Operation<{ page: string; offered: "on" | "off" | "rule" }> = {
  name: "setImport",
  sets: ["smithable.yml:pages.*.import"],
  summary:
    "Offer Import from a file on a list page to everyone who may add a record (on), to nobody (off), or by rule (rule: the roles that may add one and see everyone's records in the list).",
  schema: {
    type: "object",
    required: ["page", "offered"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      offered: {
        type: "string",
        enum: ["on", "off", "rule"],
        description:
          "on: everyone who may add a record; off: nobody; rule: the roles that may add one and see everyone's records in the list.",
      },
    },
  },
  positional: ["page", "offered"],
  describe: ({ page, offered }) =>
    offered === "rule"
      ? `Offer Import on ${page} by rule`
      : offered === "off"
        ? `Offer no Import on ${page}`
        : `Offer Import on ${page} to everyone who may add a record`,
  destructive: () => false,
  apply({ spec }, { page, offered }, ir) {
    const p = ir.pages.find((x) => x.id === page);
    if (!p) throw new OperationError(`There is no page named "${page}".`);
    if (p.pattern.kind !== "crud") throw new OperationError(`${page} is not a list page.`);
    const path = ["pages", page, "import"];
    if (spec.has(path)) spec.remove(path);
    if (offered !== "rule") spec.add(["pages", page], "import", offered === "on");
    return [];
  },
};

const setFavorites: Operation<{ page: string; mode?: "on" | "only" | "off" }> = {
  name: "setFavorites",
  sets: ["smithable.yml:pages.*.favorites"],
  summary:
    "Let people save a page's records (a heart on each, and a Saved view), list only the viewer's saved ones (only), or remove favorites (off).",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      mode: {
        type: "string",
        enum: ["on", "only", "off"],
        description:
          "on: a heart and a Saved view (default); only: the viewer's saved records; off: none.",
      },
    },
  },
  positional: ["page", "mode"],
  describe: ({ page, mode = "on" }) =>
    mode === "off"
      ? `Remove favorites from ${page}`
      : mode === "only"
        ? `Make ${page} list the viewer's saved records`
        : `Let people save records on ${page}`,
  destructive: () => false,
  apply({ spec }, { page, mode = "on" }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    const path = ["pages", page, "favorites"];
    if (mode === "off") {
      if (spec.has(path)) spec.remove(path);
      return [];
    }
    const value = mode === "only" ? "only" : true;
    spec.put(path, value);
    return [];
  },
};

const setMine: Operation<{ page: string; mode?: "on" | "off" }> = {
  name: "setMine",
  sets: ["smithable.yml:pages.*.mine"],
  summary:
    "Make a page list only the viewer's own records (my items, my orders), or every record again (off).",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      mode: { type: "string", enum: ["on", "off"], description: "on (default) or off." },
    },
  },
  positional: ["page", "mode"],
  describe: ({ page, mode = "on" }) =>
    mode === "off"
      ? `Make ${page} list every record again`
      : `Make ${page} list only the viewer's own records`,
  destructive: () => false,
  apply({ spec }, { page, mode = "on" }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    const path = ["pages", page, "mine"];
    spec.put(path, mode === "off" ? undefined : true);
    return [];
  },
};

const setContact: Operation<{ page: string; to?: string; keep?: string }> = {
  name: "setContact",
  sets: [
    "smithable.yml:pages.*.contact",
    "smithable.yml:pages.*.contact.to",
    "smithable.yml:pages.*.contact.keep",
  ],
  summary:
    "Give a page's record page a contact block that mails the record's owner (or the user a field names), optionally keeping a copy in a model; with keep alone it only keeps the message, for an outgoing entry to tell; with neither it is removed.",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      to: refTo(
        { ref: "field", page: "page", label: "Mail to" },
        { description: "owner, or a user field of the page's model, e.g. seller." },
      ),
      keep: refTo(
        { ref: "model", label: "Keep a copy in" },
        { description: "A model of its own for messages, with no links to other records." },
      ),
    },
  },
  positional: ["page", "to"],
  describe: ({ page, to, keep }) =>
    to
      ? `Let people contact the ${to} of a record on ${page}${keep ? `, keeping each message in ${keep}` : ""}`
      : keep
        ? `Let people write about a record on ${page}, keeping each message in ${keep}`
        : `Remove the contact block from ${page}`,
  destructive: () => false,
  apply({ spec }, { page, to, keep }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    const path = ["pages", page, "contact"];
    if (!to && !keep) {
      if (spec.has(path)) spec.remove(path);
      return [];
    }
    spec.put(path, keep ? { ...(to ? { to } : {}), keep } : to);
    return [];
  },
};

type DocumentArgs = Omit<DocumentIR, "show"> & { page: string; show?: string[] };

const setDocument: Operation<DocumentArgs> = {
  name: "setDocument",
  sets: ["smithable.yml:pages.*.document", "smithable.yml:pages.*.document.**"],
  summary:
    "Make a list page's record printable as a document (an invoice, a quote, a receipt): the blocks it prints and the fields each names; without show it removes the document.",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      ...documentSchema.properties,
      show: {
        ...documentSchema.properties.show,
        description: "The record's fields; none removes the document.",
      },
    },
  },
  positional: ["page"],
  describe: ({ page, show }) =>
    show?.length ? `Print ${page}'s records as a document` : `Remove the document from ${page}`,
  destructive: () => false,
  apply({ spec }, { page, ...doc }, ir) {
    const p = ir.pages.find((x) => x.id === page);
    if (!p) throw new OperationError(`There is no page named "${page}".`);
    if (p.pattern.kind !== "crud") throw new OperationError(`${page} is not a list page.`);
    const path = ["pages", page, "document"];
    if (!doc.show?.length) {
      if (spec.has(path)) spec.remove(path);
      return [];
    }
    const value = Object.fromEntries(
      DOCUMENT_BLOCKS.flatMap((block) => (doc[block] === undefined ? [] : [[block, doc[block]]])),
    ) as YamlValue;
    spec.put(path, value);
    return [];
  },
};

/** Operations of the crud pattern. */
export const crudOperations: AnyOperation[] = [
  addPage,
  setSearch,
  setFilters,
  setDefaultFilter,
  setSortable,
  setFavorites,
  setExport,
  setImport,
  setContact,
  setDocument,
  setMine,
];
