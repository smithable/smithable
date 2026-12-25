import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";
import type { Diagnostic } from "./diagnostics.js";

const spec = `smithable: 0.1
app: { name: Bills }
models:
  Client:
    fields: { name: string!, email: email, note: string }
  Invoice:
    fields:
      number: string!
      client: Client!   # who pays
      paid: bool
  Memo:
    fields: { text: string! }
actions:
  addNote: { on: Client, set: { note: called } }
  payIt: { on: Invoice, set: { paid: true } }
pages:
  invoices: { crud: Invoice }
  clients: { crud: Client }
`;
const auth = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  sales: { pages: all, write: [Client] }
admins: [owner@acme.example]
`;
const files: ProjectFiles = { spec, auth };
const CLIENT = "  Client:\n    fields: { name: string!, email: email, note: string }\n";
const USED =
  "Client is still used by Invoice.client, the action addNote, the page clients and the role sales in smithable.auth.yml.";

const lineOf = (text: string, part: string) =>
  text.split("\n").findIndex((l) => l.includes(part)) + 1;

/** The refusal of an edit; an edit that goes through fails the test. */
function refused(given: ProjectFiles, args: Record<string, unknown>) {
  const result = applyOperation(given, "editSpec", args);
  if (result.ok) throw new Error("The edit was taken.");
  return result;
}

test("a kind taken out while it is used is refused once, with everything that uses it", () => {
  const text = spec.replace(CLIENT, "");
  const byText = refused(files, { text });
  expect(byText.message).toBe("editSpec would make smithable.yml invalid.");
  expect(byText.diagnostics).toEqual([
    {
      severity: "error",
      code: "kind-still-used",
      message: USED,
      hint: "Change or remove those first, or keep Client.",
      file: "smithable.yml",
      // Where the edited text names it first: the field's own line there.
      line: lineOf(text, "client: Client!"),
      column: 15,
      changed: true,
    },
  ]);
  // Taken out by its path, there is no text of the person's: the line is the one on disk.
  const byPath = refused(files, { path: ["models", "Client"], value: null });
  const { changed: _, ...said } = byText.diagnostics[0] as Diagnostic;
  expect(byPath.diagnostics).toEqual([{ ...said, line: lineOf(spec, "client: Client!") }]);
});

test("what the same edit takes out too is not named, and the auth file alone is", () => {
  const without = spec
    .replace(CLIENT, "")
    .replace("      client: Client!   # who pays\n", "")
    .replace("  addNote: { on: Client, set: { note: called } }\n", "")
    .replace("  clients: { crud: Client }\n", "");
  const { message, diagnostics } = refused(files, { text: without });
  expect(message).toBe("editSpec would make smithable.auth.yml invalid.");
  expect(diagnostics).toMatchObject([
    {
      message: "Client is still used by the role sales in smithable.auth.yml.",
      hint: "Change or remove that first, or keep Client.",
      file: "smithable.auth.yml",
      line: 5,
    },
  ]);
  // Named by nothing, it goes as before.
  expect(applyOperation({ spec }, "editSpec", { text: without })).toMatchObject({
    ok: true,
    destructive: true,
  });
});

test("two kinds taken out are each said; one that only the other used is not", () => {
  const { diagnostics } = refused(files, {
    text: spec.replace(/ {2}Client:[\s\S]*?(?= {2}Memo:)/, ""),
  });
  expect(diagnostics.map((d) => d.message)).toEqual([
    "Client is still used by the action addNote, the page clients and the role sales in smithable.auth.yml.",
    "Invoice is still used by the action payIt and the page invoices.",
  ]);
});

test("a problem that has nothing to do with the kind keeps its words and its line", () => {
  const text = spec
    .replace(CLIENT, "")
    .replace("invoices: { crud: Invoice }", "invoices: { crud: Invoce }");
  const { diagnostics } = refused(files, { text });
  expect(diagnostics.map((d) => d.message)).toEqual([USED, expect.stringContaining('"Invoce"')]);
  expect(diagnostics[1]?.line).toBe(text.split("\n").findIndex((l) => l.includes("Invoce")) + 1);
});

test("other refusals are as before: a mistyped kind, and an edit that cannot be read", () => {
  const mistyped = refused(files, { text: spec.replace("client: Client!", "client: Cleint!") });
  expect(mistyped.diagnostics.map((d) => d.code)).toContain("unknown-model");
  expect(mistyped.diagnostics.map((d) => d.code)).not.toContain("kind-still-used");
  for (const text of ["models: [", "smithable: 0.1\napp: { name: Bills }\nmodels: nope\n", ""])
    expect(refused(files, { text }).diagnostics.map((d) => d.code)).not.toContain(
      "kind-still-used",
    );
});
