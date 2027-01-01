import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
  validateUx,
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

test("a list offers selection for the merge grant and passes picks in click order", () => {
  const role = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
roles:
  merger: { pages: [vendors], read: [Vendor], actions: [mergeVendors] }
`,
    },
    ir,
  );
  expect(role.auth).toBeDefined();
  const app = generateApp(ir, { smithableVersion: "0.0.0", auth: role.auth as AuthIR });
  const list = app.find((f) => f.path === "src/routes/vendors/index.tsx")?.content;
  expect(list).toMatch(/const selectable = .*allows\(mergeVendors_access, viewer\)/);
  expect(list).toContain("const mergeRows = [...selected]");
  expect(list).toContain("sides={mergeRows.slice");
  const server = app.find(
    (f) => f.path === "src/generated/actions/merge-vendors.server.ts",
  )?.content;
  expect(server).toContain("check(mergeVendors_access, viewer)");
  expect(server).toContain("vendorData.get(viewer, id)");
});

test("a record page imports no name twice: a merge's choices, and those of rows edited in place", () => {
  const twice = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Places }
models:
  Place: { fields: { name: string!, within: Place } }
  Order: { fields: { name: string!, main: Place, lines: "Line[]" } }
  Line: { fields: { order: Order!, place: Place! } }
actions:
  join: { merge: Place }
pages:
  places: { crud: Place, actions: [join] }
  orders: { crud: Order }
`,
  }).ir as SpecIR;
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  orders:\n    record:\n      lists: { lines: inline }\n",
    },
    twice,
  ).ux;
  const app = generateApp(twice, { smithableVersion: "0.0.0", auth, content: emptyContent(), ux });
  for (const page of ["places", "orders"]) {
    const text = app.find((f) => f.path === `src/routes/${page}/$id.tsx`)?.content ?? "";
    const names = [...text.matchAll(/^import (?:type )?\{ (.*) \} from/gm)].flatMap((m) =>
      (m[1] as string).split(", "),
    );
    expect(names).toContain("placeFormOptions");
    if (page === "places") expect(names).toContain("placeOptions");
    expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
  }
});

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

test("a restore asks about paid records last, when a merge undone with it has moved what comes back", () => {
  const paying = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Orders, currency: EUR }
models:
  Order: { trash: true, fields: { name: string!, state: { type: open | paid, default: open }, lines: "Line[]", total: { type: money, formula: SUM(lines.price) } } }
  Line: { trash: true, fields: { name: string!, price: money!, order: Order! } }
actions:
  join: { merge: Order }
payments:
  orderPaid: { on: Order, amount: total, when: { state: open }, paid: { set: { state: paid } } }
pages:
  orders: { crud: Order, actions: [join] }
  lines: { crud: Line }
`,
  }).ir as SpecIR;
  const made = generateApp(paying, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
  }).find((f) => f.path.endsWith("/order.server.ts"))?.content;
  // What the merge itself put in the trash is asked about there too.
  expect(made).toContain("  back.push(...mine);");
  const text = made?.split("\n  restore(")[1]?.split("\n  },")[0];
  const steps = [
    'const cameBack = comesBack(tx, "Order"',
    "unmerge(tx, viewer, row.id, row.deletedAt, asked, cameBack)",
    "restoreWith(tx, viewer",
    "keepAsked(tx, viewer, [...asked, ...paidBack(tx, viewer, cameBack)])",
  ].map((step) => text?.indexOf(step) ?? -1);
  expect(steps[0]).toBeGreaterThan(0);
  expect(steps).toEqual([...steps].sort((a, b) => a - b));
});
