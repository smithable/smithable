// T4652: the server function a record page's contact form calls, run as it is generated: what is
// kept, what is sent and in which order, with the kit's own contact.server.ts.
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { beforeEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

const m = vi.hoisted(() => ({
  did: [] as string[],
  texts: [] as string[],
  kept: [] as Record<string, unknown>[],
  audited: [] as unknown[],
  logged: [] as unknown[],
  refuse: false,
  closed: false,
}));
vi.mock("#/db", () => ({ db: {} }));
vi.mock("../templates/src/kit/audit.server", () => ({
  audit: (_tx: unknown, _viewer: unknown, line: unknown) => m.audited.push(line),
}));
vi.mock("../templates/src/kit/log.server", () => ({
  log: { error: (...said: unknown[]) => m.logged.push(said) },
}));
vi.mock("../templates/src/kit/mail", () => ({
  refusedBy: (error: { code: string }) => error.code,
  async sendMail(mail: { to: string }) {
    m.did.push(`mail ${mail.to}`);
    if (m.refuse)
      throw Object.assign(new Error("550 owner@shop.example unknown at mail.internal"), {
        code: "EENVELOPE",
        responseCode: 550,
      });
  },
}));
const kitPath: string = "../templates/src/kit/contact.server.ts";
const numberDisplayPath: string = "../templates/src/kit/number-display.ts";

function app(contact: string, more = "", fields = "", less = "") {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Joinery }
models:
  Project:
    fields: { title: string! }
  Enquiry:
    fields: { project: Project, name: string!, email: email!, message: text!${fields} }
pages:
  projects:
    crud: Project
    contact: ${contact}
${more}`.replace(less && `, ${less}`, ""),
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
    },
    ir,
  ).auth as AuthIR;
  return generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
}
const pageOf = (files: ReturnType<typeof app>) =>
  files.find((f) => f.path === "src/routes/projects/$id.tsx")?.content ?? "";

/** The page's server function, its imports stood in; the kit's part is the kit's own. */
async function contactOf(
  page: string,
  viewer: object | null = null,
  owner: string | undefined = "owner@shop.example",
  headers = new Headers(),
) {
  // Run as JavaScript: the types of its inner functions are left out.
  const source = (/const contactProject = [\s\S]*?\n {2}\}\);\n/.exec(page)?.[0] ?? "").replace(
    /\b(path|more|page|id): (?:string \| undefined|string|number)\b/g,
    "$1",
  );
  const kit = (await import(kitPath)) as Record<string, unknown>;
  const { numberLocaleFrom, requestNumberLocale } = (await import(numberDisplayPath)) as {
    numberLocaleFrom(source: () => string): void;
    requestNumberLocale(headers: Headers): string;
  };
  numberLocaleFrom(() => requestNumberLocale(headers));
  const z = { object: () => z, int: () => z, email: () => z } as Record<string, () => unknown>;
  for (const k of ["string", "trim", "min", "max", "optional"]) z[k] = () => z;
  const chain = { validator: () => chain, handler: (run: unknown) => run };
  const row = { id: 3, title: "Porch" };
  const words: string = "../templates/src/kit/words/en.ts";
  const stands: Record<string, unknown> = {
    ...kit,
    w: ((await import(words)) as { w: unknown }).w,
    projectUi: { label: "Project" },
    z,
    createServerFn: () => chain,
    currentViewer: async () => viewer,
    writeAllowed: () => {},
    getRequestHeaders: () => headers,
    mailConfigured: () => true,
    user: { email: 0, id: 0 },
    eq: () => 0,
    db: {
      select: () => ({
        from: () => ({ where: () => ({ get: () => (owner ? { email: owner } : undefined) }) }),
      }),
    },
    // Where the owner opens the records: on both pages, or on neither.
    pageFor: (model: string) =>
      m.closed ? undefined : { Project: "/projects/", Enquiry: "/enquiries/" }[model],
    projectData: { get: async () => row, ownerOf: () => "u1" },
    enquiryData: {
      create: async (_viewer: unknown, values: Record<string, unknown>) => {
        m.did.push("kept");
        m.kept.push(values);
        return { id: 40, ...values };
      },
    },
    queueContact: (mail: { to: string; text: string }) => {
      m.did.push(`queued ${mail.to}`);
      m.texts.push(mail.text);
      if (m.refuse)
        throw Object.assign(new Error("disk of owner@shop.example"), { code: "SQLITE_FULL" });
    },
    keptUi: {
      fields: [
        { name: "phone", label: "Phone", kind: "string" },
        { name: "visits", label: "Home visit", kind: "bool" },
        { name: "area", label: "Area", kind: "decimal", numberFormat: 2 },
      ],
    },
    app: { name: "Joinery", currency: "EUR" },
    keptSchema: { omit: () => ({ extend: () => z }) },
  };
  return new Function(...Object.keys(stands), `${source}; return contactProject;`)(
    ...Object.values(stands),
  ) as (request: { data: Record<string, unknown> }) => Promise<unknown>;
}
const data = {
  id: 3,
  _once: "one",
  name: "Karin",
  email: "karin@home.example",
  message: "Paint our porch?",
};

beforeEach(() => {
  vi.resetModules();
  Object.assign(m, {
    did: [],
    texts: [],
    kept: [],
    audited: [],
    logged: [],
    refuse: false,
    closed: false,
  });
});

test("a kept message is kept before its mail is sent, once however often it is pressed", async () => {
  const contact = await contactOf(pageOf(app("{ to: owner, keep: Enquiry }")));
  const answers = await Promise.all([contact({ data }), contact({ data })]);
  await contact({ data });
  expect(answers).toEqual([
    { sent: true, kept: false },
    { sent: true, kept: false },
  ]);
  expect(m.did).toEqual(["kept", "queued owner@shop.example"]);
  // Changed and sent again, it is another message.
  await contact({ data: { ...data, message: "And the door?" } });
  expect(m.did).toHaveLength(4);
});

test("the owner sees the fallback number format when the contact form names the visitor's region", async () => {
  const page = pageOf(
    app("{ to: owner, keep: Enquiry }", "", ", area: { type: decimal, numberFormat: 2 }"),
  );
  const headers = new Headers({ "Accept-Language": "sv-SE" });
  const contact = await contactOf(page, null, "owner@shop.example", headers);
  await contact({ data: { ...data, area: 1234.5 } });
  expect(m.kept[0]?.area).toBe(1234.5);
  expect(m.did).toContain("queued owner@shop.example");
  expect(m.texts[0]).toContain("Area: 1,234.50");
});

test("with keep alone the message is only kept, once, and the app's outgoing entries tell of it", async () => {
  const told = "outgoing:\n  asked: { when: Enquiry created, to: mail, recipient: admin }\n";
  const files = app("{ keep: Enquiry }", told);
  const contact = await contactOf(pageOf(files));
  await Promise.all([contact({ data }), contact({ data })]);
  expect(m.did).toEqual(["kept"]);
  // Everything the sender wrote, and the record they wrote about.
  const { name, email, message } = data;
  expect(m.kept).toEqual([{ name, email, message, projectId: 3 }]);
  // No recipient is looked up, and the block says "Contact us" where the app has no words for it.
  expect(pageOf(files)).not.toMatch(/mailOwner|ownerOf|queueContact|cannotBeReached/);
  expect(pageOf(files)).toContain("title={w.contactUs}");
  expect(pageOf(files)).toMatch(/import \{[^}]*\bw\b[^}]*\} from "#\/kit\/words"/);
  // The page's history reads the database itself, and each name is imported once.
  for (const from of ["drizzle-orm", "#/db", "@tanstack/react-start"])
    expect(pageOf(files).split(`from "${from}";`), from).toHaveLength(2);
  // The kept record is made as any other: its creation is what the entry waits for.
  const file = (path: string) => files.find((f) => f.path === path)?.content;
  expect(file("src/generated/enquiry.server.ts")).toMatch(/outgoing\(tx, viewer, "Enquiry"/);
  expect(file("src/generated/outgoing.server.ts")).toContain("asked");
});

test.each(["{ keep: Enquiry }", "{ to: owner }"])(
  "a landing form leaves out a reference, filled by a record's page or not (%s)",
  (contact) => {
    const home = "  home: { route: /, landing: { contact: { form: Enquiry } } }\n";
    const files = app(contact, home);
    const file = (path: string) => files.find((f) => f.path === path)?.content;
    const route = file("src/routes/index.tsx");
    expect(route).toContain("options={{ projectId: null }}");
    expect(route).toContain("await createEnquiry({ data: values, headers: once })");
    // Sent all the same, it must be a record the sender may read: a visitor points at no other.
    const server = file("src/generated/enquiry.server.ts");
    expect(server).toMatch(
      /values\.projectId != null && .*!projectData\.canRead\(viewer, values\.projectId\)\)\s+throw new AccessDenied/,
    );
    expect(server).toContain("checkReferences(viewer, values);");
  },
);

test("two submissions of the same words are both kept and mailed, and so is one without an id", async () => {
  const contact = await contactOf(pageOf(app("{ to: owner, keep: Enquiry }")));
  await Promise.all([contact({ data }), contact({ data: { ...data, _once: "two" } })]);
  expect(m.did.filter((d) => d === "kept")).toHaveLength(2);
  const { _once, ...old } = data;
  await contact({ data: old });
  await contact({ data: old });
  expect(m.did.filter((d) => d === "kept")).toHaveLength(4);
  expect(m.did.filter((d) => d !== "kept")).toHaveLength(4);
});

test("signed in, a name and address the server replaces make no other submission; another viewer does", async () => {
  const page = pageOf(app("{ to: owner, keep: Enquiry }"));
  const contact = await contactOf(page, { id: "u1", name: "Karin", email: "k@home.example" });
  await contact({ data });
  await contact({ data: { ...data, name: "K", email: "other@home.example" } });
  expect(m.did).toEqual(["kept", "queued owner@shop.example"]);
  await (await contactOf(page, { id: "u2", name: "Karin", email: "k@home.example" }))({ data });
  expect(m.did).toHaveLength(4);
});

test("a mail that cannot be queued leaves the message kept, the sender thanked and Activity told", async () => {
  m.refuse = true;
  const contact = await contactOf(pageOf(app("{ to: owner, keep: Enquiry }")));
  expect(await contact({ data })).toEqual({ sent: true, kept: false });
  expect(m.did).toEqual(["kept", "queued owner@shop.example"]);
  expect(m.audited).toEqual([
    {
      action: "mail not sent",
      model: "Enquiry",
      record: 40,
      details: { outgoing: ":contact", error: "SQLITE_FULL" },
    },
  ]);
  expect(JSON.stringify(m.logged)).not.toMatch(/@|porch|disk/i);
});

test("a message kept nowhere is refused in plain words, and may be sent again", async () => {
  m.refuse = true;
  const contact = await contactOf(pageOf(app("owner")));
  await expect(contact({ data })).rejects.toThrow(
    new Error("The message could not be sent, please try again later."),
  );
  m.refuse = false;
  expect(await contact({ data })).toEqual({ sent: true, kept: false });
  expect(m.did).toEqual(["mail owner@shop.example", "mail owner@shop.example"]);
});

test("a kept message is mailed with its own fields and page, and one nobody can be mailed about is kept too", async () => {
  const page = pageOf(app("{ to: owner, keep: Enquiry }", "", ", phone: phone, visits: bool"));
  const more = { ...data, phone: "040 123", visits: true };
  await (await contactOf(page))({ data: more });
  expect(m.texts[0]).toBe(
    "Karin (karin@home.example) wrote about “Porch”:\n\nPaint our porch?\n\nPhone: 040 123\nHome visit: Yes\n\n/projects/3\n",
  );
  // What was left empty is not listed.
  await (await contactOf(page))({ data: { ...data, _once: "two" } });
  expect(m.texts[1]).toContain("Paint our porch?\n\n/projects/3\n");
  // The kept record's own page, where it has one.
  const paged = pageOf(app("{ to: owner, keep: Enquiry }", "  enquiries: { crud: Enquiry }\n"));
  await (await contactOf(paged))({ data: { ...data, _once: "three" } });
  expect(m.texts[2]).toContain("\n\n/enquiries/40\n");
  // An owner whose role opens neither page gets the app's own address.
  m.closed = true;
  await (await contactOf(paged))({ data: { ...data, _once: "none" } });
  expect(m.texts[3]).toContain("Paint our porch?\n\n/\n");
  Object.assign(m, { did: [], audited: [] });
  const contact = await contactOf(page, null, "");
  expect(await contact({ data: { ...data, _once: "four" } })).toEqual({ sent: true, kept: false });
  expect(m.did).toEqual(["kept"]);
  expect(m.audited).toEqual([
    {
      action: "mail not sent",
      model: "Enquiry",
      record: 40,
      details: { outgoing: ":contact", error: "NO_ADDRESS" },
    },
  ]);
  // One the app keeps nowhere is refused, as before.
  await expect((await contactOf(pageOf(app("owner")), null, ""))({ data })).rejects.toThrow(
    "The owner cannot be reached.",
  );
});

test("with nobody to mail, a copy that lacks the sender's address or words is refused, not thanked for", () => {
  const without = (field: string) =>
    pageOf(app("{ to: owner, keep: Enquiry }", "", "", field)).includes("cannotBeReached");
  expect(without("message: text!")).toBe(true);
  expect(without("email: email!")).toBe(true);
  expect(without("")).toBe(false);
});

test("an app whose contact form keeps its message has the outbox: two tables more, and it starts by itself", () => {
  const of = (files: ReturnType<typeof app>, path: string) =>
    files.find((f) => f.path === path)?.content ?? "";
  const kept = app("{ to: owner, keep: Enquiry }");
  const without = app("owner");
  // The schema is the old one with the outbox's tables put in: nothing else is changed or left out.
  const tables = /export const outgoing(?:Mail|Call) = sqliteTable\([\s\S]*?\n\);\n\n/g;
  const schema = of(kept, "src/db/schema.ts");
  expect(schema.match(tables)).toHaveLength(2);
  expect(schema.replace(tables, "")).toBe(of(without, "src/db/schema.ts"));
  const clocks = "src/generated/clocks.server.ts";
  expect(of(kept, "src/routes/health.ts")).toContain('import("#/generated/clocks.server")');
  expect(of(kept, clocks)).toContain('import "#/kit/outgoing.server";');
  expect(of(without, clocks)).not.toContain("outgoing");
  expect(of(kept, "src/kit/outgoing.server.ts")).not.toBe("");
  // Telling from custom code needs the outgoing section's own targets.
  expect(of(kept, "src/kit/tell.server.ts")).toBe("");
  expect(of(without, "src/kit/outgoing.server.ts")).toBe("");
  // A block that only keeps mails nobody itself: no outbox and no tables for it.
  const only = app("{ keep: Enquiry }");
  expect(of(only, "src/kit/outgoing.server.ts")).toBe("");
  expect(of(only, "src/db/schema.ts")).not.toContain("outgoingMail");
  expect(of(only, clocks)).not.toContain("outgoing");
});
