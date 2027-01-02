import { emptyContent, validateAuth, validateContent, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { summarize } from "./summary.js";

const crm = import.meta.glob("../../../examples/crm/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
// The CRM without its saved query, timer and mail, for the tests of everything else.
const file = (name: string) =>
  (crm[`../../../examples/crm/${name}`] as string)
    .replace(/^queries:\n[\s\S]*?(?=^pages:)/m, "")
    .replace(/^ {6}quiet: .*\n/m, "");

test("the CRM in plain language, with labels from the content file", () => {
  const ir = validateSpec({ path: "smithable.yml", text: file("smithable.yml") }).ir;
  if (!ir) throw new Error("invalid spec");
  const auth = validateAuth({ path: "smithable.auth.yml", text: file("smithable.auth.yml") }).auth;
  const content = validateContent(
    { path: "smithable.content.yml", text: file("smithable.content.yml") },
    ir,
  ).content;
  const sections = summarize(ir, auth, content);
  expect(sections.map((s) => s.concept)).toEqual([
    "app",
    "pages",
    "model:Customer",
    "model:Order",
    "model:FollowUp",
    "action:mergeCustomers",
    "action:scheduleFollowUps",
    "auth",
  ]);
  expect(sections[2]?.sentences).toEqual([
    "Customers have:",
    "- a name (required)",
    "- an email (no two the same)",
    "- a phone",
    "- a segment (small business, enterprise or government, small business by default)",
    "- a credit limit (an amount)",
    "- notes",
    "Each customer can name an account manager, one of the people who use the app.",
    "On each customer you see its orders.",
    "On each customer you see its follow ups.",
    "A customer belongs to its account manager.",
    "Deleted customers stay in the trash for thirty days, where they can be restored.",
    "Customers can be merged.",
  ]);
  expect(sections[1]?.sentences).toEqual([
    "- Overview: a dashboard: customers, open orders, follow ups due and recent. Also on the page: briefing.",
    "- Customers: a list of customers. Search by name or email. Sort by name or date added. Buttons: “Merge customers” and “Schedule follow ups”.",
    "- Orders: a list of orders. Search by number or customer. Filter by status. Sort by placed date, total or number.",
    "- Follow ups: a list of follow ups. Search by customer or note. Filter by done. Sort by due date.",
    "- Team: who has access: invite people, change roles, remove users. Only for admins.",
    "- Privacy: a privacy page written from the app: who runs it, what it stores and why, cookies, email, what the server records, and your rights.",
  ]);
});

test("the CRM with its saved query, timer and mail says each of them", () => {
  const whole = (name: string) => crm[`../../../examples/crm/${name}`] as string;
  const ir = validateSpec({ path: "smithable.yml", text: whole("smithable.yml") }).ir;
  if (!ir) throw new Error("invalid spec");
  const auth = validateAuth({ path: "smithable.auth.yml", text: whole("smithable.auth.yml") }).auth;
  const content = validateContent(
    { path: "smithable.content.yml", text: whole("smithable.content.yml") },
    ir,
  ).content;
  const sections = summarize(ir, auth, content);
  expect(sections.map((s) => s.concept)).toEqual([
    "app",
    "pages",
    "model:Customer",
    "model:Order",
    "model:FollowUp",
    "action:mergeCustomers",
    "action:scheduleFollowUps",
    "outgoing:followUpsThisWeek",
    "timer:mondaySummary",
    "query:quietCustomers",
    "auth",
  ]);
  const said = (concept: string) => sections.find((s) => s.concept === concept)?.sentences;
  expect(said("pages")?.[0]).toBe(
    "- Overview: a dashboard: customers, open orders, follow ups due, quiet and recent. Also on the page: briefing.",
  );
  expect(said("outgoing:followUpsThisWeek")).toEqual([
    "Every Monday at 08:00, mails the administrators the follow ups due no later than 6 days from now, where done is no, with customer, due date and note. With nothing to send, no mail goes.",
  ]);
  expect(said("timer:mondaySummary")).toEqual([
    "Every Monday at 08:00: a moment that messages or custom code can act on.",
  ]);
  expect(said("query:quietCustomers")).toEqual([
    "Shows customers. Customers worth a call, with no order in the last 90 days.",
    "Rule: An order that was cancelled does not count.",
    "Rule: A customer who has never ordered is quiet too.",
  ]);
});

test("a list that its record closes says while what, and what it stops", () => {
  const said = (locked: string) =>
    summarize(
      validateSpec({
        path: "smithable.yml",
        text: `smithable: 0.1
app: { name: Billing }
models:
  Invoice:
    fields:
      number: string!
      status: draft | sent | paid
      lines: { type: "InvoiceLine[]"${locked} }
  InvoiceLine:
    fields: { text: string!, invoice: Invoice! }
`,
      }).ir as never,
    ).find((s) => s.concept === "model:Invoice")?.sentences;
  const closed =
    "While its status is sent or paid, nobody can add, change, move or delete its lines; only an action that says it does so may.";
  expect(said(", locked: { status: [sent, paid] }")).toContain(closed);
  expect(said("")?.join(" ")).not.toContain("nobody can");
});

test("a plugin's section is summarized in its own words", () => {
  const text = `smithable: 0.1
app: { name: Studio }
models:
  Class:
    fields: { name: string! }
newsletter:
  from: hi@example.com
`;
  const plugin = {
    key: "newsletter",
    description: "A newsletter.",
    schema: { type: "object" },
    summarize: (value: unknown) => [
      `The newsletter is sent from ${(value as { from: string }).from}.`,
    ],
  };
  const ir = validateSpec({ path: "smithable.yml", text }, { plugins: [plugin] }).ir;
  if (!ir) throw new Error("invalid");
  const section = summarize(ir, undefined, undefined, [plugin]).find(
    (s) => s.concept === "plugin:newsletter",
  );
  expect(section).toMatchObject({
    title: "Newsletter",
    sentences: ["The newsletter is sent from hi@example.com."],
  });
});

test("a capacity's deadline says whether it closes a move too", () => {
  const said = (session: string, rest: string) =>
    summarize(
      validateSpec({
        path: "smithable.yml",
        text: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { startsAt: datetime! } }
  Booking:
    fields: { session: ${session} }
    capacity: { per: session, max: 4, cancelUntil: 2 hours before session.startsAt${rest} }
`,
      }).ir as Parameters<typeof summarize>[0],
    )
      .find((s) => s.concept === "model:Booking")
      ?.sentences.join(" ");
  expect(said("Session!", ", closesChanges: true")).toMatch(
    /Whoever booked can cancel until .*, and from then on cannot move it to another session either\./,
  );
  expect(said("Session!", "")).toContain(", but can still move it to another session after that.");
  expect(said("{ type: Session!, locked: true }", "")).not.toContain("another session");
});

test("a capacity is one sentence on the model", () => {
  const text = `smithable: 0.1
app: { name: Studio }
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
    capacity: { per: session, max: session.capacity, where: { status: confirmed } }
  Seat:
    fields:
      session: Session!
    capacity: { per: session, max: 4 }
`;
  const ir = validateSpec({ path: "smithable.yml", text }).ir;
  if (!ir) throw new Error("invalid");
  const sections = summarize(ir);
  expect(sections.find((s) => s.concept === "model:Booking")?.sentences).toContain(
    "A session takes no more bookings than its capacity (counting those where status is confirmed).",
  );
  expect(sections.find((s) => s.concept === "model:Seat")?.sentences).toContain(
    "At most 4 seats per session.",
  );
});

test("the pages come first, the home page first among them", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Class:
    fields: { name: string! }
pages:
  classes: { crud: Class }
  home:
    route: /
    landing:
      hero: { button: classes }
`,
  });
  if (!ir) throw new Error("the spec is invalid");
  const sections = summarize(ir, undefined, emptyContent());
  expect(sections[0]?.concept).toBe("pages");
  expect(sections[0]?.sentences[0]).toMatch(/^- Home: /);
});

test("a status page in words: what the front page shows, the footer last, and who sees the records", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status }
models:
  Component:
    fields: { name: string!, state: operational | degraded | outage }
  Incident:
    fields: { title: string!, status: investigating | identified | resolved }
pages:
  home:
    route: /
    landing:
      hero:
      footer:
      services: { records: Component }
      open: { records: Incident, where: { status: [investigating, identified] } }
  components: { crud: Component, sortable: [name, createdAt] }
  incidents: { crud: Incident }
`,
  });
  if (!ir) throw new Error("the spec is invalid");
  const { auth } = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: all, staff: { pages: [incidents] } }\npublic: { pages: [home], read: [Component, Incident] }\n",
    },
    ir,
  );
  const pages = summarize(ir, auth, emptyContent())[0]?.sentences ?? [];
  expect(pages[0]).toBe(
    "- Home: a front page with a top banner, components, incidents where status is investigating or identified and a footer.",
  );
  expect(pages[1]).toBe(
    "- Components: a list of components. Sort by name or date added. Only for admins. Visitors see components on the Home page.",
  );
  expect(pages[2]).toBe("- Incidents: a list of incidents.");
});

test("a field named by a preposition is said by what it holds", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status }
models:
  Update:
    fields: { at: datetime!, message: text!, from: date }
pages:
  updates: { crud: Update }
`,
  });
  if (!ir) throw new Error("the spec is invalid");
  const model = summarize(ir, undefined, emptyContent()).find((s) => s.concept === "model:Update");
  const text = model?.sentences.join(" ") ?? "";
  expect(text).toContain("at (date and time, required)");
  expect(text).toContain("from (date)");
  expect(text).not.toContain("an at");
});

