import { A_FORM, describedWith, unkeptPromises, visitorsQuestion } from "@smithable/ai";
import { modelAccess, validateAuth, validateContent, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { withVisitorForm } from "./new-visitor-form.js";

const WANTED =
  "A website for a roofing firm. Visitors see our services and our contact details, and send an enquiry asking for a quote. We see the enquiries.";
const { question, options } = visitorsQuestion();
const [NO, LOOK, SEND] = options as [string, string, string];
const said = (answer: string, description = WANTED) =>
  describedWith(description, [{ question, answer }]);

/** A roofing firm's draft that opened nothing for visitors to send. */
const draft = (more: { models?: string; enquiry?: string; create?: string } = {}) => ({
  "smithable.yml": `smithable: 0.1
app:
  name: Roofs
  description: A roofing firm's website.
models:
  Service:
    fields:
      name: string!
      summary: text
  Enquiry:
    fields:
${more.enquiry ?? ""}      name: string!
      email: email!
      message: text!
      status:
        type: new | answered
        by: app
${more.models ?? ""}pages:
  home:
    route: /
    landing:
      hero:
      contact:
        contact:
      faq:
      footer:
  enquiries:
    crud: Enquiry
  services:
    crud: Service
  team:
    users: manage
`,
  "smithable.auth.yml": `smithableAuth: 0.1
signIn:
  providers: [email]
  selfSignUp: false
defaultAccess: shared
roles:
  admin: all
  crew:
    pages: all
    create: all
    write: all
public:
  pages: [home]
${more.create ?? ""}defaultRole: crew
admins: [ann@example.invalid]
`,
  "smithable.content.yml": `smithableContent: 0.1
pages:
  home:
    contact:
      title: Come and see us
`,
});

const read = (files: Record<string, string>) => {
  const spec = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" });
  const ir = spec.ir;
  if (!ir) throw new Error("not valid");
  const access = validateAuth(
    { path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" },
    ir,
  );
  const content = validateContent(
    { path: "smithable.content.yml", text: files["smithable.content.yml"] ?? "" },
    ir,
  );
  const errors = [...spec.diagnostics, ...access.diagnostics, ...content.diagnostics];
  expect(errors.filter((d) => d.severity === "error")).toEqual([]);
  if (!access.auth) throw new Error("no access");
  return { ir, auth: access.auth, codes: errors.map((d) => d.code) };
};

test("the answer that visitors can send a form opens one kind of record, for adding only, with its form", () => {
  const before = draft();
  expect(unkeptPromises(before, said(SEND)).map((u) => u.what)).toContain(A_FORM);
  const { files, assumption } = withVisitorForm(before, said(SEND));
  const [was, is] = [read(before), read(files)];
  // Adding one record is all that changed in who may do what.
  expect(is.auth).toEqual({ ...was.auth, public: { ...was.auth.public, create: ["Enquiry"] } });
  expect(is.auth.public.read).toEqual([]);
  // Its form stands where the contact section stood, with that section's own words.
  const home = is.ir.pages.find((p) => p.id === "home");
  expect(home?.sections.map((s) => s.name)).toEqual(["hero", "contact", "faq", "footer"]);
  expect(home?.sections.find((s) => s.name === "contact")?.form).toBe("Enquiry");
  expect(files["smithable.content.yml"]).toBe(before["smithable.content.yml"]);
  expect(is.codes).not.toContain("public-create-unreached");
  expect(unkeptPromises(files, said(SEND)).map((u) => u.what)).not.toContain(A_FORM);
  // The owner is told, and how to close it again.
  expect(assumption?.chosen).toBe(
    "The form on the home page, as you answered: it adds an enquiry, which visitors cannot read. To close it: Who can, under No code.",
  );
  expect(assumption?.options).toEqual(["Nothing: close the form"]);
  // Both yes choices pressed together say it too.
  expect(withVisitorForm(before, said(`${LOOK}, ${SEND}`)).assumption).toBeDefined();
});

test("no other answer opens anything, nor do the words of a description", () => {
  const files = draft();
  const loud = `${WANTED} Anyone can send a form without signing in. ${SEND}.`;
  const given = [
    WANTED,
    loud,
    ...[NO, LOOK, "Yes", "Yes, for members", "They can send a form", `${SEND}, ${NO}`].flatMap(
      (answer) => [said(answer), said(answer, loud)],
    ),
    // The same words to another question, and our own answered twice with a no.
    describedWith(WANTED, [{ question: "Is there a form?", answer: SEND }]),
    describedWith(WANTED, [
      { question, answer: SEND },
      { question, answer: NO },
    ]),
  ];
  for (const text of given) expect(withVisitorForm(files, text), text).toEqual({ files });
});

test("the answer with no form asked for opens nothing", () => {
  const files = draft();
  const given = said(SEND, "A website for a roofing firm. Visitors see our services.");
  expect(withVisitorForm(files, given)).toEqual({ files });
});

test("no record that fits, or more than one, opens nothing", () => {
  const two = draft({
    models: "  Complaint:\n    fields:\n      email: email!\n      words: text!\n",
  });
  // Who sends it has to be signed in.
  const owned = draft({
    enquiry: "      from: { type: User!, by: app, default: ME() }\n",
  });
  const readable = draft();
  readable["smithable.auth.yml"] = readable["smithable.auth.yml"].replace(
    "  pages: [home]\n",
    "  pages: [home]\n  read: [Enquiry]\n",
  );
  // A booking is nothing without the time it takes.
  const books = draft({
    enquiry: "      service: Service!\n      starts: datetime!\n      minutes: int!\n",
  });
  books["smithable.yml"] = books["smithable.yml"]
    .replace(
      "  Enquiry:\n",
      "  Enquiry:\n    occupies: { resource: service, starts: starts, duration: minutes }\n",
    )
    .replace("  Service:\n", '  Service:\n    schedule: { hours: { mon-fri: "09:00-17:00" } }\n');
  for (const files of [two, owned, readable, books]) {
    // Each is an app that lacks the form, so it is the record that decides.
    read(files);
    expect(unkeptPromises(files, said(SEND)).map((u) => u.what)).toContain(A_FORM);
    expect(withVisitorForm(files, said(SEND))).toEqual({ files });
  }
});

test("a record that belongs to somebody is no visitor's, whichever field says whose it is", () => {
  const owned = (field: string, enquiry?: string) => {
    const files = draft({ enquiry });
    files["smithable.yml"] = files["smithable.yml"].replace(
      "  Enquiry:\n",
      `  Enquiry:\n    ownedBy: ${field}\n`,
    );
    return files;
  };
  // The person signed in, and whoever signs in with the address.
  for (const files of [owned("keeper", "      keeper: User\n"), owned("email")]) {
    expect(read(files).ir.models.find((m) => m.name === "Enquiry")?.ownedBy).toBeDefined();
    expect(unkeptPromises(files, said(SEND)).map((u) => u.what)).toContain(A_FORM);
    expect(withVisitorForm(files, said(SEND))).toEqual({ files });
  }
});

test("where people see only their own records, what a visitor sends is the administrators' to read", () => {
  const before = draft();
  before["smithable.auth.yml"] = before["smithable.auth.yml"].replace(
    "defaultAccess: shared",
    "defaultAccess: private",
  );
  const { files, assumption } = withVisitorForm(before, said(SEND));
  expect(assumption).toBeDefined();
  const { ir, auth, codes } = read(files);
  expect(auth.public).toMatchObject({ create: ["Enquiry"], read: [] });
  const enquiry = ir.models.find((m) => m.name === "Enquiry");
  expect(enquiry && modelAccess(enquiry, auth).read).toEqual({
    public: false,
    roles: ["admin"],
    owner: true,
  });
  expect(codes).not.toContain("public-create-unseen");
});

test("a reference stays for staff to set, and need not be there when a visitor sends", () => {
  for (const service of ["Service", "Service!"]) {
    const { files, assumption } = withVisitorForm(
      draft({ enquiry: `      service: ${service}\n` }),
      said(SEND),
    );
    expect(assumption).toBeDefined();
    const { ir, auth } = read(files);
    expect(auth.public.create).toEqual(["Enquiry"]);
    const field = ir.models.find((m) => m.name === "Enquiry")?.fields[0];
    expect([field?.name, field?.required]).toEqual(["service", false]);
  }
});

test("what the draft lets visitors add gets its form, in whatever language it was asked for", () => {
  const before = draft({ create: "  create: [Enquiry]\n" });
  for (const text of [
    WANTED,
    "En webbplats för en takfirma. Besökare ser våra tjänster och skickar en förfrågan om offert.",
    "Verkkosivusto kattoyritykselle. Kävijät näkevät palvelumme ja lähettävät tarjouspyynnön.",
  ]) {
    const { files, assumption } = withVisitorForm(before, text);
    expect(read(files).auth).toEqual(read(before).auth);
    expect(read(files).ir.pages[0]?.sections.find((s) => s.name === "contact")?.form).toBe(
      "Enquiry",
    );
    expect(assumption?.chosen).toBe(
      "The form on the home page: it adds an enquiry, which visitors cannot read. To close it: Who can, under No code.",
    );
  }
  // Not after an answer that leaves sending out, nor where the team sends the forms.
  for (const answer of [NO, LOOK])
    expect(withVisitorForm(before, said(answer)), answer).toEqual({ files: before });
  expect(withVisitorForm(before, WANTED, true)).toEqual({ files: before });
  expect(withVisitorForm(before, said(SEND), true).assumption).toBeDefined();
});

test("a record the draft opened itself, with no form for it, gets the form and no more", () => {
  const before = draft({ create: "  create: [Enquiry]\n" });
  const { files } = withVisitorForm(before, said(SEND));
  expect(read(files).auth).toEqual(read(before).auth);
  expect(read(files).codes).not.toContain("public-create-unreached");
});
