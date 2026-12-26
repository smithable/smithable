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

// An action that asks before it runs (docs/design/record-documents.md §6), on the invoicing
// starter's Send invoice.
const raw = import.meta.glob("../../../examples/invoicing/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const at = (file: string) => raw[`../../../examples/invoicing/${file}`] as string;

function files(spec: string, contentText = at("smithable.content.yml")) {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: at("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const content = validateContent({ path: "smithable.content.yml", text: contentText }, ir)
    .content as ContentIR;
  const all = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  const file = (end: string) => all.find((f) => f.path.endsWith(end))?.content ?? "";
  return {
    server: file("/actions/send-invoice.server.ts"),
    page: file("/invoices/$id.tsx"),
    list: file("/invoices/index.tsx"),
  };
}

test("the question reads what its text names as the viewer, and checks the mail's address", () => {
  const { server, page, list } = files(at("smithable.yml"));
  expect(server).toContain("export async function questionSendInvoice(");
  // Read with the viewer's own rights: the invoice, then its client.
  expect(server).toContain("const row = await invoiceData.get(viewer, id);");
  expect(server).toContain("check(sendInvoice_access, viewer, row.ownerId);");
  expect(server).toContain(
    "const clientRecord = row.clientId == null ? null : await clientData.get(viewer, row.clientId);",
  );
  expect(server).toContain('"client.email": shown(clientUi, "email", clientRecord),');
  expect(server).toContain('"total": shown(invoiceUi, "total", row),');
  // invoiceSent goes to client.email: with none, the question says the mail would reach nobody.
  // A client the viewer may not read says nothing about its address; none, or a blank one, does.
  expect(server).toContain(
    "if ((row.clientId == null || (clientRecord !== null && !clientRecord.email))) return { noRecipient: true };",
  );
  expect(server.slice(server.indexOf("questionSendInvoice("))).not.toContain("db.select");
  expect(page).toContain(
    'confirm={{ text: "Send invoice {number} of {total} to {client} at {client.email}?", load: () => sendInvoice_question({ data: row.id }) }}',
  );
  expect(list).toContain("confirm: true,");
});

test("a message to a person the record does not name is asked about as usual, and said to tell nobody", () => {
  const to = (recipient: string, more = "") =>
    files(
      at("smithable.yml")
        .replace("  Client:\n    fields:\n", "  Client:\n    fields:\n      manager: User\n")
        .replace("    recipient: client.email\n", `    recipient: ${recipient}\n${more}`),
    ).server;
  const server = to("client.manager");
  expect(server).not.toContain("noRecipient");
  expect(server).toContain("): Promise<{ values: Record<string, string>; toldNobody: boolean }> {");
  expect(server).toContain(
    "toldNobody: (row.clientId == null || (clientRecord !== null && !clientRecord.managerId)),",
  );
  // An address and a person, both missing: it is still not stopped, since one of them is a person.
  const both = to(
    "client.email",
    "  managerTold:\n    when: sendInvoice\n    to: mail\n    recipient: client.manager\n",
  );
  expect(both).not.toContain("noRecipient");
  expect(both).toMatch(/toldNobody: .*clientRecord\.email.* && .*clientRecord\.managerId/);
});

test("another mail that may go keeps the question from saying it reaches nobody", () => {
  const spec = at("smithable.yml").replace(
    "    recipient: client.email\n",
    "    recipient: client.email\n  invoiceCopy:\n    when: sendInvoice\n    to: mail\n    recipient: client.email\n    where: { status: draft }\n",
  );
  const { server } = files(spec);
  expect(server).toContain("export async function questionSendInvoice(");
  expect(server).not.toContain("noRecipient: true };");
});

test("a question through a reference to the model the action adds to imports its data once (T1011)", () => {
  const spec = at("smithable.yml")
    .replace(
      "      lines: InvoiceLine[]\n",
      "      lines: InvoiceLine[]\n      mainLine: InvoiceLine\n",
    )
    .replace(
      "    set: { status: sent, sentAt: NOW() }\n    confirm: true\n",
      "    set: { status: sent, sentAt: NOW() }\n    add:\n      InvoiceLine: { description: Sent, unitPrice: 0 }\n    confirm: true\n",
    );
  const content = at("smithable.content.yml").replace(
    "    confirm: Send invoice {number} of {total} to {client} at {client.email}?\n",
    "    confirm: Send invoice {number} with {mainLine.description}?\n",
  );
  const { server } = files(spec, content);
  // The action adds to InvoiceLine (so its module imports invoiceLineData itself) and asks through it.
  expect(server).toMatch(/^import \{[^}]*\} from "[^"]*invoice-line\.schema";$/m);
  expect(server).toContain('"mainLine.description": shown(');
  expect(server.match(/^import \{[^}]*\binvoiceLineData\b[^}]*\} from/gm)).toHaveLength(1);
});

test("without a text it asks with the title only; without confirm there is no question", () => {
  const content = at("smithable.content.yml").replace(
    /\nactions:\n {2}sendInvoice:\n(?: {4}.*\n)+/,
    "\n",
  );
  const { server, page } = files(at("smithable.yml"), content);
  expect(server).toContain(
    '"title": shown(invoiceUi, invoiceUi.titleField, row) || String(row.id),',
  );
  expect(server).not.toContain('"client.email":');
  expect(server).not.toContain('"number":');
  expect(page).toContain("confirm={{ load: () => sendInvoice_question({ data: row.id }) }}");
  const plain = files(at("smithable.yml").replace(/\n {4}confirm: true.*\n/, "\n"), content);
  expect(plain.server).not.toContain("questionSendInvoice");
  expect(plain.page).not.toContain("confirm=");
});
