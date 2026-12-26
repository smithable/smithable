import {
  type AuthIR,
  SCALAR_TYPES,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import bookingSpec from "../../../../examples/booking/smithable.yml?raw";
import crmAuth from "../../../../examples/crm/smithable.auth.yml?raw";
import crmSpec from "../../../../examples/crm/smithable.yml?raw";
import { mapOf } from "./data-map";
import { KINDS } from "./field-kinds";

const ir = validateSpec({ path: "smithable.yml", text: crmSpec }).ir as SpecIR;
const auth = validateAuth({ path: "smithable.auth.yml", text: crmAuth }, ir).auth as AuthIR;

test("the CRM's map: its kinds of record and the people, references and ownership as arrows", () => {
  const { nodes, edges } = mapOf(ir, auth, true);
  expect(nodes.map((n) => n.id)).toEqual(["Customer", "Order", "FollowUp", "User"]);
  // An order refers to its customer; a list is the other side of that arrow, not one of its own.
  expect(edges).toContainEqual(
    expect.objectContaining({ source: "Order", target: "Customer", kind: "reference" }),
  );
  expect(edges.filter((e) => e.source === "Customer" && e.target === "Order")).toEqual([]);
  // The account manager owns the customer (ownedBy); an order is whoever made it.
  expect(edges).toContainEqual({
    id: "Customer.accountManager",
    source: "Customer",
    target: "User",
    label: "accountManager (owns it)",
    kind: "owner",
    relation: "many to one",
    ends: ["*", "0..1"],
  });
  // How they relate, with the list on the other side.
  expect(edges.find((e) => e.id === "Order.customer")).toMatchObject({
    relation: "many to one",
    list: "Customer.orders",
    label: "customer · Customer.orders",
    ends: ["*", "1"],
  });
  // An order is whoever made it: said in its box, not by an arrow to the people.
  expect(nodes.find((n) => n.id === "Order")?.madeBy).toBe(true);
  expect(nodes.find((n) => n.id === "Customer")?.madeBy).toBeUndefined();
  expect(edges.filter((e) => e.target === "User").map((e) => e.id)).toEqual([
    "Customer.accountManager",
  ]);
  // Each field is listed with what it holds.
  expect(nodes[0]?.fields).toContainEqual({
    id: "accountManager",
    name: "accountManager",
    holds: "→ User",
  });
});

test("without sign-in a record is not its maker's: only ownedBy says whose it is", () => {
  const { nodes, edges } = mapOf(ir, undefined, true);
  expect(edges.filter((e) => e.kind === "owner").map((e) => e.id)).toEqual([
    "Customer.accountManager",
  ]);
  expect(nodes.some((n) => n.madeBy)).toBe(false);
  expect(nodes.map((n) => n.id)).toContain("User");
});

test("a kind no arrow reaches says where its records come from and where they show (A 164)", () => {
  const booking = validateSpec({ path: "smithable.yml", text: bookingSpec }).ir as SpecIR;
  const { nodes } = mapOf(booking, undefined, true);
  // A post is written on its page and shown on the blog and the home page's news; a message
  // comes from the home page's contact form.
  expect(Object.fromEntries(nodes.filter((n) => n.alone).map((n) => [n.id, n.alone]))).toEqual({
    Post: { from: ["the posts page"], shown: ["home", "blog", "admin"], actions: ["publish"] },
    Message: {
      from: ["the contact form on home", "the messages page"],
      shown: ["admin"],
      actions: [],
    },
  });
  expect(nodes.find((n) => n.id === "Session")?.alone).toBeUndefined();
});

test("outside Code mode the boxes and arrows say names as words and what a field holds as the field form does", () => {
  const desk = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  TeamMember:\n    fields:\n      fullName: string!\n      daysLeft: int\n      timeOff: TimeOff[]\n  TimeOff:\n    fields:\n      teamMember: TeamMember!\n      startsAt: datetime!\n  LostItem:\n    fields:\n      foundAt: date\npages:\n  lost-items:\n    crud: LostItem\n",
  });
  expect(desk.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const { nodes, edges } = mapOf(desk.ir as SpecIR, undefined, false);
  // The ids stay the files': a click opens the part by them, and moved boxes keep their places.
  expect(nodes.map((n) => [n.id, n.title])).toEqual([
    ["TeamMember", "Team member"],
    ["TimeOff", "Time off"],
    ["LostItem", "Lost item"],
  ]);
  expect(nodes[0]?.fields).toEqual([
    { id: "fullName", name: "Full name", holds: "Text" },
    { id: "daysLeft", name: "Days left", holds: "Whole number" },
    { id: "timeOff", name: "Time off", holds: "Time off list" },
  ]);
  expect(nodes[1]?.fields).toEqual([
    { id: "teamMember", name: "Team member", holds: "→ Team member" },
    { id: "startsAt", name: "Starts at", holds: "Date and time" },
  ]);
  expect(nodes[2]?.alone?.from).toEqual(["the Lost items page"]);
  expect(edges.map((e) => e.label)).toEqual(["Team member · Time off of Team member"]);
});

test("the field form has a name for every kind of value", () => {
  const named = new Set(KINDS.map(([kind]) => kind));
  expect(SCALAR_TYPES.filter((t) => !named.has(t))).toEqual([]);
});

test("two fields that read as the same words are two rows, each by its own name", () => {
  const site = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Shop:\n    fields:\n      siteUrl: url\n      siteURL: url\n",
  });
  expect(site.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(mapOf(site.ir as SpecIR, undefined, false).nodes[0]?.fields).toEqual([
    { id: "siteUrl", name: "Site url", holds: "Web address" },
    { id: "siteURL", name: "Site url", holds: "Web address" },
  ]);
});
