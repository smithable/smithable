// The ux file's list operations (../ux-operations.ts): a list page's mark, row actions, columns,
// totals, second lines, view and order.

import { type Operation, OperationError, refTo } from "../../operation.js";
import { pageModel } from "../../patterns.js";
import { noField, noSuch } from "../../plain.js";
import { UX_CAPABILITIES } from "../../ux-capabilities.js";
import { pageNamed } from "./shared.js";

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
export const setRowActions: Operation<{ page: string; actions: "below" | "menu" | "inherit" }> = {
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

export const setColumns: Operation<{ page: string; columns?: string[] }> = {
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
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    editors.ux.put(["pages", page, "table", "columns"], columns?.length ? columns : undefined, {
      prune: 0,
    });
    return [];
  },
};

export const setPhoneCards: Operation<{
  page: string;
  fields?: string[];
  inheritFields?: boolean;
  mark?: "initials" | "picture" | "none" | "inherit";
}> = {
  name: "setPhoneCards",
  summary:
    "Choose list card fields in order or a record mark on narrow screens. An empty field list leaves the title alone; inheritFields restores automatic fields. For the mark, none hides it and inherit uses the wide list's mark.",
  sets: ["smithable.ux.yml:pages.*.table.phone.**"],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      fields: refTo({ ref: "field", page: "page", label: "Phone fields" }, {}, true),
      inheritFields: {
        type: "boolean",
        description: "Return to the list's automatic card fields.",
      },
      mark: {
        enum: [...UX_CAPABILITIES.mark.values, "inherit"],
        description: "initials, picture, none or inherit.",
      },
    },
  },
  positional: ["page"],
  describe: ({ page }) => `Change the phone cards on ${page}`,
  destructive: () => false,
  apply({ ux }, { page, fields, inheritFields, mark }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    if (!found) throw noSuch("page", page, ir);
    if (found.pattern.kind !== "crud") throw new OperationError(`${page} has no list of records.`);
    if (inheritFields && fields) throw new OperationError("Choose phone fields or inherit them.");
    const path = ["pages", page, "table", "phone"];
    if (fields || inheritFields)
      ux.put([...path, "fields"], fields && [...new Set(fields)], { prune: 0 });
    if (mark !== undefined)
      ux.put([...path, "mark"], mark === "inherit" ? undefined : mark, { prune: 0 });
    return [];
  },
};

/** The field types a totals row adds up. */
const NUMBERS = ["int", "decimal", "money"];

export const setTotals: Operation<{ page: string; totals?: string[] }> = {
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
    if (!found) throw noSuch("page", page, ir);
    const model = ir.models.find((m) => m.name === pageModel(found));
    for (const name of totals ?? []) {
      const field = model?.fields.find((f) => f.name === name);
      if (!field) throw noField(model?.name ?? page, name, ir);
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

export const setBelow: Operation<{ page: string; column: string; field: string }> = {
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
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    editors.ux.put(
      ["pages", page, "table", "below", column],
      field === "none" ? undefined : field,
      { prune: 0 },
    );
    return [];
  },
};

export const setView: Operation<{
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

export const setCardText: Operation<{ page: string; field?: string; noText?: boolean }> = {
  name: "setCardText",
  sets: ["smithable.ux.yml:pages.*.table.text"],
  summary:
    "Choose the long text each card of a page's list says under its title, or --no-text for none. With neither, the model's first required long text. A phone shows a table as cards too.",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      field: refTo({ ref: "field", page: "page", label: "Text" }),
      noText: { type: "boolean", description: "Cards without a text." },
    },
  },
  positional: ["page", "field"],
  describe: ({ page, field, noText }) =>
    noText
      ? `Show no text under the titles on the cards of ${page}`
      : field === undefined
        ? `Show the first required long text on the cards of ${page}`
        : `Show ${field} under the titles on the cards of ${page}`,
  destructive: () => false,
  apply(editors, { page, field, noText }, ir) {
    pageNamed(ir, page);
    if (field !== undefined && noText)
      throw new OperationError("Give a text field or no text, not both.");
    editors.ux.put(["pages", page, "table", "text"], noText ? false : field, { prune: 0 });
    return [];
  },
};

export const setSort: Operation<{ page: string; field: string }> = {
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

export { setTableMark };
