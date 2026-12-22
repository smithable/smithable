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
  kept: [] as Record<string, unknown>[],
  audited: [] as unknown[],
  logged: [] as unknown[],
  refuse: false,
}));
vi.mock("#/db", () => ({ db: {} }));
vi.mock("../templates/src/kit/audit.server", () => ({
  audit: (_tx: unknown, _viewer: unknown, line: unknown) => m.audited.push(line),
}));
vi.mock("../templates/src/kit/log.server", () => ({
  log: { error: (...said: unknown[]) => m.logged.push(said) },
}));
vi.mock("../templates/src/kit/mail", () => ({
  refusedBy: () => "EENVELOPE 550",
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

function app(contact: string, more = "") {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Joinery }
models:
  Project:
    fields: { title: string! }
  Enquiry:
    fields: { project: Project, name: string!, email: email!, message: text! }
pages:
  projects:
    crud: Project
    contact: ${contact}
${more}`,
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
async function contactOf(page: string, viewer: object | null = null) {
  const source = /const contactProject = [\s\S]*?\n {2}\}\);\n/.exec(page)?.[0] ?? "";
  const kit = (await import(kitPath)) as Record<string, unknown>;
  const z = { object: () => z, int: () => z, email: () => z } as Record<string, () => unknown>;
  for (const k of ["string", "trim", "min", "max", "optional"]) z[k] = () => z;
  const chain = { validator: () => chain, handler: (run: unknown) => run };
  const row = { id: 3, title: "Porch" };
  const stands: Record<string, unknown> = {
    ...kit,
    z,
    createServerFn: () => chain,
    currentViewer: async () => viewer,
    writeAllowed: () => {},
    getRequestHeaders: () => ({}),
    mailConfigured: () => true,
    user: { email: 0, id: 0 },
    eq: () => 0,
    db: {
      select: () => ({
        from: () => ({ where: () => ({ get: () => ({ email: "owner@shop.example" }) }) }),
      }),
    },
    projectData: { get: async () => row, ownerOf: () => "u1" },
    enquiryData: {
      create: async (_viewer: unknown, values: Record<string, unknown>) => {
        m.did.push("kept");
        m.kept.push(values);
        return { id: 40 };
      },
    },
    queueContact: () => m.did.push("queued"),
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
  Object.assign(m, { did: [], kept: [], audited: [], logged: [], refuse: false });
});

test("a kept message is kept before its mail is sent, once however often it is pressed", async () => {
  const contact = await contactOf(pageOf(app("{ to: owner, keep: Enquiry }")));
  const answers = await Promise.all([contact({ data }), contact({ data })]);
  await contact({ data });
  expect(answers).toEqual([
    { sent: true, kept: false },
    { sent: true, kept: false },
  ]);
  expect(m.did).toEqual(["kept", "mail owner@shop.example"]);
  // Changed and sent again, it is another message.
  await contact({ data: { ...data, message: "And the door?" } });
  expect(m.did).toHaveLength(4);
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
  expect(pageOf(files)).not.toMatch(/mailOwner|ownerOf|queueContact|cannot be reached/);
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

test("a landing form leaves out the reference a record's page fills", () => {
  const home = "  home: { route: /, landing: { contact: { form: Enquiry } } }\n";
  const route = app("{ keep: Enquiry }", home).find((f) => f.path === "src/routes/index.tsx");
  expect(route?.content).toContain("options={{ projectId: null }}");
  expect(route?.content).toContain("await createEnquiry({ data: values })");
});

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
  expect(m.did).toEqual(["kept", "mail owner@shop.example"]);
  await (await contactOf(page, { id: "u2", name: "Karin", email: "k@home.example" }))({ data });
  expect(m.did).toHaveLength(4);
});

test("a mail that is refused leaves the message kept, the sender thanked and Activity told", async () => {
  m.refuse = true;
  const contact = await contactOf(pageOf(app("{ to: owner, keep: Enquiry }")));
  expect(await contact({ data })).toEqual({ sent: true, kept: false });
  expect(m.did).toEqual(["kept", "mail owner@shop.example"]);
  expect(m.audited).toEqual([
    {
      action: "mail not sent",
      model: "Enquiry",
      record: 40,
      details: { outgoing: "contact", error: "EENVELOPE 550" },
    },
  ]);
  expect(JSON.stringify(m.logged)).not.toMatch(/@|porch|mail\.internal/i);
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

test("an app with an outbox sends a kept message's mail from it, and keeps no other there", async () => {
  const outgoing =
    "outgoing:\n  projectMade: { when: Project created, to: mail, recipient: owner }\n";
  const kept = pageOf(app("{ to: owner, keep: Enquiry }", outgoing));
  await (await contactOf(kept))({ data });
  expect(m.did).toEqual(["kept", "queued"]);
  expect(kept).toContain('import { queueContact } from "#/kit/outgoing.server";');
  expect(pageOf(app("owner", outgoing))).not.toContain("queueContact");
  expect(pageOf(app("{ to: owner, keep: Enquiry }"))).not.toContain("queueContact");
});
