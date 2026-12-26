// The ux file's calendar operations (../ux-operations.ts): a calendar page's colours, view, own
// filters and places left.

import type { SpecIR } from "../../ir.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { noSuch } from "../../plain.js";
import { UX_CAPABILITIES } from "../../ux-capabilities.js";

/** A calendar's blocks coloured by a field (look-gap §4); none takes the colour away. */
export const setCalendarColor: Operation<{ page: string; field: string }> = {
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
export const setCalendarView: Operation<{
  page: string;
  view: "week" | "agenda" | "days" | "inherit";
}> = {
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
export const setCalendarFilters: Operation<{ page: string; filters?: string[] }> = {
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
export const setCalendarCapacity: Operation<{
  page: string;
  left: string;
  of?: string;
  look?: string;
}> = {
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
  if (!found) throw noSuch("page", page, ir);
  if (found.pattern.kind !== "calendar")
    throw new OperationError(`${page} is not a calendar page.`);
}
