import {
  type ContentIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { describe, expect, test } from "vitest";
import { generateApp } from "./generate.js";

// The byte-exact guard for the branches of data.ts that no example reaches (T2982; the plan for
// splitting data.ts, its section 4): small apps, mostly the specs other tests already use, whose
// data, model and schema modules are kept here in full. Moving data.ts's code into parts must
// leave every one of them as it is: never update this snapshot in a move.

const invoicing = import.meta.glob("../../../examples/invoicing/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const example = (file: string) => invoicing[`../../../examples/invoicing/${file}`] as string;

type Shape = { spec: string; auth: string; ux?: string; content?: string };

const shapes: Record<string, Shape> = {
  // An owner that is an address, one through a reference, a visitor's form for the address-owned
  // model (its cap counted from the audit log), a role that adds but runs no stage's action.
  "address and through owners": {
    spec: `smithable: 0.1
app: { name: Portal }
models:
  SupportCase:
    fields:
      subject: string!
      customerEmail: { type: email!, locked: true }
      status: open | closed
      body: text
      attachments: files
      messages: Message[]
    ownedBy: customerEmail
  Message:
    fields:
      content: text!
      sender: agent | customer
      agent: { type: User, by: app, default: ME() }
      attachments: files
      supportCase: SupportCase!
    ownedBy: supportCase
pages:
  cases:
    crud: SupportCase
    actions: [close]
  support:
    route: /
    landing:
      hero: { button: cases }
      contact: { form: SupportCase }
actions:
  close:
    on: SupportCase
    when: { status: open }
    set: { status: closed }
`,
    auth: `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: true }
defaultAccess: private
roles:
  admin: all
  agent: { pages: all, read: all, create: all, write: all, actions: all }
  customer:
    pages: [cases]
    create: [SupportCase, Message]
    actions: none
defaultRole: customer
public:
  pages: [support]
  create: [SupportCase]
`,
    ux: "smithableUx: 0.1\npages:\n  cases:\n    record:\n      lists: { messages: thread }\n",
  },
  // An address owner that visitors do not add: whose it is, written only by a chooser.
  "an address owner members add": {
    spec: `smithable: 0.1
app: { name: Clinic }
models:
  Visit:
    fields: { reason: string!, patientEmail: email, notes: text }
    ownedBy: patientEmail
pages:
  visits: { crud: Visit }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles:\n  admin: all\n  patient: { pages: all, create: [Visit] }\ndefaultRole: patient\n",
  },
  // A conversation's read marks: markRead, threadCounts and unread.
  "thread read marks": {
    spec: `smithable: 0.1
app: { name: Support }
models:
  SupportCase:
    fields:
      subject: string!
      messages: Message[]
  Message:
    fields:
      summary: text
      content: text!
      sender: agent | customer
      direction: in | out
      agent: User
      supportCase: SupportCase!
    thread: { body: content, side: { field: direction, ours: out } }
pages:
  cases: { crud: SupportCase }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
    ux: "smithableUx: 0.1\npages:\n  cases:\n    record:\n      lists: { messages: thread }\n",
  },
  // A required reviewed field holds the record; an optional one only its file (veiled).
  "reviewed files": {
    spec: `smithable: 0.1
app: { name: Market }
models:
  Listing:
    fields: { title: string!, photo: picture! }
    review: [photo]
  Tenant:
    fields: { name: string!, contract: file }
    review: all
pages:
  listings: { crud: Listing }
  tenants: { crud: Tenant }
  moderation: { review: all }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\ndefaultRole: member\nroles:\n  admin: all\n  moderator: { pages: all, review: [Listing] }\n  member: { pages: all, create: all }\n",
  },
  // A custom action on the rows picked: canReadAll.
  "a custom action on rows": {
    spec: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer:\n    fields: { name: string!, segment: smb | enterprise }\nactions:\n  tag:\n    custom: true\n    input: { customers: 'Customer[]', segment: 'smb | enterprise' }\n    intent: Put the chosen customers in a segment.\npages:\n  customers: { crud: Customer, actions: [tag] }\n",
    auth: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: {} }\n",
  },
  // A rule that names a computed field (loaded).
  "a rule on a computed field": {
    spec: `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields:
      amount: money!
      big: { type: bool, formula: amount > 10000 }
      approvedBy: { type: string, required: { big: true } }
pages:
  orders: { crud: Order }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
  },
  // Documents sent by mail, from a model with a trash (endLinks) and from one without
  // (removeCopies), with its words: the example snapshot is made without them.
  "documents sending links": {
    spec: example("smithable.yml").replace("  Invoice:\n", "  Invoice:\n    trash: true\n"),
    auth: example("smithable.auth.yml"),
    content: example("smithable.content.yml"),
  },
  // Pay to create, a visitor's included: the held record, the gate in create, payHeldAt.
  "pay to create": {
    spec: "smithable: 0.1\napp: { name: Kiosk, currency: EUR }\nmodels:\n  Order:\n    fields: { name: string!, email: email, total: money!, paid: bool }\npages:\n  orders: { crud: Order }\n  shop:\n    route: /\n    landing:\n      hero: { button: orders }\n      contact: { form: Order }\npayments:\n  orderPayment:\n    on: Order\n    amount: total\n    when: created\n    paid: { set: { paid: true } }\n",
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles: { admin: {}, staff: { pages: all, write: [Order] } }\npublic:\n  pages: [shop]\n  create: [Order]\n",
  },
  // A place paid for when it is taken: the reservation block's paid step.
  "a paid reservation": {
    spec: `smithable: 0.1
app: { name: Studio, currency: EUR }
models:
  Session:
    fields:
      startsAt: datetime!
      capacity: int! = 12
      bookings: Booking[]
  Booking:
    fields:
      session: Session! unique
      status: confirmed | canceled
      price: money! = 20
    capacity: { per: session, max: session.capacity, where: { status: confirmed } }
pages:
  sessions: { crud: Session }
  bookings: { crud: Booking }
payments:
  bookingPayment:
    on: Booking
    amount: price
    when: created
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
  },
  // A required person owner (ownerFor's refusal), a visitor refused by a required person field,
  // and a list's totals row.
  "required people and totals": {
    spec: `smithable: 0.1
app: { name: Desk }
models:
  Task:
    fields: { title: string!, assignee: User!, hours: decimal }
    ownedBy: assignee
  Request:
    fields: { subject: string!, handler: User!, cost: money }
pages:
  tasks: { crud: Task }
  requests: { crud: Request }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: all, member: { pages: all, create: all } }\ndefaultRole: member\npublic:\n  pages: [requests]\n  create: [Request]\n",
    ux: "smithableUx: 0.1\npages:\n  tasks:\n    table: { totals: [hours] }\n  requests:\n    table: { totals: [cost] }\n",
  },
  // Two models that refer to each other, each with its list, and one that refers to itself: the
  // relations are named, and no module imports itself.
  "a ring and a self-reference": {
    spec: `smithable: 0.1
app: { name: Library }
models:
  Copy:
    fields: { barcode: string!, currentLoan: Loan, loans: 'Loan[]' }
  Loan:
    fields: { copy: Copy!, lentOn: date!, copies: 'Copy[]' }
  Series:
    fields: { name: string!, continues: Series, continuedBy: 'Series[]' }
pages:
  copies: { crud: Copy }
  loans: { crud: Loan }
  series: { crud: Series }
`,
    auth: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [copies, loans, series], read: [Copy, Loan, Series], create: [Copy, Loan, Series] }\n",
  },
  // No sign-in at all: references, a trash and a list page.
  "no sign-in": {
    spec: `smithable: 0.1
app: { name: Library }
models:
  Author:
    fields: { name: string!, books: 'Book[]' }
  Book:
    fields: { title: string!, author: Author!, price: money, shelf: a | b | c }
    trash: true
pages:
  authors: { crud: Author }
  books: { crud: Book }
`,
    auth: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [authors, books], read: [Author, Book], create: [Author, Book] }\n",
    ux: "smithableUx: 0.1\npages:\n  books:\n    table: { totals: [price] }\n",
  },
};