test("no article before a yes/no field, a question word or preposition label, nor twice before a date", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Torget }
models:
  Item:
    fields: { title: string!, summary: text, place: string, available: bool, addedOn: date!, photos: pictures! }
    review: [photos]
pages:
  items: { crud: Item }
`,
  });
  if (!ir) throw new Error("the spec is invalid");
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\nmodels:\n  Item:\n    fields:\n      summary: { label: About }\n      place: { label: Where }\n      addedOn: { label: Added }\n",
    },
    ir,
  ).content;
  const text = summarize(ir, undefined, content)
    .find((s) => s.concept === "model:Item")
    ?.sentences.join("\n");
  expect(text).toContain("- “About”\n");
  expect(text).toContain("- “Where”\n");
  expect(text).toContain("- available (yes or no)");
  expect(text).toContain("- the date added (required)");
  expect(text).toContain("others see an item only once its photos are approved.");
});

test("a standard action in words: for which records, and what it sets", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields:
      title: string!
      status: investigating | identified | monitoring | resolved
      resolvedAt: datetime
      pinned: bool
actions:
  resolve:
    on: Incident
    when: { status: [investigating, identified, monitoring] }
    set: { status: resolved, resolvedAt: NOW(), pinned: false }
    intent: The incident is over.
  pin:
    on: Incident
    set: { pinned: true }
`,
  }).ir;
  if (!ir) throw new Error("invalid spec");
  const sections = summarize(ir, undefined, emptyContent());
  expect(sections.find((s) => s.concept === "action:resolve")?.sentences).toEqual([
    "Changes the status to resolved, the resolved time to now and “Pinned” to no. Possible for an incident that is investigating, identified or monitoring.",
    "The incident is over.",
  ]);
  expect(sections.find((s) => s.concept === "action:pin")?.sentences).toEqual([
    "Changes “Pinned” to yes.",
  ]);
});

