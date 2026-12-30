// biome-ignore lint/correctness/noNodejsModules: the test runs the generated reader in Node
import { stripTypeScriptTypes } from "node:module";
import {
  type AuthIR,
  type ContentIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// The invoice as a document (docs/design/record-documents.md §4.2, §8).
const raw = import.meta.glob("../../../examples/invoicing/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const at = (file: string) => raw[`../../../examples/invoicing/${file}`] as string;

function route(spec: string | SpecIR, signIn?: AuthIR["signIn"]): string | undefined {
  const ir =
    typeof spec === "string"
      ? (validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR)
      : spec;
  const read = validateAuth({ path: "smithable.auth.yml", text: at("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const auth = signIn ? { ...read, signIn } : read;
  const content = validateContent(
    { path: "smithable.content.yml", text: at("smithable.content.yml") },
    ir,
  ).content as ContentIR;
  // The page's route and the reader it calls (the same reader a sent copy is made with).
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  const page = files.find((f) => f.path.endsWith("/invoices/$id_.document.tsx"))?.content;
  const reader = files.find((f) => f.path.endsWith("/invoice.document.server.ts"))?.content;
  return page && reader && `${page}\n${reader}`;
}

test("the document sends only its named fields, also after a column is added to a part's table", () => {
  const spec = at("smithable.yml");
  const before = route(spec);
  if (!before) throw new Error("no document route");
  expect(before).toContain(
    'lines: lines.map((line) => pick(line, ["description", "quantity", "unitPrice", "amount", "vatRate", "vatAmount"]))',
  );
  expect(before).toContain('to: to && pick(to, ["name", "address", "vatNumber"])');
  expect(before.replace(/\s/g, "")).toContain(
    'from:pick(from,["businessName","businessId","registeredOffice","address","vatNumber","iban",])',
  );
  // Each part is read by its own read rule, and private business details are the record owner's.
  expect(before).toContain("invoiceLineData.getIn(q, viewer, line.id)");
  expect(before).toContain("clientData.getIn(q, viewer, Number(toId))");
  expect(before).toContain("if (businessProfileAccess.read.owner)");
  // The owner comes from the row itself on the connection given, not from the record as the
  // reader sees it (a reader by another rule sees no owner); only a truly ownerless record (a
  // seeded sample) takes the reader's own details.
  expect(before).toContain(
    ".findFirst({ where: eq(schema.invoices.id, id), columns: { ownerId: true } })",
  );
  expect(before).toContain("if (!row) return null;\n    const owner = row.ownerId ?? viewer?.id;");
  expect(before).not.toContain("record.ownerId");
  // A total without a value refuses the document instead of printing a blank.
  expect(before.replace(/\s/g, "")).toMatch(
    /missing\(record,\[\["netTotal","[^"]+"\],\["vatTotal","[^"]+"\],\["total","[^"]+"\],?\]\)/,
  );
  expect(before).not.toContain("missing(line,");
  const added = spec
    .split("      description: string!\n      quantity: decimal! = 1\n")
    .join("      description: string!\n      internalNote: string\n      quantity: decimal! = 1\n")
    .split("      email: email!\n      address: text\n")
    .join("      email: email!\n      creditRating: string\n      address: text\n");
  expect(added).toContain("internalNote");
  expect(added).toContain("creditRating");
  expect(route(added)).toBe(before);
});

test("a record owned by an address takes the reader's own business details, never the first (T1013)", () => {
  const spec = at("smithable.yml").replace(
    "  Invoice:\n    fields:\n",
    "  Invoice:\n    ownedBy: clientEmail\n    fields:\n      clientEmail: email\n",
  );
  const doc = route(spec);
  if (!doc) throw new Error("no document route");
  expect(doc).toContain("if (businessProfileAccess.read.owner) {\n    const owner = viewer?.id;");
  expect(doc).not.toContain("columns: { ownerId: true }");
});

test("an invoice without its owner's details uses the settings page's readable record", () => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Billing }
models:
  Firm: { fields: { name: string! } }
  Invoice: { fields: { number: string! } }
pages:
  settings: { settings: Firm }
  invoices:
    crud: Invoice
    document: { from: [name], show: [number] }
`,
  });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  const { auth, diagnostics: authDiagnostics } = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: member
roles:
  admin: all
  desk: { pages: all, read: all, create: all }
  member: { pages: all, read: [Invoice], create: all }
`,
    },
    ir,
  );
  if (!auth) throw new Error(JSON.stringify(authDiagnostics));
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const source = files.find((f) => f.path === "src/generated/invoice.document.server.ts")?.content;
  if (!source) throw new Error("no document reader");
  const code = stripTypeScriptTypes(source.replace(/^import .*\n|^export /gm, ""));

  type Viewer = { id: string; role: string };
  const admin = { id: "admin", role: "admin" };
  const desk = { id: "desk", role: "desk" };
  const member = { id: "member", role: "member" };
  const owners = new Map<number, string | null>([
    [1, admin.id],
    [2, desk.id],
    [3, member.id],
    [4, null],
  ]);
  const firms = [{ id: 1, ownerId: desk.id, name: "Desk details" }];
  const readable = (viewer: Viewer) =>
    firms.filter((firm) => viewer.role !== "member" || firm.ownerId === viewer.id);
  const q = {
    query: {
      invoices: {
        findFirst: ({ where }: { where: number }) => ({
          sync: () => ({ ownerId: owners.get(where) }),
        }),
      },
      firms: {
        findFirst: ({ where }: { where: string }) => ({
          sync: () => firms.find((firm) => firm.ownerId === where),
        }),
      },
    },
  };
  const firstIn = (_q: typeof q, viewer: Viewer) => readable(viewer)[0] ?? null;
  const read = new Function(
    "schema",
    "eq",
    "invoiceData",
    "firmData",
    "firmAccess",
    "AccessDenied",
    `${code}\nreturn readInvoiceDocument;`,
  )(
    { invoices: { id: "id" }, firms: { ownerId: "ownerId" } },
    (_column: string, value: string | number) => value,
    { getIn: (_q: typeof q, _viewer: Viewer, id: number) => ({ id, number: `INV-${id}` }) },
    {
      firstIn,
      getIn: (_q: typeof q, viewer: Viewer, id: number) =>
        readable(viewer).find((firm) => firm.id === id) ?? null,
    },
    { read: { owner: true } },
    class AccessDenied extends Error {},
  ) as (q: unknown, viewer: Viewer, id: number) => unknown;

  expect(read(q, admin, 1)).toMatchObject({ from: { id: 1, name: "Desk details" } });
  expect(read(q, desk, 1)).toMatchObject({ from: { id: 1, name: "Desk details" } });
  expect(read(q, member, 3)).toEqual({ refused: "settings" });
  expect(read(q, member, 2)).toEqual({ refused: "read" });
  expect(read(q, admin, 4)).toEqual({ refused: "settings" });
  firms.push({ id: 2, ownerId: admin.id, name: "Admin details" });
  expect(read(q, desk, 1)).toMatchObject({ from: { id: 2, name: "Admin details" } });
});

test("a page without a document has no document route", () => {
  const spec = at("smithable.yml").replace(/^ {4}document:\n(?: {6}.*\n)+/m, "");
  expect(route(spec)).toBeUndefined();
});

test("a worked-out value of the one it is for is missing only when there is someone", () => {
  const spec = at("smithable.yml")
    .split("      vatNumber: string\n      invoices: Invoice[]\n")
    .join(
      '      vatNumber: string\n      tag: { type: string, formula: "CONCAT(name, vatNumber)" }\n      invoices: Invoice[]\n',
    )
    .split("show: [name, address, vatNumber] }")
    .join("show: [name, address, vatNumber, tag] }");
  expect(spec).toContain("vatNumber, tag]");
  expect(route(spec)).toMatch(/\(to \? missing\(to, \[\["tag", /);
});

test("a line in the trash is not on the document, so it refuses nothing", () => {
  const spec = at("smithable.yml").replace("  InvoiceLine:\n", "  InvoiceLine:\n    trash: true\n");
  expect(route(spec)).toContain("where: (t, { isNull }) => isNull(t.deletedAt),");
  expect(route(at("smithable.yml"))).not.toContain("isNull(t.deletedAt)");
});

test("a line that waits for its payment is not on the document either", () => {
  const paid = (text: string) => {
    const ir = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
    return {
      ...ir,
      models: ir.models.map((m) => (m.name === "InvoiceLine" ? { ...m, heldByPayment: true } : m)),
    } as SpecIR;
  };
  expect(route(paid(at("smithable.yml")))).toContain(
    "where: (t, { isNull }) => isNull(t.payHeldAt),",
  );
  const trash = at("smithable.yml").replace(
    "  InvoiceLine:\n",
    "  InvoiceLine:\n    trash: true\n",
  );
  expect(route(paid(trash))).toContain(
    "where: (t, { and, isNull }) => and(isNull(t.deletedAt), isNull(t.payHeldAt)),",
  );
});

test("without sign-in the business details are the app's, not an owner's", () => {
  const signedOut = route(at("smithable.yml"), "none");
  if (!signedOut) throw new Error("no document route");
  expect(signedOut).not.toContain("ownerId");
  expect(signedOut).not.toContain(".read.owner");
});

// A sent invoice's link (record-documents.md §5, §8).
function files(spec: string, words = at("smithable.content.yml")): Map<string, string> {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: at("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const content = validateContent({ path: "smithable.content.yml", text: words }, ir)
    .content as ContentIR;
  const made = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  return new Map(made.map((f) => [f.path, f.content]));
}

test("a mail that says {view} makes the link's page, and the document page lists what was sent", () => {
  const app = files(at("smithable.yml"));
  const view = [...app].find(([path]) => path.endsWith("routes/d.$token.tsx"))?.[1];
  if (!view) throw new Error("no link page");
  // Wrong, ended and withdrawn links answer alike, and the copy is never cached or indexed.
  expect(view).toContain("viewAllowed(headers);");
  expect(view).toContain("if (!copy) viewMissed(headers);");
  expect(view).toContain('"Cache-Control": "private, no-store"');
  expect(view).toContain('"X-Robots-Tag": "noindex"');
  // The page shows the stored copy, never the live record.
  expect(view).not.toContain("readInvoiceDocument");
  // A record gone or in the trash by any way, a cascade too, opens no copy.
  expect(view).toContain("Object.hasOwn(LIVE, found.model) && LIVE[found.model]?.(found.record)");
  expect(view).toContain(".where(and(eq(schema.invoices.id, id)))");
  const page = [...app].find(([path]) => path.endsWith("/invoices/$id_.document.tsx"))?.[1];
  expect(page).toContain("<SentDocuments");
  // Only whoever may read the invoice sees what was sent, and withdrawing needs its write rule.
  // Read and checked in the transaction that lists or ends the links (T1013).
  expect(page).toContain(
    ".where(and(eq(schema.invoices.id, id), invoiceData.readable(viewer))).get();",
  );
  expect(page).toContain("if (!may.read) return { sent: [], withdraw: false };");
  expect(page).toContain(
    "if (!rights(tx, viewer, id).write) throw new AccessDenied(viewer !== null);",
  );
  expect(page).toContain("allows(invoiceAccess.write, viewer,");
  expect(page).toContain("writeAllowed(viewer, getRequestHeaders());");
  // Removing an invoice removes its copies, and their links with them (it has no trash).
  const data = [...app].find(([path]) => path.endsWith("/invoice.server.ts"))?.[1];
  expect(data).toContain('removeCopies(tx, "Invoice", id);');
  // With a trash, trashing ends the links (restoring opens none, so they stay ended).
  const trashed = files(
    at("smithable.yml").replace("  Invoice:\n", "  Invoice:\n    trash: true\n"),
  );
  const kept = [...trashed].find(([path]) => path.endsWith("/invoice.server.ts"))?.[1];
  expect(kept).toContain('endLinks(tx, viewer, "Invoice", id, "trashed");');
  // A restore ends a link made before the trash, one trashing left open before it ended links (T1083).
  expect(kept).toContain("deletedAt: schema.invoices.deletedAt, ");
  expect(kept).toContain(
    'if (row.deletedAt) endLinks(tx, viewer, "Invoice", row.id, "trashed", row.deletedAt);',
  );
  // A trashed invoice shows no Sent list and refuses Withdraw, as a missing one does.
  const trashedPage = [...trashed].find(([path]) =>
    path.endsWith("/invoices/$id_.document.tsx"),
  )?.[1];
  expect(trashedPage).toContain(
    ".where(and(eq(schema.invoices.id, id), isNull(schema.invoices.deletedAt), invoiceData.readable(viewer))).get();",
  );
  expect(trashedPage).toContain('import { and, eq, isNull } from "drizzle-orm";');
});

test("a merge or a split that trashes or deletes a record ends its links as a delete does (T1013)", () => {
  const actions =
    "actions:\n  mergeInvoices:\n    merge: Invoice\n  splitInvoice:\n    split: Invoice\n    move: lines\n";
  const spec = (trash: boolean) =>
    files(
      at("smithable.yml")
        .replace("actions:\n", actions)
        // A split gives the new invoice no number of its own: one it may leave empty.
        .replace("number: { type: string!, unique: true", "number: { type: string, unique: true")
        .replace("  Invoice:\n", trash ? "  Invoice:\n    trash: true\n" : "  Invoice:\n"),
    );
  const file = (app: Map<string, string>, end: string) =>
    [...app].find(([path]) => path.endsWith(end))?.[1] ?? "";
  // With a trash: the merged-away invoice's links end (an unmerge restores it, its links stay
  // ended), and so do an undone split's.
  const trashed = spec(true);
  const merge = file(trashed, "/actions/merge-invoices.server.ts");
  // The lines it deletes have their links removed too: every model's, once the app keeps links (T1333).
  expect(merge).toContain('import { endLinks, removeCopies } from "#/kit/view.server";');
  expect(merge).toContain('removeCopies(tx, "InvoiceLine", d.id)');
  expect(merge).toContain(
    'if (goes.has(other.id)) endLinks(tx, viewer, "Invoice", other.id, "trashed");',
  );
  const split = file(trashed, "/actions/split-invoice.server.ts");
  expect(split).toContain('import { endLinks } from "#/kit/view.server";');
  expect(split).toContain('endLinks(tx, viewer, "Invoice", id, "trashed");');
  // Without one: the merged-away invoice's copies go with it.
  const deleted = file(spec(false), "/actions/merge-invoices.server.ts");
  expect(deleted).toContain('import { removeCopies } from "#/kit/view.server";');
  expect(deleted).toContain('if (goes.has(other.id)) removeCopies(tx, "Invoice", other.id);');
  // Undoing a merge of clients brings back the invoices it put in the trash, and ends their
  // links made before (T1083); a client's own module imports endLinks for it, and ends its own
  // links as every model does once the app keeps them (T1333).
  const clients = files(
    at("smithable.yml")
      .replace("actions:\n", "actions:\n  mergeClients:\n    merge: Client\n")
      .replace("  Client:\n", "  Client:\n    trash: true\n")
      .replace("  Invoice:\n", "  Invoice:\n    trash: true\n"),
  );
  const client = file(clients, "/client.server.ts");
  expect(client).toContain('import { endLinks, removeCopies } from "#/kit/view.server";');
  expect(client).toContain('if (gone) removeCopies(tx, "Client", row.id);');
  expect(client).toContain('if ((["Invoice"] as string[]).includes(d.model)) {');
  expect(client).toContain('if (was?.at) endLinks(tx, viewer, d.model, d.id, "trashed", was.at);');
  // A model that sends no link imports nothing for it.
  const words = at("smithable.content.yml").split(" See it here: {view}").join("");
  const plain = files(
    at("smithable.yml").replace("actions:\n", "actions:\n  mergeInvoices:\n    merge: Invoice\n"),
    words,
  );
  expect(file(plain, "/actions/merge-invoices.server.ts")).not.toContain("view.server");
});

test("without a {view} mail there is no link page and no Sent list", () => {
  const words = at("smithable.content.yml");
  expect(words).toContain(" See it here: {view}");
  const app = files(at("smithable.yml"), words.split(" See it here: {view}").join(""));
  expect([...app.keys()].some((p) => p.endsWith("routes/d.$token.tsx"))).toBe(false);
  expect([...app.keys()].some((p) => p.endsWith("kit/view.server.ts"))).toBe(false);
  const page = [...app].find(([path]) => path.endsWith("/invoices/$id_.document.tsx"))?.[1];
  expect(page).not.toContain("SentDocuments");
});

test("trashing ends the links of a model that sends none today, so sending again revives no old one (T1333)", () => {
  // Client sends no link mail; with record_links in the app its trash still ends its links: a
  // model that stopped sending keeps the links it sent, and an unexpired one would open again.
  const app = files(at("smithable.yml").replace("  Client:\n", "  Client:\n    trash: true\n"));
  const client = [...app].find(([path]) => path.endsWith("/client.server.ts"))?.[1];
  expect(client).toContain('import { endLinks, removeCopies } from "#/kit/view.server";');
  expect(client).toContain('endLinks(tx, viewer, "Client", id, "trashed");');
  expect(client).toContain(
    'if (row.deletedAt) endLinks(tx, viewer, "Client", row.id, "trashed", row.deletedAt);',
  );
});
