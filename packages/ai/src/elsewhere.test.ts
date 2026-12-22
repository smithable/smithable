import { type SpecIR, validateSpec } from "@smithable/core";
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
    const why = elsewhere(ir, due, [{ args: { page: "orders", fields: ["number"] } }]);
    expect(why?.reason).toBe(
      "The change I found is to the page orders, not to what you asked about (FollowUp, FollowUp's dueOn, the page followUps), so I'm not offering it. Ask again, naming the part to change.",
    );
  });

  test("a plan with one step on a named part passes", () => {
    expect(
      elsewhere(ir, due, [
        { args: { page: "orders" } },
        { args: { model: "FollowUp", field: "dueOn" } },
      ]),
    ).toBeUndefined();
  });

  test("a part the request's parts work with counts as named", () => {
    expect(
      elsewhere(ir, { concepts: ["field:FollowUp.dueOn"], near: ["page:start"] }, [
        { args: { page: "start" } },
      ]),
    ).toBeUndefined();
  });

  test("a page counts as the records it shows: a follow-up's plan on the page passes", () => {
    // "make it searchable by customer" after a request about orders.
    const followUp = { concepts: ["model:Customer", "field:Order.customer"] };
    expect(
      elsewhere(ir, followUp, [{ args: { page: "orders", fields: ["customer"] } }]),
    ).toBeUndefined();
  });

  test("where the rule cannot tell, the plan passes", () => {
    // A request that found no part (a follow-up like "make it required").
    expect(elsewhere(ir, { concepts: [] }, [{ args: { page: "orders" } }])).toBeUndefined();
    // A step that makes something new, or names no record, field or page.
    expect(elsewhere(ir, due, [{ args: { model: "Invoice" } }])).toBeUndefined();
    expect(elsewhere(ir, due, [{ args: { theme: "warm" } }])).toBeUndefined();
  });
});