test("a standard action that asks and adds, in words", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields: { title: string!, status: open | resolved, note: text, updates: "Update[]" }
  Update:
    fields: { incident: Incident!, message: text!, at: datetime! }
actions:
  resolve:
    on: Incident
    when: { status: open }
    set: { status: resolved, note: }
    add:
      Update: { at: NOW(), message: }
`,
  }).ir;
  if (!ir) throw new Error("invalid spec");
  expect(
    summarize(ir, undefined, emptyContent()).find((s) => s.concept === "action:resolve")?.sentences,
  ).toEqual([
    "Changes the status to resolved; asks you for “Note” and the update's message; adds an update (time: now). Possible for an incident that is open.",
  ]);
});

test("a field's own label keeps its letters, and only a date's name becomes a time or a date", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Billing }
models:
  Invoice:
    fields: { number: string!, reference: string, basedOn: string, issuedOn: date!, dueAt: date }
actions:
  fill:
    on: Invoice
    set: { reference: , basedOn: Offer, dueAt: 'DATEADD(issuedOn, 30, "day")' }
`,
  }).ir;
  if (!ir) throw new Error("invalid spec");
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\nmodels: { Invoice: { fields: { reference: { label: your reference } } } }\n",
    },
    ir,
  ).content;
  const sections = summarize(ir, undefined, content);
  expect(sections.find((s) => s.concept === "action:fill")?.sentences).toEqual([
    "Changes “Based on” to “Offer” and the due date to 30 days after the issued date; asks you for “your reference”.",
  ]);
});

