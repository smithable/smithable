import { operationsFor, type SpecIR, validateSpec } from "@smithable/core";
import { describe, expect, test } from "vitest";
import { elsewhere, targetsOf } from "./elsewhere.js";

const spec = Object.values(
  import.meta.glob("../../../examples/crm/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;

describe("targetsOf", () => {
  test("names the models, fields and pages an operation's arguments name", () => {
    expect(targetsOf({ model: "Project", field: "year" })).toEqual([
      "model:Project",
      "field:Project.year",
    ]);
    expect(targetsOf({ path: ["pages", "home", "hero", "title"], text: "Hi" })).toEqual([
      "page:home",
    ]);
    expect(targetsOf({ pages: ["home", "projects"] })).toEqual(["page:home", "page:projects"]);
    expect(targetsOf({ theme: "warm" })).toEqual([]);
  });
});

describe("elsewhere", () => {
  const due = { concepts: ["model:FollowUp", "field:FollowUp.dueOn", "page:followUps"] };

  test("a plan only on a part the request does not name is held back", () => {
    const why = elsewhere(ir, due, [
      { op: "setSearch", args: { page: "orders", fields: ["number"] } },
    ]);
    expect(why?.reason).toBe(
      "The change I found is to the page orders, not to what you asked about (FollowUp, FollowUp's dueOn, the page followUps), so I'm not offering it. Ask again, naming the part to change.",
    );
  });

  test("a plan with one step on a named part passes", () => {
    expect(
      elsewhere(ir, due, [
        { op: "setIcon", args: { page: "orders" } },
        { op: "setLabel", args: { model: "FollowUp", field: "dueOn" } },
      ]),
    ).toBeUndefined();
  });

  test("a part the request's parts work with counts as named", () => {
    expect(
      elsewhere(ir, { concepts: ["field:FollowUp.dueOn"], near: ["page:start"] }, [
        { op: "setIcon", args: { page: "start" } },
      ]),
    ).toBeUndefined();
  });

  test("a page counts as the records it shows: a follow-up's plan on the page passes", () => {
    // "make it searchable by customer" after a request about orders.
    const followUp = { concepts: ["model:Customer", "field:Order.customer"] };
    expect(
      elsewhere(ir, followUp, [
        { op: "setSearch", args: { page: "orders", fields: ["customer"] } },
      ]),
    ).toBeUndefined();
  });

  test.each([
    ["setSearch", { fields: ["customer"] }],
    ["setSort", { field: "customer" }],
    ["setSortable", { fields: ["customer"] }],
    ["setColumns", { columns: ["customer"] }],
    ["setFilters", { fields: ["customer"] }],
    ["setDefaultFilter", { field: "customer", value: "1" }],
    ["setFiltersShown", { fields: ["customer"] }],
  ])("%s is an operation, and counts its page as the records it shows", (op, args) => {
    expect(operationsFor().map((o) => o.name)).toContain(op);
    const asked = { concepts: ["field:Order.customer"] };
    expect(elsewhere(ir, asked, [{ op, args: { page: "orders", ...args } }])).toBeUndefined();
  });

  test("a step on how a page looks does not count as the records it shows", () => {
    // The start page is a dashboard that shows customers, orders and follow-ups.
    const asked = { concepts: ["model:Order", "field:Order.customer"] };
    const icon = { op: "setIcon", args: { page: "start", icon: "house" } };
    expect(elsewhere(ir, asked, [icon])?.problem).toContain("the plan changes the page start");
    // Each step is judged by itself: one on another page's records does not carry the icon's page.
    const search = { op: "setSearch", args: { page: "customers", fields: ["name"] } };
    expect(elsewhere(ir, asked, [icon, search])).toBeDefined();
  });

  test("where the rule cannot tell, the plan passes", () => {
    // A request that found no part (a follow-up like "make it required").
    expect(
      elsewhere(ir, { concepts: [] }, [{ op: "setIcon", args: { page: "orders" } }]),
    ).toBeUndefined();
    // A step that makes something new, or names no record, field or page.
    expect(elsewhere(ir, due, [{ op: "addModel", args: { model: "Invoice" } }])).toBeUndefined();
    expect(elsewhere(ir, due, [{ op: "setTheme", args: { theme: "warm" } }])).toBeUndefined();
  });
});
