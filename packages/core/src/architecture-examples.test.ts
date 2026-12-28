import { expect, test } from "vitest";
import architecture from "../../../docs/ARCHITECTURE.md?raw";
import { validateAuth } from "./auth.js";
import { validateContent } from "./content.js";
import { validateContext } from "./context-file.js";
import { validateSpec } from "./spec.js";
import { validateUx } from "./ux.js";

// Every whole file ARCHITECTURE.md shows reads as it stands, as the spec reference's examples do
// (spec-examples.test.ts): it is what a new contributor or a model reads first.
const examples = [...architecture.matchAll(/^```yaml[^\n]*\n([\s\S]*?)^```/gm)]
  .map(([, text = ""]) => ({ kind: /^(smithable\w*):/m.exec(text)?.[1] ?? "", text }))
  .filter(({ kind }) => kind);

// The names the companion examples use, which are of several apps.
const APP = `smithable: 0.1
app: { name: Examples, currency: EUR }
models:
  Customer: { fields: { name: string!, email: email, phone: phone, segment: smb | enterprise, creditLimit: money, accountManager: User } }
  Order: { fields: { number: string!, status: open | shipped | cancelled } }
  Product: { fields: { name: string! } }
  Post: { fields: { title: string!, status: draft | published } }
  ContactMessage: { fields: { message: text! } }
  ClassType: { fields: { name: string!, level: beginner | allLevels } }
  Booking: { fields: { name: string!, status: confirmed | cancelled } }
actions:
  cancelBooking: { on: Booking, set: { status: cancelled }, confirm: true }
pages:
  customers: { crud: Customer }
  home: { route: /, landing: { hero: } }
`;

test("the examples of ARCHITECTURE.md are read by their parsers", () => {
  const { ir } = validateSpec({ path: "smithable.yml", text: APP });
  if (!ir) throw new Error("the app the examples are read against is not valid");
  const read: Record<string, (text: string) => { severity: string; message: string }[]> = {
    smithable: (text) => validateSpec({ path: "smithable.yml", text }).diagnostics,
    smithableAuth: (text) => validateAuth({ path: "smithable.auth.yml", text }, ir).diagnostics,
    smithableUx: (text) => validateUx({ path: "smithable.ux.yml", text }, ir).diagnostics,
    smithableContent: (text) =>
      validateContent({ path: "smithable.content.yml", text }, ir).diagnostics,
    smithableContext: (text) => validateContext({ path: "smithable.context.yml", text }),
  };
  expect(examples.map(({ kind }) => kind).sort()).toEqual(Object.keys(read).sort());
  const refused = examples.flatMap(({ kind, text }) =>
    (read[kind]?.(text) ?? [])
      .filter((d) => d.severity === "error")
      .map((d) => `${kind}: ${d.message}`),
  );
  expect(refused).toEqual([]);
});