test("a copy and ME() in words", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Billing }
models:
  Invoice:
    fields: { number: string! unique, status: draft | sent, handler: User, lines: "Line[]" }
  Line:
    fields: { invoice: Invoice!, amount: money }
actions:
  duplicate:
    on: Invoice
    copy: { status: draft, number: }
    with: [lines]
  take:
    on: Invoice
    set: { handler: ME() }
`,
  }).ir;
  if (!ir) throw new Error("invalid spec");
  const sentences = (name: string) =>
    summarize(ir, undefined, emptyContent()).find((s) => s.concept === `action:${name}`)?.sentences;
  expect(sentences("duplicate")).toEqual([
    "Copies an invoice and its lines. On the copy, sets the status to draft. Asks you for “Number”.",
  ]);
  expect(sentences("take")).toEqual(["Changes the handler to whoever presses it."]);
});

test("what other programs may reach is said with sign-in and access", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status }
models:
  Component:
    fields: { name: string! }
  Incident:
    fields: { title: string!, status: investigating | resolved }
actions:
  resolve: { on: Incident, when: { status: investigating }, set: { status: resolved } }
pages:
  incidents: { crud: Incident, actions: [resolve] }
  components: { crud: Component }
`,
  });
  if (!ir) throw new Error("the spec is invalid");
  const sentences = (api: string) => {
    const { auth } = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n${api}`,
      },
      ir,
    );
    return summarize(ir, auth, emptyContent()).find((s) => s.concept === "auth")?.sentences ?? [];
  };
  expect(sentences("api: { models: [Component, Incident], actions: [resolve] }\n")).toContain(
    "Other programs can read and change components and incidents with a secret key, and can use “Resolve”.",
  );
  expect(sentences("api: { models: all, assistants: true }\n")).toContain(
    "Other programs can read and change every kind of record, also ones added later, with a secret key. AI assistants can use it too.",
  );
  expect(sentences("").join(" ")).not.toContain("Other programs");
});

test("files reviewed before others see them, and the review page, in plain words", () => {
  const text = `smithable: 0.1
app: { name: Market }
models:
  Listing:
    fields: { title: string!, photo: picture!, contract: file }
    review: all
pages:
  listings: { crud: Listing }
  moderation: { review: all }
`;
  const ir = validateSpec({ path: "smithable.yml", text }).ir;
  if (!ir) throw new Error("invalid spec");
  const sections = summarize(ir, undefined, emptyContent());
  expect(sections.find((s) => s.concept === "model:Listing")?.sentences).toContain(
    "Photos and contracts of listings are reviewed before others see them; others see a listing only once its photo is approved.",
  );
  expect(sections.find((s) => s.concept === "pages")?.sentences.join("\n")).toContain(
    "the pictures and files waiting for review, to approve or reject",
  );
});

test("in another language the summary quotes the app's texts instead of bending them", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Elbolaget }
models:
  News:
    fields:
      title: string!
      kind: outage | notice
pages:
  arenden: { crud: News }
`,
  }).ir;
  if (!ir) throw new Error("invalid spec");
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: `smithableContent: 0.1
language: sv
models:
  News:
    label: Nyhet
    pluralLabel: Nyheter
    fields:
      title: { label: Rubrik }
      kind: { label: Typ, values: { outage: Avbrott, notice: Meddelande } }
`,
    },
    ir,
  ).content;
  const sections = summarize(ir, undefined, content);
  const text = sections.flatMap((s) => [s.title, ...s.sentences]).join("\n");
  expect(text).toContain("a field “Rubrik” (required)");
  expect(text).toContain("“Avbrott” or “Meddelande”");
  expect(text).toContain("Nyheter");
  expect(text).not.toMatch(/newses|a rubrik|Arenden/);
});

