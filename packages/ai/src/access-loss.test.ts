// What a plan takes away (T3269): a role's, each person's own and visitors' access, compared by
// rule; never excused by the request's words, and a model renamed in the plan is compared with what
// it was.
import { applyOperations } from "@smithable/core";
import { expect, test } from "vitest";
import { lostAccess } from "./access-loss.js";

const spec = Object.values(
  import.meta.glob("../../../examples/crm/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;
const auth = Object.values(
  import.meta.glob("../../../examples/crm/smithable.auth.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;
const files = (ops: { op: string; args: Record<string, unknown> }[]) => {
  const result = applyOperations({ spec, auth }, ops);
  if (!result.ok) throw new Error(result.message);
  return result.files;
};

test("visitors losing a public read is a loss, whatever the request says", () => {
  const before = files([{ op: "setPublic", args: { pages: [], read: ["Customer"] } }]);
  const after = files([{ op: "setPublic", args: { pages: [], read: [] } }]);
  for (const request of ["add a phone number to customers", "hide customers from the navigation"])
    expect(lostAccess(before, after, request)).toEqual([
      "visitors can no longer read Customer records",
    ]);
});

test("a model renamed and then narrowed is compared with what it was", () => {
  const rename = { op: "renameModel", args: { from: "Customer", to: "Client" } };
  const narrow = {
    op: "grant",
    args: { role: "sales", what: "create", names: ["Order", "FollowUp"] },
  };
  expect(
    lostAccess({ spec, auth }, files([rename, narrow]), "rename customers to clients", [
      rename,
      narrow,
    ]),
  ).toEqual(["sales can no longer create Client (was Customer) records"]);
  // Renamed alone: nothing lost.
  expect(
    lostAccess({ spec, auth }, files([rename]), "rename customers to clients", [rename]),
  ).toEqual([]);
});

test("a name renamed away and used again names a new model, with nothing lost", () => {
  const plan = [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "addModel", args: { model: "Customer", fields: { name: "string" } } },
  ];
  expect(lostAccess({ spec, auth }, files(plan), "rename customers, add a new kind", plan)).toEqual(
    [],
  );
});

test("a new model under a reused name, renamed again, stays new", () => {
  const plan = [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "addModel", args: { model: "Customer", fields: { name: "string" } } },
    { op: "renameModel", args: { from: "Customer", to: "Prospect" } },
  ];
  expect(lostAccess({ spec, auth }, files(plan), "rename, add, rename", plan)).toEqual([]);
});

test("a model given another's name is named with what it was, so a yes to one is no yes to the other", () => {
  // The first plan takes sales' create of Customer; the next gives FollowUp the name Customer and
  // takes that instead: the two losses read differently.
  const first = {
    op: "grant",
    args: { role: "sales", what: "create", names: ["Order", "FollowUp"] },
  };
  expect(lostAccess({ spec, auth }, files([first]), "", [first])).toEqual([
    "sales can no longer create Customer records",
  ]);
  const plan = [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "renameModel", args: { from: "FollowUp", to: "Customer" } },
    { op: "grant", args: { role: "sales", what: "create", names: ["Order", "Client"] } },
  ];
  expect(lostAccess({ spec, auth }, files(plan), "", plan)).toEqual([
    "sales can no longer create Customer (was FollowUp) records",
  ]);
});

test("a role's read given to everyone instead is no loss for that role", () => {
  // Each person's own records, and sales reads every Order by its read grant.
  const before = files([
    { op: "setDefaultAccess", args: { access: "private" } },
    { op: "grant", args: { role: "sales", what: "read", names: ["Order"] } },
  ]);
  const opened = [
    { op: "grant", args: { role: "sales", what: "read", names: [] } },
    { op: "setPublic", args: { pages: [], read: ["Order"] } },
  ];
  const after = applyOperations(before, opened);
  if (!after.ok) throw new Error(after.message);
  expect(lostAccess(before, after.files, "", opened)).toEqual([]);
  // Taken away without opening it: a loss.
  const taken = [opened[0] as (typeof opened)[number]];
  const closed = applyOperations(before, taken);
  if (!closed.ok) throw new Error(closed.message);
  expect(lostAccess(before, closed.files, "", taken)).toEqual([
    "sales can no longer read Order records other than their own",
  ]);
});

test("a public read withdrawn names each role left without it, so two plans read differently", () => {
  // Each person's own records; everyone reads Customer only because it is public.
  const before = files([
    { op: "setDefaultAccess", args: { access: "private" } },
    { op: "setPublic", args: { pages: [], read: ["Customer"] } },
  ]);
  const plan = (ops: { op: string; args: Record<string, unknown> }[]) => {
    const after = applyOperations(before, ops);
    if (!after.ok) throw new Error(after.message);
    return lostAccess(before, after.files, "", ops);
  };
  const closed = { op: "setPublic", args: { pages: [], read: [] } };
  // Sales keeps it by a grant: only visitors lose it.
  expect(
    plan([closed, { op: "grant", args: { role: "sales", what: "read", names: ["Customer"] } }]),
  ).toEqual(["visitors can no longer read Customer records"]);
  // Without the grant sales is named too: the earlier yes does not fit.
  expect(plan([closed])).toEqual([
    "visitors can no longer read Customer records",
    "sales can no longer read Customer records other than their own",
  ]);
});
