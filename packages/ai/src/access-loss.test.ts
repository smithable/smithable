// What a plan takes away from visitors (T3269): a public read gone is a loss like a role's, unless
// the request makes those records private.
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

test("visitors losing a public read is a loss, unless the request makes those records private", () => {
  const before = files([{ op: "setPublic", args: { pages: [], read: ["Customer"] } }]);
  const after = files([{ op: "setPublic", args: { pages: [], read: [] } }]);
  expect(lostAccess(before, after, "add a phone number to customers")).toContain(
    "visitors can no longer read Customer records",
  );
  expect(lostAccess(before, after, "make customers private")).toEqual([]);
  // The private word on something else: still a loss.
  expect(lostAccess(before, after, "keep customers public and hide the signup button")).toContain(
    "visitors can no longer read Customer records",
  );
});