test("Ask in the summary: who, its name from the content file, and its voice", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Order:\n    fields: { number: string! }\npages:\n  orders: { crud: Order }\n",
  });
  if (!ir) throw new Error("the spec is invalid");
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all, staff: { pages: all } }\ndefaultRole: staff\nassistant: { for: signed-in }\n",
    },
    ir,
  ).auth;
  const content = validateContent(
    { path: "smithable.content.yml", text: "smithableContent: 0.1\nassistant: { name: Nova }\n" },
    ir,
  ).content;
  const said = (voice?: "plain" | "friendly" | "formal") =>
    summarize(ir, auth, content, [], voice ? { assistant: { voice, dictation: false } } : undefined)
      .find((s) => s.concept === "auth")
      ?.sentences.join(" ");
  expect(said()).toContain(
    "Everyone who signs in can ask the app questions as Nova; the answers never change anything. It answers plainly.",
  );
  expect(said("formal")).toContain("It answers formally.");
});

test("a field's rules on the record are said with it: who fills it, when it is fixed or required", () => {
  const text = file("smithable.yml").replace(
    "      total: money!\n",
    "      total: { type: money!, locked: { status: [shipped, cancelled] } }\n      trackingCode: { type: string, required: { status: shipped } }\n      handledBy: { type: User, by: app, default: ME() }\n",
  );
  const ir = validateSpec({ path: "smithable.yml", text }).ir;
  if (!ir) throw new Error("invalid spec");
  const auth = validateAuth({ path: "smithable.auth.yml", text: file("smithable.auth.yml") }).auth;
  const lines =
    summarize(ir, auth, emptyContent()).find((s) => s.concept === "model:Order")?.sentences ?? [];
  const said = lines.join("\n");
  expect(said).toContain("cannot be changed when status is shipped or cancelled");
  expect(said).toContain("required when status is shipped");
  expect(said).toContain("whoever adds it by default, not on the form");
});

test("a list shown as a conversation is said on its page", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: 'smithable: 0.1\napp: { name: Desk }\nmodels:\n  SupportCase:\n    fields: { subject: string!, messages: "Message[]" }\n  Message:\n    fields: { content: text!, supportCase: SupportCase! }\npages:\n  cases: { crud: SupportCase }\n',
  });
  if (!ir) throw new Error("the spec is invalid");
  const pages = (lists?: Record<string, "thread" | "table">) =>
    summarize(ir, undefined, emptyContent(), [], {
      assistant: { voice: "plain", dictation: false },
      pages: { cases: { lists } },
    })
      .find((s) => s.concept === "pages")
      ?.sentences.join(" ");
  expect(pages({ messages: "thread" })).toContain(
    "A support case's messages shown as a conversation with a reply box.",
  );
  expect(pages({ messages: "table" })).not.toContain("conversation");
});

test("a crud page's document is said with the fields it prints (record-documents.md §4)", () => {
  const text = file("smithable.yml")
    .split("    crud: Order\n")
    .join("    crud: Order\n    document: { show: [number, placedAt], totals: [total] }\n");
  const ir = validateSpec({ path: "smithable.yml", text }).ir;
  if (!ir) throw new Error("invalid spec");
  const pages = summarize(ir, undefined, emptyContent()).find((s) => s.concept === "pages");
  expect(pages?.sentences.find((s) => s.startsWith("- Orders"))).toContain(
    "An order can be printed or saved as PDF, with its number, placed time and total.",
  );
});

