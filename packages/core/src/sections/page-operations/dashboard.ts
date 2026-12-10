// The dashboard's operations (../page-operations.ts): its period and its tiles.
import { conditionArgs } from "../../condition.js";
import type { YamlValue } from "../../edit.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../../operation.js";
import { FIELD_NAME_PATTERN, NAME_PATTERN, nameRule } from "../names.js";
import { addToMainMenu } from "./shared.js";

const setPeriod: Operation<{
  page: string;
  field?: string;
  byModel?: Record<string, string>;
}> = {
  name: "setPeriod",
  sets: ["smithable.yml:pages.*.period", "smithable.yml:pages.*.period.*"],
  summary:
    "Give a dashboard a period: the date field its tiles are scoped by, with chips on the page (none takes it away).",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      field: { type: "string", description: "A date field every tile's model has, or none." },
      byModel: {
        type: "object",
        additionalProperties: { type: "string" },
        description:
          "A date field per model, when they differ: { Invoice: issuedOn, Payment: paidOn }.",
      },
    },
  },
  positional: ["page", "field"],
  describe: ({ page, field, byModel }) =>
    field === "none"
      ? `Take the period from ${page}`
      : `Scope ${page} by ${
          byModel
            ? Object.entries(byModel)
                .map(([m, f]) => `${m}.${f}`)
                .join(", ")
            : field
        }`,
  destructive: () => false,
  apply({ spec }, { page, field, byModel }, ir) {
    const p = ir.pages.find((x) => x.id === page);
    if (!p) throw new OperationError(`There is no page named "${page}".`);
    if (p.pattern.kind !== "dashboard") throw new OperationError(`${page} is not a dashboard.`);
    const path = ["pages", page, "period"];
    if (field === "none") {
      if (spec.has(path)) spec.remove(path);
      return [];
    }
    const written: YamlValue | undefined = byModel ?? field;
    if (written === undefined) throw new OperationError("Say a date field, or one per model.");
    spec.put(path, written);
    return [];
  },
};

const addTile: Operation<{
  page: string;
  tile: string;
  measure: "count" | "sum" | "average" | "list" | "query" | "activity";
  of: string;
  where?: Record<string, string | boolean | string[]>;
  by?: string;
  period?: string;
  limit?: number;
  when?: string;
  within?: string;
}> = {
  name: "addTile",
  summary:
    "Add a tile to a dashboard page (created, and added to the main menu, when it does not exist): a count, sum or average of records, a list of the latest ones or of what is due (when, within), a custom query's records, or the app's latest changes (activity of changes).",
  sets: [
    "smithable.yml:pages.*.dashboard",
    "smithable.yml:pages.*.dashboard.*",
    "smithable.yml:pages.*.dashboard.*.count",
    "smithable.yml:pages.*.dashboard.*.sum",
    "smithable.yml:pages.*.dashboard.*.average",
    "smithable.yml:pages.*.dashboard.*.list",
    "smithable.yml:pages.*.dashboard.*.query",
    "smithable.yml:pages.*.dashboard.*.where",
    "smithable.yml:pages.*.dashboard.*.by",
    "smithable.yml:pages.*.dashboard.*.period",
    "smithable.yml:pages.*.dashboard.*.limit",
    "smithable.yml:pages.*.dashboard.*.activity",
    "smithable.yml:pages.*.dashboard.*.when",
    "smithable.yml:pages.*.dashboard.*.within",
  ],
  schema: {
    type: "object",
    required: ["page", "tile", "measure", "of"],
    additionalProperties: false,
    properties: {
      page: refTo(
        { ref: "page", label: "Page" },
        { description: "The dashboard page, e.g. overview." },
      ),
      tile: {
        type: "string",
        pattern: FIELD_NAME_PATTERN.source,
        description: "The tile's name, camelCase, e.g. outstanding.",
      },
      measure: { type: "string", enum: ["count", "sum", "average", "list", "query", "activity"] },
      of: {
        type: "string",
        description:
          'A model for count and list ("Invoice"), a number field for sum and average ("Invoice.total"), a query name for query, changes for activity.',
      },
      where: {
        type: "object",
        description:
          'Only records with these values, e.g. { "status": "sent" } or { "status": "sent | overdue" }.',
      },
      by: {
        type: "string",
        description:
          "A date field (one bar per period), a choice field, or a reference's choice field like customer.segment (one bar per value).",
      },
      period: {
        type: "string",
        enum: ["week", "month", "quarter", "year"],
        description: "For a date by: the span of each bar; month unless said.",
      },
      limit: {
        type: "integer",
        minimum: 1,
        description: "For a list, query or activity: how many records.",
      },
      when: {
        type: "string",
        description:
          "For a list: a date or date-time field; the list holds what falls due before the end of within, the overdue first.",
      },
      within: {
        type: "string",
        pattern: "^[1-9]\\d* (days?|weeks?)$",
        description: "With when: how far ahead, e.g. 2 weeks; 7 days unsaid.",
      },
    },
  },
  positional: ["page", "tile", "measure", "of"],
  describe: ({ page, tile, measure, of }) =>
    `Add tile ${tile} (${measure} of ${of}) to ${page === "dashboard" ? "the dashboard" : `the ${page} dashboard`}`,
  destructive: () => false,
  apply({ spec }, { page, tile, measure, of, where, by, period, limit, when, within }, ir) {
    if (measure === "activity" && of !== "changes")
      throw new OperationError('An activity tile shows the app\'s changes: "activity changes".');
    if (measure === "activity" && ((where && Object.keys(where).length) || by || when))
      throw new OperationError("An activity tile takes no where, by or when.");
    if (when && measure !== "list") throw new OperationError('"--when" goes with a list.');
    if (within && !when) throw new OperationError('"--within" goes with "--when".');
    if (period && !by) throw new OperationError('"--period" goes with "--by" a date field.');
    if (period && by) {
      const model = ir.models.find((m) => m.name === of.split(".")[0]);
      const field = model?.fields.find((f) => f.name === by.split(".")[0]);
      if (by.includes(".") || field?.type.kind === "choice")
        throw new OperationError('"--period" goes with "--by" a date field, not a choice.');
    }
    const value = {
      [measure]: of,
      ...(where && Object.keys(where).length ? { where: conditionArgs(where) } : {}),
      ...(by ? { by } : {}),
      ...(period ? { period } : {}),
      ...(limit ? { limit } : {}),
      ...(when ? { when } : {}),
      ...(within ? { within } : {}),
    };
    if (!FIELD_NAME_PATTERN.test(tile)) throw new OperationError(nameRule("tile", tile));
    const existing = ir.pages.find((p) => p.id === page);
    if (!existing) {
      if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
      spec.add(["pages"], page, { dashboard: { [tile]: value } });
      addToMainMenu(spec, page);
    } else if (existing.pattern.kind !== "dashboard") {
      throw new OperationError(
        `Page "${page}" is a ${existing.pattern.kind} page, not a dashboard.`,
      );
    } else if (existing.pattern.items.some((i) => i.name === tile)) {
      throw new OperationError(`The ${page} dashboard already has a tile named "${tile}".`);
    } else {
      spec.add(["pages", page, "dashboard"], tile, value);
    }
    return [];
  },
};

/** Operations of the dashboard pattern. */
export const dashboardOperations: AnyOperation[] = [addTile, setPeriod];
