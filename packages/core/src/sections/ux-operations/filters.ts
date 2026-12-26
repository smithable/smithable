// The ux file's filter operations (../ux-operations.ts): which of a page's filters show, how they
// look, and how a filter on a reference is picked.

import type { SpecIR } from "../../ir.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { pageModel } from "../../patterns.js";
import { plainMissingIn } from "../../plain.js";
import { notPickable } from "../../ux.js";
import { UX_CAPABILITIES } from "../../ux-capabilities.js";
import { pageNamed } from "./shared.js";

export const setFiltersShown: Operation<{ page: string; fields?: string[] }> = {
  name: "setFiltersShown",
  sets: ["smithable.ux.yml:pages.*.filters.shown", "smithable.ux.yml:pages.*.filters.shown.*"],
  summary:
    "Which of a page's filters show when the list is first reached; the rest wait behind the filter icon (no fields: every filter shows).",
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
        { plain: plainMissingIn(page, "filter", wrong, offered) },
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
export const setFiltersLook: Operation<{ page: string; look: "default" | "chips" | "inherit" }> = {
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
          { plain: plainMissingIn(page, "filter", filter, offered) },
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

export { setFilterPick };