test("a booking's deadline in words: what it closes for who made it, and what it leaves open", () => {
  const said = (closes: string) =>
    JSON.stringify(
      summarize(
        validateSpec({
          path: "smithable.yml",
          text: `smithable: 0.1
app: { name: Barbers, timezone: Europe/Mariehamn }
models:
  Barber: { fields: { name: string! }, schedule: { hours: { mon-fri: "09:00-17:00" } } }
  Visit:
    fields: { barber: Barber!, startsAt: datetime!, minutes: int!, status: booked | cancelled }
    occupies: { resource: barber, starts: startsAt, duration: minutes, while: { status: booked }, ${closes} }
pages:
  visits: { crud: Visit }
`,
        }).ir as Parameters<typeof summarize>[0],
        validateAuth({
          path: "smithable.auth.yml",
          text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\n",
        }).auth as Parameters<typeof summarize>[1],
        emptyContent(),
      ),
    );
  expect(said("cancelUntil: 12h, closesChanges: true")).toContain(
    "Whoever made it can cancel it until 12 hours before, and from then on cannot move or delete it either.",
  );
  expect(said("cancelUntil: 12h")).toContain(
    "until 12 hours before, but can still move or delete it after that.",
  );
  expect(said("cancelTo: cancelled")).toContain("Whoever made it can cancel it until it starts.");
});

const words = (spec: string, auth: string) => {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
  if (!ir) throw new Error("invalid spec");
  const read = validateAuth({ path: "smithable.auth.yml", text: auth }, ir).auth;
  if (!read) throw new Error("invalid auth");
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: `smithableContent: 0.1
pages:
  menu: { title: Order from the truck }
  stops: { title: Where we are }
models:
  Employee: { label: Mentor }
  Repair: { fields: { status: { values: { ready: Ready to collect } } } }
`,
    },
    ir,
  ).content;
  return summarize(ir, read, content);
};

const truck = `smithable: 0.1
app: { name: Truck }
models:
  Person: { fields: { name: string! } }
  TimeOff: { fields: { day: date! } }
  Employee: { fields: { name: string! unique } }
  Repair:
    fields:
      status: received | ready
      estimate: { type: money, required: { status: ready } }
actions:
  take: { on: Repair, when: { status: received }, set: { status: ready } }
pages:
  menu: { crud: Repair }
  stops: { crud: Employee }
`;

test("access names what says otherwise, pages by title and records by their labels", () => {
  const said = words(
    truck,
    `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  staff: { pages: [menu, stops], read: [Employee] }
public: { pages: [menu, stops], read: [Employee] }
`,
  ).find((s) => s.concept === "auth")?.sentences;
  expect(said).toContain(
    "Unless a role or the public list below says otherwise, people see, change and delete only what they added.",
  );
  expect(said).toContain("- staff: opens the pages “Order from the truck” and “Where we are”.");
  expect(said).toContain("- staff: sees everyone's mentors.");
  expect(said).toContain(
    "Open to anyone without signing in: the pages “Order from the truck” and “Where we are”; reading mentors.",
  );
});

test("plurals, uniqueness and choices read as the app's own words", () => {
  const sections = words(
    truck,
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n",
  );
  const said = (concept: string) => sections.find((s) => s.concept === concept)?.sentences;
  expect(said("model:Person")?.[0]).toBe("People have:");
  expect(said("model:TimeOff")?.[0]).toBe("Times off have:");
  expect(said("model:Employee")).toContain("- a name (required, no two the same for one person)");
  expect(said("model:Repair")).toContain(
    "- an estimate (an amount, required when status is ready to collect)",
  );
});