/** The kebab-case module name of a model, as the generator writes it. */
const kebab = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

function generate(shape: Shape) {
  const fail = (what: string, d: { code: string; message: string; severity: string }[]) => {
    const errors = d.filter((x) => x.severity === "error");
    if (errors.length) throw new Error(`${what}: ${errors.map((e) => `${e.code} ${e.message}`)}`);
  };
  const roles = validateAuth({ path: "smithable.auth.yml", text: shape.auth }).auth?.roles.map(
    (r) => r.name,
  );
  const spec = validateSpec({ path: "smithable.yml", text: shape.spec }, roles ? { roles } : {});
  fail("spec", spec.diagnostics);
  const ir = spec.ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: shape.auth }, ir);
  fail("auth", auth.diagnostics);
  const ux = shape.ux ? validateUx({ path: "smithable.ux.yml", text: shape.ux }, ir) : undefined;
  if (ux) fail("ux", ux.diagnostics);
  const content = shape.content
    ? validateContent({ path: "smithable.content.yml", text: shape.content }, ir)
    : undefined;
  if (content) fail("content", content.diagnostics);
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    // biome-ignore lint/style/noNonNullAssertion: refused above when it has errors
    auth: auth.auth!,
    content: (content?.content as ContentIR | undefined) ?? emptyContent(),
    ...(ux?.ux ? { ux: ux.ux } : {}),
  });
  // Each model's data, model and schema modules, in full.
  const modules = new Set(
    ir.models.flatMap((m) =>
      [".server.ts", ".ts", ".schema.ts"].map((end) => `src/generated/${kebab(m.name)}${end}`),
    ),
  );
  return files.filter((f) => modules.has(f.path));
}

describe.each(Object.entries(shapes))("%s", (_name, shape) => {
  const files = generate(shape);

  test("every model has its data module", () => {
    expect(files.filter((f) => f.path.endsWith(".server.ts")).length).toBeGreaterThan(0);
  });

  test("the data, model and schema modules are as reviewed", () => {
    for (const file of files) expect(file.content).toMatchSnapshot(file.path);
  });
});
