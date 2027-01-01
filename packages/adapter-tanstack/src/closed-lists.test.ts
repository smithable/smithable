import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { describe, expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A list closed by its record (docs/design/closed-lines.md): every way in and out asks
// closed.server.ts in its own transaction, and an app without such a list has none of it. What is
// refused when it runs is in the app's own access.test.ts.
const spec = (locked: string) => `smithable: 0.1
app: { name: Billing }
models:
  Product:
    trash: true
    fields: { name: string! }
  Invoice:
    trash: true
    fields:
      number: string!
      status: draft | sent | paid
      total: { type: money, formula: SUM(lines.amount) }
      large: { type: bool, formula: total > 100 }
      lines: { type: "InvoiceLine[]"${locked} }
  InvoiceLine:
    trash: true
    fields: { text: string!, amount: money!, product: Product, invoice: Invoice! }
pages:
  invoices: { crud: Invoice, actions: [addFee, duplicate, splitInvoice, mergeInvoices] }
  products: { crud: Product, actions: [mergeProducts] }
  lines: { crud: InvoiceLine, actions: [combineLines] }
actions:
  addFee: { on: Invoice, add: { InvoiceLine: { text: Late fee, amount: 5 } } }
  duplicate: { on: Invoice, copy: { number: Copy }, with: [lines] }
  splitInvoice: { split: Invoice, move: lines, copy: [number, status] }
  mergeInvoices: { merge: Invoice }
  mergeProducts: { merge: Product }
  combineLines: { merge: InvoiceLine, into: new }
`;
const SENT = ", locked: { status: [sent, paid] }";

function generate(locked: string) {
  const checked = validateSpec({ path: "smithable.yml", text: spec(locked) });
  const errors = checked.diagnostics.filter((d) => d.severity === "error");
  if (!checked.ir || errors.length) throw new Error(errors.map((d) => d.message).join("\n"));
  const ir = checked.ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\n",
    },
    ir,
  ).auth;
  if (!auth) throw new Error("Invalid fixture");
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  return (path: string) =>
    files.find((f) => f.path === (path.startsWith("src/") ? path : `src/generated/${path}`))
      ?.content ?? "";
}

/** A function's body in a data module, from its name to the next member. */
const member = (source: string, name: string) => {
  const from = source.search(new RegExp(`^  (async )?${name}\\(`, "m"));
  expect(from, name).toBeGreaterThan(-1);
  const rest = source.slice(from + 4);
  return rest.slice(0, rest.search(/^ {2}\},$/m));
};

