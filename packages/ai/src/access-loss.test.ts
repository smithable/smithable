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
    lostAccess(
      { spec, auth },
      files([rename, narrow]),
      "rename customers to clients",
      [],
      [rename, narrow],
    ),
  ).toEqual(["sales can no longer create Client records"]);
  // Renamed alone: nothing lost.
  expect(
    lostAccess({ spec, auth }, files([rename]), "rename customers to clients", [], [rename]),
  ).toEqual([]);
});

test("a name renamed away and used again names a new model, with nothing lost", () => {
  const plan = [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "addModel", args: { model: "Customer", fields: { name: "string" } } },
  ];
  expect(
    lostAccess({ spec, auth }, files(plan), "rename customers, add a new kind", [], plan),
  ).toEqual([]);
});

test("a new model under a reused name, renamed again, stays new", () => {
  const plan = [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "addModel", args: { model: "Customer", fields: { name: "string" } } },
    { op: "renameModel", args: { from: "Customer", to: "Prospect" } },
  ];
  expect(lostAccess({ spec, auth }, files(plan), "rename, add, rename", [], plan)).toEqual([]);
});
