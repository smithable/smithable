import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import crmAuth from "../../../../examples/crm/smithable.auth.yml?raw";
import crmSpec from "../../../../examples/crm/smithable.yml?raw";
import { mapOf } from "./data-map";
import { dataMermaid, navMermaid } from "./mermaid";
import { navOf } from "./nav-map";
import { subjectsOf } from "./WhyAccess";

const ir = validateSpec({ path: "smithable.yml", text: crmSpec }).ir as SpecIR;
const auth = validateAuth({ path: "smithable.auth.yml", text: crmAuth }, ir).auth as AuthIR;

test("the CRM's navigation as a role and as a visitor: what opens and what reads, as core says", () => {
  const sales = navOf(ir, auth, "sales", true);
  expect(sales.menus).toEqual(["main"]);
  expect(sales.pages).toEqual([
    {
      id: "customers",
      title: "customers",
      menu: 0,
      open: "allowed",
      model: "Customer",
      read: "allowed",
    },
    {
      id: "orders",
      title: "orders",
      menu: 0,
      open: "allowed",
      model: "Order",
      read: "allowed",
    },
    {
      id: "followUps",
      title: "followUps",
      menu: 0,
      open: "allowed",
      model: "FollowUp",
      read: "allowed",
    },
    // The team page is the administrators'.
    { id: "team", title: "team", menu: 0, open: "denied" },
    { id: "start", title: "start", menu: 0, open: "allowed" },
    { id: "privacy", title: "privacy", open: "allowed" },
  ]);
  expect(navOf(ir, auth, undefined, true).pages.every((p) => p.open === "denied")).toBe(true);
});

test("the maps as Mermaid: the same boxes and arrows, ids Mermaid takes", () => {
  const nav = navMermaid(navOf(ir, auth, "sales", true), "sales");
  expect(nav).toContain('app(("The app, as sales"))');
  expect(nav).toContain('p_team["team<br/>opens: no"]');
  expect(nav).toContain("menu_0 --> p_customers");
  const data = dataMermaid(mapOf(ir, auth, true));
  expect(data).toContain("m_Order -->|");
  // Whose a record is: a dashed arrow.
  expect(data).toMatch(/m_Customer -\.->\|"accountManager \(owns it\)/);
});

test("a reference unique on its own is one to one", () => {
  const one = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Person:\n    fields:\n      name: string!\n  Badge:\n    fields:\n      person: Person! unique\n",
  }).ir as SpecIR;
  expect(mapOf(one, undefined, true).edges[0]).toMatchObject({
    source: "Badge",
    relation: "one to one",
  });
});

test("outside Code mode the pages, their kinds of record and Why?'s choices read as words", () => {
  const nav = navOf(ir, auth, "sales", false);
  expect(nav.menus).toEqual(["Main"]);
  expect(nav.pages.find((p) => p.id === "followUps")).toMatchObject({
    title: "Follow ups",
    model: "Follow up",
  });
  const choices = subjectsOf(ir, false);
  const chosen = (key: string) => choices.find((s) => s.key === key);
  expect(chosen("page:followUps")?.label).toBe("the Follow ups page");
  expect(chosen("model:FollowUp")?.label).toBe("Follow up records");
  expect(chosen("action:scheduleFollowUps")?.label).toBe("the action Schedule follow ups");
  // What is asked about stays the files' own, so the answer is the same.
  expect(choices.map(({ label: _, ...s }) => s)).toEqual(
    subjectsOf(ir, true).map(({ label: _, ...s }) => s),
  );
});

test("two names that read as the same words stay two: each page under its own menu", () => {
  const twice = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Note:\n    fields:\n      title: string!\n      day: date!\nnavigation:\n  helpFaq: [notes]\n  helpFAQ: [plan]\npages:\n  notes:\n    crud: Note\n  plan:\n    calendar: Note\n",
  });
  expect(twice.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const nav = navOf(twice.ir as SpecIR, undefined, undefined, false);
  expect(nav.menus).toEqual(["Help faq", "Help faq"]);
  expect(nav.pages.map((p) => [p.id, p.menu])).toEqual([
    ["notes", 0],
    ["plan", 1],
  ]);
  expect(navMermaid(nav, "everyone")).toContain("menu_1 --> p_plan");
});