describe("a list closed by its record", () => {
  const file = generate(SENT);
  const line = file("invoice-line.server.ts");

  test("a line's own ways in and out ask it before they write", () => {
    expect(member(line, "checkCreate")).toContain('keepOpen(tx, "InvoiceLine", values, opens);');
    expect(member(line, "checkUpdate")).toContain(
      'keepUnchanged(tx, "InvoiceLine", before, updated, what === "changed" ? [] : frees);',
    );
    for (const [name, asks, writes] of [
      ["removeNow", "keepWhole(tx,", "tx.update("],
      ["removeMany", "keepWhole(tx,", "tx.update("],
      ["trashWith", "keepWhole(tx,", "tx.update("],
      ["restore", "keepListed(tx,", "tx.update("],
    ] as const) {
      const body = member(line, name);
      expect(body.indexOf(asks), name).toBeGreaterThan(-1);
      expect(body.indexOf(asks), name).toBeLessThan(body.indexOf(writes));
    }
    // What went to the trash with its record comes back with it, and an old one goes for good.
    for (const name of ["restoreWith", "purge", "eraseIn"])
      expect(member(line, name)).not.toMatch(/keep(Whole|Listed)\(/);
  });

  test("the record that closes it stays while it has lines, and comes back whatever its state", () => {
    const invoice = file("invoice.server.ts");
    expect(member(invoice, "removeNow")).toContain('keepWhole(tx, "Invoice", [id]);');
    expect(member(invoice, "restore")).not.toContain("keepListed(");
  });

  test("what a closed line names is held where it is deleted and in the trash", () => {
    const product = file("product.server.ts");
    expect(member(product, "removeNow")).toContain('keepNeeded(tx, "Product", [id]);');
    expect(member(product, "erase")).toContain("whatNeeds(tx,");
    expect(file("needed.server.ts")).toContain('inClosedList(tx, "InvoiceLine", records)');
    // The invoice is kept by its own list, not as something its line names.
    expect(file("needed.server.ts")).not.toContain('model: "Invoice",');
  });

  test("an action's add and a copy's lines name the reference they fill; nothing else is let through", () => {
    expect(file("actions/add-fee.server.ts")).toMatch(
      /invoiceLineData\.checkCreate\(.*, \["invoiceId"\]\)/,
    );
    expect(file("actions/duplicate.server.ts")).toMatch(
      /invoiceLineData\.checkCreate\(.*, \["invoiceId"\]\)/,
    );
    expect(file("actions/combine-lines.server.ts")).not.toContain('["invoiceId"]');
    expect(file("actions/combine-lines.server.ts")).toContain("if (remove) keepListed(tx,");
  });

  test("a split, a merge and their undo look at what they move, also from what the lines name", () => {
    const split = file("actions/split-invoice.server.ts");
    expect(split.match(/keepMoves\(tx,/g)).toHaveLength(2);
    for (const name of ["merge-invoices", "merge-products"])
      expect(file(`actions/${name}.server.ts`)).toContain("keepMoves(tx, { moved: plan.moved");
    expect(file("invoice.server.ts")).toContain("keepMoves(tx, {");
    expect(file("product.server.ts")).toContain("keepMoves(tx, {");
  });

  test("the undo of an import looks at all its lines before the first part goes", () => {
    expect(file("invoice-line.import.server.ts")).toContain(
      'closed: (ids) => inClosedList(db, "InvoiceLine", ids),',
    );
    expect(file("invoice.import.server.ts")).not.toContain("inClosedList");
  });

  // What a person sees (closed-lines.md §5); the sentence itself is made in closed.server.ts.
  test("the record's page offers no change in a closed list, and says why instead", () => {
    const invoice = file("invoice.ts");
    expect(invoice).toContain('const shut = listsClosed("Invoice", id);');
    expect(invoice).toMatch(/canAdd: \{ lines: allows\(.*\) && !shut\.lines \}/);
    // By the server's own rule: the viewer may not see every line there is.
    expect(invoice).toMatch(/canDelete: allows\(.*\) && !staysWhole\("Invoice", id\),/);
    expect(invoice).toMatch(/listsClosed: \{ lines: allows\(.*\) \? shut\.lines : undefined \}/);
    expect(file("src/routes/invoices/$id.tsx")).toContain("{listsClosed.lines && <p");
    // A model with no such list says nothing of it.
    expect(file("product.ts")).not.toMatch(/closed/i);
  });

  test("a line's page can only be read, and a new line is offered open records only", () => {
    const own = file("invoice-line.ts");
    expect(own).toMatch(/canWrite: allows\(.*\) && !closedIn,/);
    expect(own).toMatch(/canDelete: allows\(.*\) && !closedIn,/);
    expect(file("src/routes/lines/$id.tsx")).toContain("{closedIn && <p");
    for (const path of ["src/routes/lines/new.tsx", "src/routes/lines/$id.tsx"]) {
      expect(file(path)).toContain(
        'await invoiceFormOptions({ data: { list: "InvoiceLine.invoiceId"',
      );
      expect(file(path)).toContain(
        'invoiceFormOptions({ data: { ...query, list: "InvoiceLine.invoiceId" } })',
      );
    }
    expect(file("invoice.ts")).toContain(
      'data?.list ? openOnly("Invoice", data.list, rows) : rows',
    );
    // Its own lists alone may be asked for: another's would say which of that one's records are closed.
    expect(file("invoice.ts")).toContain(
      '.validator(z.enum(["InvoiceLine.invoiceId"]).optional())',
    );
    expect(file("invoice.ts")).toContain('return list ? openOnly("Invoice", list, all) : all;');
    // Why, only to who may read the record that closes it.
    expect(own).toContain('const closedIn = whyClosed(viewer, "InvoiceLine", id);');
    expect(file("closed.server.ts")).toContain("c.reads(viewer, id) ? c.why() : c.said()");
  });

  test("a condition on a computed field reads the record as its page has it", () => {
    const closed = generate(", locked: { large: true }")("closed.server.ts");
    expect(closed).toMatch(/with: \{ lines: /);
    expect(closed).toContain("large: invoiceFormulas.large(r)");
  });

  test("an app without one has none of it", () => {
    const open = generate("");
    expect(open("closed.server.ts")).toBe("");
    expect(open("needed.server.ts")).toBe("");
    for (const path of ["invoice", "invoice-line", "invoice-line.import", "product"])
      expect(open(`${path}.server.ts`)).not.toMatch(/closed\.server|keep(Open|Whole|Listed|Moves)/);
    for (const path of ["invoice.ts", "invoice-line.ts", "src/routes/invoices/$id.tsx"])
      expect(open(path)).not.toMatch(/listsClosed|closedIn|openOnly|staysWhole/);
  });
});

describe("lines edited in place that two records can close", () => {
  const WEEK = `  Week:
    fields:
      title: string!
      status: open | approved
      times: { type: "InvoiceLine[]", locked: { status: approved } }
  Invoice:
`;
  const pages = (week: boolean, inline: boolean) => {
    const text = spec(SENT);
    const both = week
      ? text
          .replace("  Invoice:\n", WEEK)
          .replace("product: Product, invoice", "product: Product, week: Week, invoice")
      : text;
    const ir = validateSpec({ path: "smithable.yml", text: both }).ir as SpecIR;
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\n",
      },
      ir,
    ).auth as AuthIR;
    const look = "smithableUx: 0.1\npages:\n  invoices: { record: { lists: { lines: inline } } }\n";
    const { ux, diagnostics } = validateUx({ path: "smithable.ux.yml", text: look }, ir);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const files = generateApp(ir, {
      smithableVersion: "0.0.0",
      auth,
      ux: inline ? ux : undefined,
      content: emptyContent(),
    });
    const at = (path: string) => files.find((f) => f.path === path)?.content ?? "";
    return [at("src/generated/invoice.ts"), at("src/routes/invoices/$id.tsx")] as const;
  };

  test("the invoice's page asks for each row it shows: an approved week's is only read there", () => {
    const [server, route] = pages(true, true);
    expect(server).toContain(
      'closedRows: { lines: closedRows(viewer, "InvoiceLine", row.lines.map((r) => r.id)) },',
    );
    // In the trash nothing is offered at all.
    expect(server).toContain("closedRows: { lines: {} }");
    expect(route).toContain("closed={closedRows.lines}");
    expect(route).toMatch(/listsClosed, closedRows.* = Route\.useLoaderData\(\)/);
  });

  test("closed by its own record alone, or not edited in place, a list asks nothing more", () => {
    for (const both of [pages(false, true), pages(true, false)])
      for (const code of both) {
        expect(code).not.toBe("");
        expect(code).not.toContain("closedRows");
      }
  });
});