test("payments, messages, timers and buttons use the app's own words", () => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: "0.1"
app: { name: Verkstad, currency: SEK }
models:
  Order:
    fields:
      title: string!
      mail: email
      keeper: User
      due: date
      urgent: bool
      total: money!
      status: { type: waiting | ready | paid, by: app }
    ownedBy: keeper
actions:
  finish: { on: Order, set: { status: ready, urgent: false }, when: { status: waiting } }
payments:
  pay: { on: Order, amount: total, when: { status: ready }, paid: { set: { status: paid } } }
timers:
  remind: { on: Order, at: "1 day before due", where: { status: ready } }
  morning: { every: day, at: "07:00" }
outgoing:
  remind: { when: remind, to: mail, recipient: owner }
  list: { when: morning, to: mail, recipient: admin, list: { model: Order, where: { status: ready }, columns: [title, due] } }
incoming:
  support:
    create: Order
    as: admin
    mail: true
    fields: { from: mail, subject: title, body: title }
pages:
  orders: { crud: Order }
`,
  });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  const { content } = validateContent(
    {
      path: "smithable.content.yml",
      text: `smithableContent: 0.1
language: sv
models:
  Order:
    label: Beställning
    pluralLabel: Beställningar
    fields:
      due: { label: Klar senast }
      urgent: { label: Bråttom }
      status: { label: Läge, values: { waiting: Väntar, ready: Klar, paid: Betald } }
actions:
  finish: { label: Färdig }
`,
    },
    ir,
  );
  const text = summarize(ir, undefined, content)
    .flatMap((s) => [s.title, ...s.sentences])
    .join("\n");
  for (const line of [
    "A “Beställning” can be paid while it is “Klar”; once paid, its “Läge” becomes “Betald”.",
    "(a day before the “Klar senast” of a “Beställning”, where “Läge” is “Klar”): mails its owner.",
    "mails the administrators the newest “Beställningar” where “Läge” is “Klar”, with title and “Klar senast”. With nothing to send, no mail goes.",
    "Changes the “Läge” to “Klar” and “Bråttom” to no. Possible for a “Beställning” that is “Väntar”.",
    "A “Beställning” belongs to its keeper.",
  ])
    expect(text).toContain(line);
  expect(text).not.toMatch(/““|””|”s\b|”'s|\bwaiting\b|\bready\b|becomes paid/);
});

test("a formula's condition on a yes/no field, says it is yes", () => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Orders }
models:
  Order:
    fields:
      rush: bool
      price: money
      fee: { type: money, formula: "IF(rush, price, 0)" }
      ready: { type: bool, formula: "AND(rush, price > 0)" }
`,
  });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  const order = summarize(ir).find((s) => s.concept === "model:Order");
  expect(order?.sentences).toEqual(
    expect.arrayContaining([
      "Fee: the price if rush is yes, otherwise 0.",
      "Ready: rush is yes and the price is more than 0.",
    ]),
  );
});

test("a list mail by a date that is no deadline names the field as a name", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Classes }
models:
  Session: { fields: { name: string!, startsAt: datetime! } }
  Booking: { fields: { session: Session! } }
timers:
  morning: { every: day, at: "06:30" }
outgoing:
  coming: { when: morning, to: mail, recipient: admin, list: { model: Booking, when: session.startsAt, within: 2 weeks, columns: [session] } }
`,
  }).ir;
  if (!ir) throw new Error("invalid spec");
  const { content } = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\nmodels: { Session: { fields: { startsAt: { label: Begins } } } }\n",
    },
    ir,
  );
  const said = summarize(ir, undefined, content).find((s) => s.concept === "outgoing:coming");
  expect(said?.sentences[0]).toContain(
    "the bookings whose session's “Begins” falls within 13 days from now, or earlier, with session.",
  );
});

test("the order summary distinguishes a message from a decision", async () => {
  const { default: text } = await import("../../../examples/kiosk/smithable.yml?raw");
  const ir = validateSpec({ path: "smithable.yml", text }).ir;
  if (!ir) throw new Error("invalid kiosk");
  expect(
    summarize(ir)
      .find((s) => s.concept === "pages")
      ?.sentences.join(" "),
  ).toContain(
    "Staff can open or close orders using Opening. A message without a decision leaves ordering unchanged",
  );
});
