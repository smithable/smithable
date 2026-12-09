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
  expect(merge).toContain("vendorData.checkUpdate(tx, viewer, kept.id, values as never, kept");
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
