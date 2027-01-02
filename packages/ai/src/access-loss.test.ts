// What a plan takes away (T3269): a role's, each person's own and visitors' access, compared by
// rule; never excused by the request's words, and a model renamed in the plan is compared with what
// it was.
import { applyOperations } from "@smithable/core";
import { expect, test } from "vitest";
import { lostAccess, lostByOpening } from "./access-loss.js";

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

test("visitors losing a public read is a loss", () => {
  const before = files([{ op: "setPublic", args: { pages: [], read: ["Customer"] } }]);
  const after = files([{ op: "setPublic", args: { pages: [], read: [] } }]);
  expect(lostAccess(before, after)).toEqual(["visitors can no longer read Customer records"]);
});

test("a model renamed and then narrowed is compared with what it was", () => {
  const rename = { op: "renameModel", args: { from: "Customer", to: "Client" } };
  const narrow = {
    op: "grant",
    args: { role: "sales", what: "create", names: ["Order", "FollowUp"] },
  };
  expect(lostAccess({ spec, auth }, files([rename, narrow]), [], [rename, narrow])).toEqual([
    "sales can no longer create Client (was Customer) records",
  ]);
  // Renamed alone: nothing lost.
  expect(lostAccess({ spec, auth }, files([rename]), [], [rename])).toEqual([]);
});

test("a name renamed away and used again names a new model, with nothing lost", () => {
  const plan = [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "addModel", args: { model: "Customer", fields: { name: "string" } } },
  ];
  expect(lostAccess({ spec, auth }, files(plan), [], plan)).toEqual([]);
});

test("a new model under a reused name, renamed again, stays new", () => {
  const plan = [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "addModel", args: { model: "Customer", fields: { name: "string" } } },
    { op: "renameModel", args: { from: "Customer", to: "Prospect" } },
  ];
  expect(lostAccess({ spec, auth }, files(plan), [], plan)).toEqual([]);
});

test("a model given another's name is named with what it was, so a yes to one is no yes to the other", () => {
  // The first plan takes sales' create of Customer; the next gives FollowUp the name Customer and
  // takes that instead: the two losses read differently.
  const first = {
    op: "grant",
    args: { role: "sales", what: "create", names: ["Order", "FollowUp"] },
  };
  expect(lostAccess({ spec, auth }, files([first]), [], [first])).toEqual([
    "sales can no longer create Customer records",
  ]);
  const plan = [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "renameModel", args: { from: "FollowUp", to: "Customer" } },
    { op: "grant", args: { role: "sales", what: "create", names: ["Order", "Client"] } },
  ];
  expect(lostAccess({ spec, auth }, files(plan), [], plan)).toEqual([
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
  expect(lostAccess(before, after.files, [], opened)).toEqual([]);
  // Taken away without opening it: a loss.
  const taken = [opened[0] as (typeof opened)[number]];
  const closed = applyOperations(before, taken);
  if (!closed.ok) throw new Error(closed.message);
  expect(lostAccess(before, closed.files, [], taken)).toEqual([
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
    return lostAccess(before, after.files, [], ops);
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

test("only visitors' sight of the records a shop is now closed by is a loss the plan needs", () => {
  const [kiosk, kioskAuth] = ["smithable", "smithable.auth"].map(
    (name) =>
      Object.entries(
        import.meta.glob("../../../examples/kiosk/smithable*.yml", {
          query: "?raw",
          import: "default",
          eager: true,
        }),
      ).find(([path]) => path.endsWith(`/${name}.yml`))?.[1] as string,
  );
  const after = { spec: kiosk as string, auth: kioskAuth as string };
  const unconnected = { ...after, spec: after.spec.replace("      opening: Opening\n", "") };
  const opened = applyOperations(unconnected, [
    { op: "setDefaultAccess", args: { access: "private" } },
    { op: "setPublic", args: { read: ["Opening"] } },
    { op: "setRoles", args: { roles: { staff: "", guest: "" }, defaultRole: "guest" } },
    { op: "grant", args: { role: "staff", what: "read", names: ["Opening"] } },
  ]);
  if (!opened.ok) throw new Error(opened.message);
  const before = opened.files;
  const visitors = "visitors can no longer read Opening records";
  // A guest read them only as every visitor did.
  const guest = "guest can no longer read Opening records other than their own";
  expect(lostByOpening(before, after, [visitors])).toBe(true);
  expect(lostByOpening(before, after, [visitors, guest])).toBe(true);
  for (const lines of [
    [],
    [visitors, "staff can no longer read Opening records"],
    [visitors, "guest can no longer write Opening records"],
    ["visitors can no longer create Opening records"],
    ["visitors can no longer read Order records"],
  ])
    expect(lostByOpening(before, after, lines)).toBe(false);
  // A role by that name may have lost a right of its own.
  const role = applyOperations(before, [
    {
      op: "setRoles",
      args: { roles: { staff: "", guest: "", visitors: "" }, defaultRole: "guest" },
    },
    { op: "grant", args: { role: "visitors", what: "read", names: ["Opening"] } },
  ]);
  if (!role.ok) throw new Error(role.message);
  expect(lostByOpening(role.files, after, [visitors])).toBe(false);
  // Connected before the plan: nothing in it needs the loss.
  expect(lostByOpening(after, after, [visitors])).toBe(false);
});
