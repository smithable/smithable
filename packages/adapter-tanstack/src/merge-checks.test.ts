import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A merge writes the kept record as an ordinary change does, and its preview shows what get()
// shows; a rejected file stays while anything else still holds it.
const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Market }
models:
  Vendor:
    fields: { name: string!, logo: picture, brochure: file }
    review: [logo]
  Order:
    fields: { vendor: Vendor! }
actions:
  mergeVendors:
    merge: Vendor
pages:
  vendors: { crud: Vendor, actions: [mergeVendors] }
  orders: { crud: Order }
  moderation: { review: all }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles:\n  admin: all\n  member: { pages: all, create: all }\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (end: string) => files.find((f) => f.path.endsWith(end))?.content ?? "";

test("the merge writes the kept record through checkUpdate and queues a new reviewed file", () => {
  const merge = file("merge-vendors.server.ts");
  // Its file check sees every merged record's files: a logo taken from the other needs no receipt (T2863).
  expect(merge).toContain(
    "vendorData.checkUpdate(tx, viewer, kept.id, values as never, ({ ...kept, logo: raw.flatMap((r) => r.logo ?? []), brochure: raw.flatMap((r) => r.brochure ?? []) } as never)",
  );
  expect(merge).toContain(".set(checked as Partial<Raw>)");
  expect(merge).toContain("vendorData.queueReviews(tx, viewer, kept.id, kept, after);");
  expect(merge).not.toContain(".set(values as Partial<Raw>)");
  expect(file("generated/vendor.server.ts")).toContain(
    "  queueReviews(tx: Tx, viewer: Viewer | null, id: number",
  );
});

test("the merge's preview returns the records as get() shows them, never the stored rows", () => {
  const merge = file("merge-vendors.server.ts");
  expect(merge).not.toContain("records: raw");
  expect(merge).toContain("records: rows as unknown as Raw[]");
});

test("a rejected file stays while another field, record or upload holds it", () => {
  const review = file("src/generated/review.server.ts");
  expect(review).toContain("usedElsewhere: (file, id, field) => {");
  expect(review).toContain('{ "logo": schema.vendors.logo, "brochure": schema.vendors.brochure }');
  expect(review).toContain("keepsUpload(file) ||");
  expect(review).toContain("model.usedElsewhere(row.file, row.recordId, row.field)");
});

test("a rule that names a computed field reads it in a merge as get() shows the kept record", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Deals }
models:
  Deal:
    fields:
      name: string!
      amount: money
      big: { type: bool, formula: amount > 1000 }
      reason: { type: string, required: { big: true } }
actions:
  mergeDeals:
    merge: Deal
pages:
  deals: { crud: Deal, actions: [mergeDeals] }
`,
  });
  expect(spec.diagnostics.map((d) => d.message)).toEqual([]);
  const dealsAuth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles:\n  admin: all\n  member: { pages: all, create: all }\n",
    },
    spec.ir as SpecIR,
  ).auth as AuthIR;
  const out = generateApp(spec.ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth: dealsAuth,
    content: emptyContent(),
  });
  const merge = out.find((f) => f.path.endsWith("merge-deals.server.ts"))?.content ?? "";
  expect(merge).toContain(
    "dealData.checkUpdate(tx, viewer, kept.id, values as never, kept, rows[0] as Record<string, unknown>",
  );
  expect(merge).not.toContain("values as never, kept, {}");
});

test("a merge checks the kept record when it clears a reference a state may require", () => {
  const joined = (parent: string) => {
    const cases = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Cases }
models:
  Case:
    fields:
      name: string!
      state: { type: open | linked, default: open }
      parent: ${parent}
actions:
  join: { merge: Case }
pages:
  cases: { crud: Case, actions: [join] }
`,
    }).ir as SpecIR;
    return (
      generateApp(cases, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find((f) =>
        f.path.endsWith("actions/join.server.ts"),
      )?.content ?? ""
    );
  };
  const check = 'if (fits({ state: "linked" }, now)) throw new BadInput(w.requiredNow("Parent"));';
  expect(joined("{ type: Case, required: { state: linked } }")).toContain(check);
  expect(joined("Case")).not.toContain(check);
});
