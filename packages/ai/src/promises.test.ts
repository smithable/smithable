import { expect, test } from "vitest";
import { describedWith } from "./clarify.js";
import { draftProjectByOperations, weigh } from "./draft-operations.js";
import { photosToAdd, unkeptPromises } from "./promises.js";
import type { Provider } from "./provider.js";
import { visitorsQuestion } from "./read-description.js";
import { STARTER_TEXTS } from "./starter-descriptions.js";

// This test runs in Node, while the package's types target the browser.
type CpuUsage = { user: number; system: number };
declare const process: { threadCpuUsage(previous?: CpuUsage): CpuUsage };

const SPEC = `smithable: 0.1
app:
  name: Bare
pages:
  first:
    route: /
    landing:
      hero:
  crew:
    users: manage
`;
const AUTH = `smithableAuth: 0.1
signIn:
  providers: [email]
  selfSignUp: false
defaultAccess: shared
roles:
  admin:
  member:
defaultRole: member
admins: [owner@bare.example]
public:
  pages: [first]
`;
/** A site with nothing on it, so whatever a text promises is missing. */
const bare = { "smithable.yml": SPEC, "smithable.auth.yml": AUTH };
const names = (files: Record<string, string>, text: string, teamSendsForm?: boolean) =>
  unkeptPromises(files, text, teamSendsForm).map((u) => u.what);

const CONTACT = "your contact details";
const FORM = "a form for visitors to write to you";
const PHOTOS = "a place for photos";

const ROOFER =
  "A website for a roofing firm called Fairweather Roofing. Visitors see our services, a gallery of finished projects with photos and a page for each project, our contact details, and send an enquiry asking for a quote.";

test.each([
  [ROOFER, [CONTACT, FORM, PHOTOS, "a page for each project"]],
  ["A site for my bakery with our address, opening hours and a contact form.", [CONTACT, FORM]],
  ["A plumber's site. People can request a quote and see how to reach us.", [CONTACT, FORM]],
  ["Visitors can contact us through a form, and call or email us.", [CONTACT, FORM]],
  [
    "A cafe site with menu, about and contact pages, plus a FAQ.",
    ["the menu page", "the about page", "the contact page", "a FAQ"],
  ],
  ["A portfolio with an about page and a contact page.", ["the about page", "the contact page"]],
  [
    "Vår firmas webbplats med en sida om oss, bilder, öppettider och ett kontaktformulär.",
    [CONTACT, FORM, PHOTOS, "en sida om oss"],
  ],
  // Answers folded in: a question answered yes is a promise, with any other answer only the answer is.
  [
    "A kennel's site.\n\nAnswers:\n- Should visitors get a contact form? Yes\n- Should it show photos? No, only drawings",
    [FORM],
  ],
])("seen as promised: %s", (text, missing) => {
  expect(names(bare, text)).toEqual(missing);
});

test.each([
  "A public list of tools. We keep members with their contact details and phone.",
  "A public catalogue. Staff keep customers with contact details, and owner emergency contacts.",
  "A site without photos or a contact form.",
  "We don't need a blog or a contact form.",
  "Photos can come later. For now only a list of boats.",
  "A status page for our services.",
  "Build a one page site for my band, with a sign-up page and a login page.",
  "A page for customers to book a table, and a home page.",
  "I picture a simple site for boats, 20 to a page.",
  "A public site for our boats: our details and drawings are for members.",
  // A form its remedy would open to anyone, though the sentence gives it to those who sign in.
  "A public site for our club. Only signed-in staff can submit the enquiry form.",
  "A public site for our club, where members fill in a feedback form.",
  "Our club's public site. Add a contact form only signed-in members can use.",
  "Visitors read about our club. The contact form is members only.",
  "Visitors can browse, and staff can submit the contact form.",
  "The contact form is not for visitors.",
  "A public site for a club. Add a contact form. Only members may use it.",
  "A public site for a club. The contact form is invite-only.",
  "A public site for a club. Add a contact form. Members only.",
  "A public site for a club. Add a contact form. Only for signed-in members.",
  "A public site for a club. Add a contact form. Only members can see it.",
  "Visitors read our news. People send an enquiry. Only members can send one.",
  "Visitors read our news. People send an enquiry. Only members can send one to us.",
  "Visitors read our news. People send an enquiry. To send one, sign in first.",
  "Visitors read our news. People send an enquiry. You can send one to our team once signed in.",
  "Visitors read our news. People can send an enquiry to our team once signed in.",
  "Visitors read our news. People can send an enquiry, once signed in.",
  "Visitors read our news. Add a contact form, if they are signed in.",
  "A public site for a club, where editors have a contact form.",
  "A public site without photos and a contact form.",
  "Visitors can't read the FAQ.",
  "A public site for a paper. The contact form is for paying subscribers.",
  "A public site. Customers must authenticate before using the contact form.",
  "Visitors can browse the catalogue, but the FAQ is members only.",
  "A public site for a shop. Registered customers can submit the contact form.",
  "A public site for a club, with a FAQ for staff only.",
  "Visitors can browse the catalogue. The FAQ is for registered customers.",
  "Visitors send us an enquiry.\n\nAnswers:\n- Should visitors get a contact form? No",
  "Visitors can browse our catalogue. Our phone number is for staff only.",
  "Our catalogue lists each supplier's address and opening hours.",
  "A public site for a club. Visitors can't use the contact form.",
  "A public site with an internal feedback form.",
  "A public directory with each supplier's address and opening hours.",
  "A public shop. Staff manage supplier opening hours.",
  "A public directory of suppliers, with opening hours for each supplier.",
  "A public shop. Staff fill in the contact form for customers who phone.",
  "En hemsida för min hund utan bilder.",
])("not a promise: %s", (text) => {
  expect(names(bare, text)).toEqual([]);
});

// Who sends it is the model's reading (clarifyProject), never the rule's: words alone cannot tell.
test.each([
  "Visitors can browse the catalogue, and our volunteers submit the contact form.",
  "Visitors read our news and our new drivers can fill in the feedback form.",
  "A public site. Our volunteers send an enquiry when stock is low.",
  "Besökare ser katalogen, och våra volontärer kan skicka en förfrågan.",
  "Visitors can use the catalogue and our volunteers submit the contact form.",
  "Besökare kan använda katalogen och våra volontärer skickar en förfrågan.",
  "Besökare ser katalogen och våra volontärer brukar skicka en förfrågan.",
  "Visitors browse the catalogue, and our family submits the contact form.",
  "Visitors browse the catalogue, and our volunteers usually have to fill in the form.",
  "Visitors browse the catalogue, and our volunteers review and submit the contact form.",
  "Visitors browse the catalogue, and our family reviews and submits the contact form.",
  "Visitors browse, and our volunteer can review and submit the contact form.",
  "Visitors browse, and our volunteers read the rules and then fill in the contact form.",
  "Besökare ser katalogen, och våra volontärer granskar och skickar en förfrågan.",
  "Our volunteers submit the contact form while visitors browse the catalogue.",
  "Our volunteers submit the contact form, and visitors browse the catalogue.",
  "Våra volontärer skickar en förfrågan medan besökare ser katalogen.",
  "Visitors can browse the catalogue, and volunteers submit the contact form.",
  "Volunteers submit the contact form while visitors browse the catalogue.",
])("no form for visitors, read as the team's own to send: %s", (text) => {
  expect(names(bare, text, true)).toEqual([]);
});

test("a form read as the team's takes back that form alone, and never against an answer", () => {
  const text = "Visitors see our contact details, and our volunteers submit the contact form.";
  expect(names(bare, text)).toEqual([CONTACT, FORM]);
  expect(names(bare, text, true)).toEqual([CONTACT]);
  const { question, options } = visitorsQuestion();
  const send = options.find((o) => /form/i.test(o)) ?? "";
  expect(send).not.toBe("");
  for (const answer of [
    { question, answer: send },
    { question: "Should visitors get a contact form?", answer: "Yes" },
    { question: "Who else writes to you?", answer: "Visitors send an enquiry" },
  ])
    expect(names(bare, describedWith(text, [answer]), true)).toEqual([CONTACT, FORM]);
  const no = { question: "Should visitors get a contact form?", answer: "No" };
  expect(names(bare, describedWith(text, [no]), true)).toEqual([CONTACT]);
});

test("in an app for a team alone, contact details are its records'", () => {
  const closed = { ...bare, "smithable.auth.yml": AUTH.replace(/public:[\s\S]*$/, "") };
  expect(names(closed, "A CRM: contact details, address and phone of each customer.")).toEqual([]);
});

test("where people make their own account, an enquiry may be theirs once signed in", () => {
  const open = {
    ...bare,
    "smithable.auth.yml": AUTH.replace("selfSignUp: false", "selfSignUp: true"),
  };
  expect(names(open, "Neighbours sell things, and send an enquiry to the seller.")).toEqual([]);
  expect(names(open, "Neighbours sell things. There is a contact form.")).toEqual([FORM]);
  expect(names(open, "Neighbours sell things. Visitors send us an enquiry.")).toEqual([FORM]);
});

test("the app's own description is a promise too, but never of a form: a model wrote it", () => {
  const says = (description: string) => ({
    ...bare,
    "smithable.yml": SPEC.replace("  name: Bare", `  name: Bare\n  description: ${description}`),
  });
  expect(names(says("Our work, with photos."), "A site for boats.")).toEqual([PHOTOS]);
  expect(names(says("Our work, with a contact form."), "A site for boats.")).toEqual([]);
  const members = "A site for boats. The contact form is for members.";
  expect(names(says("Our work, with a contact form."), members)).toEqual([]);
});

test.each([
  // The hosted owner walk's own words (T5036).
  "A website for a roofing firm. Visitors see our services, and send an enquiry asking for a quote. We see the enquiries and get an e-mail for each.",
  "A roofer's site with a quote enquiry form, plus an enquiry book for the team.",
  "Visitors send us an enquiry, and the team follows it up.",
  "Our crew keeps the projects current. Visitors send us an enquiry.",
  "Visitors send an enquiry. Only staff can see it.",
  "Visitors send an enquiry, which only staff can read.",
  "Visitors send an enquiry that goes to the team.",
  "Visitors send an enquiry to our staff.",
  "Visitors send an enquiry. We send it on to the team.",
  "Visitors send an enquiry. We send it to our support team.",
  "Visitors send an enquiry to our friendly support team.",
  "Visitors send an enquiry to our team when the roof leaks.",
  "Visitors can send an enquiry that lands with our crew.",
  "Visitors send an enquiry, when signed in they see their orders.",
  "A site with a contact form. The form is sent to our sales staff.",
  "A site with a contact form. It is read by the team.",
  "A site with a contact form. Staff edit the news.",
  "A site for our firm. Visitors send an enquiry. The team signs in to read what came.",
  "Staff fill in a feedback form. There is also a contact form.",
  "Staff fill in a feedback form, and visitors get a contact form.",
  "Visitors get a contact form, and staff fill in a feedback form.",
  "Staff use the feedback form, and visitors use the contact form.",
  "The feedback form is for members. There is a contact form too.",
  "Staff use a feedback form and guests get a contact form.",
  "Personalen har ett offertformulär och besökare får ett kontaktformulär.",
  "Members have a feedback form, staff an enquiry form, and visitors a contact form.",
  "Visitors can send an enquiry if they need help from our team.",
  "Visitors can send an enquiry, if they need help from our team.",
  "Visitors use the contact form when they want our crew to call.",
  "Personalen loggar in. Besökare skickar en förfrågan, och personalen svarar.",
])("a word for the team silences only its own clause: %s", (text) => {
  expect(names(bare, text)).toEqual([FORM]);
});

test.each([
  "A public site for a club. A contact form, for members.",
  "A public site for a club. Add a contact form, members only.",
  "A public site for a club. Add a contact form, which only staff may open.",
  "Once signed in, visitors can send an enquiry.",
  "A public site for a club. Staff fill in a feedback form, and members get a contact form.",
  "A public site for a club. People can send an enquiry if they are on our team.",
  "When staff fill in the contact form, visitors read our news.",
  "A public site for a club with a contact form. The contact form is for members, the feedback form for staff.",
  "A public site for a club. Visitors send an enquiry. The enquiry form is for members only.",
  "A public site for a shop. Registered guests and clients can submit the contact form.",
  "Members can log in, read the news, and send an enquiry.",
  "Members get a calendar, a price list and a contact form.",
  "Visitors read our news. Add a contact form. Photos of boats too. The contact form is for members.",
])("said of the form itself in a clause beside it, it still does: %s", (text) => {
  expect(names(bare, text)).not.toContain(FORM);
});

test("the app's own description, which a model wrote, silences nothing the person asked for", () => {
  const says = (description: string) => ({
    ...bare,
    "smithable.yml": SPEC.replace("  name: Bare", `  name: Bare\n  description: ${description}`),
  });
  const asks = "Visitors send us an enquiry.";
  expect(names(says("A site with a contact form for the team."), asks)).toEqual([FORM]);
  expect(names(says("A site. The contact form is for members only."), asks)).toEqual([FORM]);
  // Nor does it promise visitors a form of the team's.
  expect(names(says("A site with a contact form for the team."), "A site for boats.")).toEqual([]);
});

/** The starters as they are, each against the description that makes it. */
const examples = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});
const starter = (name: string) =>
  Object.fromEntries(
    ["smithable.yml", "smithable.auth.yml", "smithable.content.yml"].map((file) => [
      file,
      examples[`../../../examples/${name}/${file}`] ?? "",
    ]),
  );

test("the starters keep what their descriptions promise", () => {
  const unkept = Object.entries(STARTER_TEXTS).flatMap(([name, { text }]) =>
    names(starter(name), text).map((what) => `${name}: ${what}`),
  );
  expect(unkept).toEqual([]);
});

test("a finished site with the roofer's parts keeps them, and each one taken out is named", () => {
  const text = ROOFER.replace("page for each project", "page for each job");
  const files = starter("painter");
  expect(names(files, text)).toEqual([]);
  const without = (file: string, from: string | RegExp, to: string) => {
    const changed = (files[file] ?? "").replace(from, to);
    expect(changed).not.toBe(files[file]);
    return names({ ...files, [file]: changed }, text);
  };
  // A form nobody may send is no form.
  expect(without("smithable.auth.yml", "create: [Enquiry]", "create: []")).toEqual([FORM]);
  // A place for the details with nothing in it: nothing to build, only the owner knows them.
  const [details, ...rest] = unkeptPromises(
    {
      ...files,
      "smithable.content.yml": (files["smithable.content.yml"] ?? "").replace(
        /^ {2}(address|phone|email): .*\n/gm,
        "",
      ),
    },
    text,
  );
  expect(rest).toEqual([]);
  expect(details).toEqual({
    what: CONTACT,
    needs: "there is a place for them, and I need your phone number or email address",
  });
});

test("each detail promised is asked for by itself: a town is no way to reach anyone", () => {
  const files = starter("painter");
  const content = files["smithable.content.yml"] ?? "";
  const town = {
    ...files,
    "smithable.content.yml": content.replace(/^ {2}(phone|email): .*\n/gm, ""),
  };
  const needs = (of: Record<string, string>, text: string) => unkeptPromises(of, text)[0]?.needs;
  expect(needs(town, "A painter's site with our address.")).toBeUndefined();
  expect(needs(town, "A painter's site with our contact details.")).toContain(
    "phone number or email",
  );
  expect(needs(files, "A painter's site with our phone, email and opening hours.")).toBe(
    "there is a place for them, and I need your opening hours",
  );
});

test("photos of what only staff see have a place where staff see them", () => {
  const files = {
    ...bare,
    "smithable.yml": SPEC.replace(
      "pages:\n",
      "models:\n  Inspection:\n    fields: { name: string!, photos: pictures }\npages:\n  inspections: { crud: Inspection }\n",
    ),
  };
  expect(names(files, "A public site. Staff attach photos to inspections.")).toEqual([]);
  expect(names(files, "A public site. Staff see photos of each inspection.")).toEqual([]);
  // Photos shown to visitors need a place visitors can see.
  expect(names(files, "A public site. Visitors see photos of our boats.")).toEqual([PHOTOS]);
});

test("photos with a place and no picture are named by their records", () => {
  const files = starter("painter");
  expect(photosToAdd(files, ROOFER, new Set())).toEqual(["Jobs"]);
  expect(photosToAdd(files, ROOFER, new Set(["Job"]))).toEqual([]);
  // A gallery with nothing in it has a place too, and shows none.
  const gallery = {
    ...bare,
    "smithable.yml": SPEC.replace("      hero:", "      hero:\n      gallery:"),
  };
  expect(names(gallery, "A site with photos of boats.")).toEqual([]);
  expect(photosToAdd(gallery, "A site with photos of boats.", new Set())).toEqual(["the gallery"]);
  expect(photosToAdd(files, "A painter's site.", new Set())).toEqual([]);
});

test("a form with no room for a message is not the form to write to the team", () => {
  /** A public page's form for one kind of record that visitors may add. */
  const site = (model: string, fields: string) => ({
    "smithable.yml": SPEC.replace(
      "pages:\n",
      `models:\n  Event:\n    fields: { name: string! }\n  ${model}:\n    fields: { ${fields} }\npages:\n`,
    ).replace("      hero:", `      hero:\n      contact: { form: ${model} }`),
    "smithable.auth.yml": `${AUTH}  create: [${model}]\n`,
  });
  const text = "A public site for a club, with a contact form.";
  const signUp = site("SignUp", "name: string!, email: email!, agreed: bool!");
  // Named, and no second form for it: only room to write, if that is what visitors write to the team.
  const [missing, ...rest] = unkeptPromises(signUp, text);
  expect(rest).toEqual([]);
  expect(missing?.what).toBe(FORM);
  expect(missing?.fix).toContain("already have a form for SignUp, with nowhere to write a message");
  expect(missing?.fix).not.toContain("addSection");
  // By what it asks for, whatever it is called.
  expect(names(site("SignUp", "name: string!, email: email!, message: text!"), text)).toEqual([]);
  expect(names(site("Lead", "name: string!, phone: phone!, job: string!"), text)).toEqual([]);
  // A line of text is no room, whatever it is called.
  expect(names(site("Lead", "name: string!, kind: roof | wall"), text)).toEqual([]);
  expect(names(site("Enquiry", "email: email!, message: string!"), text)).toEqual([FORM]);
  const person = "firstName: string!, lastName: string!, email: email!";
  expect(names(site("SignUp", person), text)).toEqual([FORM]);
  // A phone number is left to be called: that is a way to write to the team.
  expect(names(site("Callback", "name: string!, phone: phone!"), text)).toEqual([]);
  expect(names(site("Callback", "name: string!, phone: string!"), text)).toEqual([FORM]);
  for (const about of ["projectName", "companyName", "eventName", "subject", "ort"])
    expect(names(site("Enquiry", `email: email!, ${about}: string!`), text)).toEqual([FORM]);
  for (const own of ["name", "fullName", "contactName", "surname", "namn", "efternamn"])
    expect(names(site("SignUp", `email: email!, ${own}: string!`), text)).toEqual([FORM]);
  // Also where the email is kept as plain text.
  for (const reach of ["email", "emailAddress", "epost"])
    expect(names(site("SignUp", `name: string!, ${reach}: string!`), text)).toEqual([FORM]);
  // An enquiry with a form and no message gets the room, beside a sign-up that has no form yet.
  const enquiry = site("Enquiry", "email: email!");
  const both = {
    "smithable.yml": enquiry["smithable.yml"].replace(
      "models:\n",
      "models:\n  Newsletter:\n    fields: { email: email! }\n",
    ),
    "smithable.auth.yml": `${AUTH}  create: [Newsletter, Enquiry]\n`,
  };
  expect(unkeptPromises(both, text)[0]?.fix).toMatch(
    /^Visitors already have a form for Enquiry, .*\(addField, type text\) and add no other form\. /,
  );
  // The only page visitors open has its contact section in use: no second one is asked for there.
  expect(unkeptPromises(both, text)[0]?.fix).not.toContain("addSection");
});

/** The same forms with their fields named in four languages. */
const NAMED = {
  english: {
    name: "name",
    first: "firstName",
    last: "lastName",
    email: "email",
    message: "message",
  },
  swedish: {
    name: "namn",
    first: "fornamn",
    last: "efternamn",
    email: "epost",
    message: "meddelande",
  },
  german: {
    name: "name",
    first: "vorname",
    last: "nachname",
    email: "email",
    message: "nachricht",
  },
  finnish: {
    name: "nimi",
    first: "etunimi",
    last: "sukunimi",
    email: "sahkoposti",
    message: "viesti",
  },
};

test.each(Object.entries(NAMED))(
  "a form's fields say what it is by type, named in %s",
  (_, { name, first, last, email, message }) => {
    const text = "A public site for a club, with a contact form.";
    const site = (fields: string, create = "Entry", section = "contact: { form: Entry }") => ({
      "smithable.yml": SPEC.replace(
        "pages:\n",
        `models:\n  Entry:\n    fields: { ${fields} }\npages:\n`,
      ).replace("      hero:", `      hero:\n      ${section}`),
      "smithable.auth.yml": `${AUTH}  create: [${create}]\n`,
    });
    const contact = `${name}: string!, ${email}: email!, ${message}: text!`;
    expect(names(site(contact), text)).toEqual([]);
    // On a page only members open, on no page, and nobody may send it.
    const members = site(contact, "Entry", "");
    members["smithable.yml"] = members["smithable.yml"].replace(
      "pages:\n  first:",
      "pages:\n  inner:\n    route: /inner\n    landing:\n      contact: { form: Entry }\n  first:",
    );
    expect(names(members, text)).toEqual([FORM]);
    expect(names(site(contact, "Entry", ""), text)).toEqual([FORM]);
    expect(names(site(contact, ""), text)).toEqual([FORM]);
    // A newsletter's sign-up is no form to write in, whatever its names.
    for (const signUp of [
      `${name}: string!, ${email}: email!`,
      `${first}: string!, ${last}: string!, ${email}: email!`,
    ])
      expect(names(site(signUp), text)).toEqual([FORM]);
  },
);

test("a line of text is no room for a message, whatever it is called", () => {
  const form = (fields: string) => ({
    "smithable.yml": SPEC.replace(
      "pages:\n",
      `models:\n  Entry:\n    fields: { ${fields} }\npages:\n`,
    ).replace("      hero:", "      hero:\n      contact: { form: Entry }"),
    "smithable.auth.yml": `${AUTH}  create: [Entry]\n`,
  });
  const text = "A public site for a club, with a contact form.";
  for (const said of ["message", "subject", "nachricht", "phone"])
    expect(names(form(`email: email!, ${said}: string!`), text)).toEqual([FORM]);
  // The one line beside the title is made long; two are left to the model to add to.
  const [one] = unkeptPromises(form("name: string!, email: email!, viesti: string!"), text);
  expect(one?.fix).toContain("Entry's viesti is one line, too short for a message.");
  // Either the line is made long or a field is added, never both asked for.
  expect(one?.fix).toContain("otherwise add a text field (addField)");
  expect(one?.fix).not.toContain("give that one a field");
  const unplaced = form("name: string!, email: email!, viesti: string!");
  unplaced["smithable.yml"] = unplaced["smithable.yml"].replace(
    "      contact: { form: Entry }",
    "",
  );
  const [bareOne] = unkeptPromises(unplaced, text);
  expect(bareOne?.fix).toContain("Entry's viesti is one line");
  expect(bareOne?.fix).not.toContain("give it a text field first");
  expect(one?.fix).toContain(
    '(changeField, e.g. {"model":"Entry","field":"viesti","type":"text!"})',
  );
  for (const fields of [
    "name: string!, email: email!",
    "a: string!, b: string!, c: string!",
    // What the change would lose keeps the line as it is: a field is added instead.
    "name: string!, email: email!, about: string! unique",
  ])
    expect(unkeptPromises(form(fields), text)[0]?.fix).not.toContain("changeField");
});

test("photos that only a private record has a place for are named by it, not passed over", () => {
  const files = {
    ...bare,
    "smithable.yml": SPEC.replace(
      "pages:\n",
      "models:\n  Job:\n    fields: { name: string!, photos: pictures }\npages:\n  jobs: { crud: Job }\n",
    ),
  };
  const text = "A website for a builder with photos of finished houses.";
  expect(names(files, text)).toEqual([]);
  expect(photosToAdd(files, text, new Set())).toEqual(["Jobs"]);
  expect(photosToAdd(files, text, new Set(["Job"]))).toEqual([]);
  // Said once: where visitors are shown photos, their own place is what is missing.
  const shown = "Visitors see photos of finished houses.";
  expect(names(files, shown)).toEqual([PHOTOS]);
  expect(photosToAdd(files, shown, new Set())).toEqual([]);
});

type Answer = { op: string; args: Record<string, unknown> }[] | string;
/** The roofer's draft from these answers, one a round and none after them, and what was asked. */
async function drafted(answers: Answer[], description = ROOFER, teamSendsForm = false) {
  const prompts: string[] = [];
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async ({ user }) => {
      prompts.push(user);
      const answer = answers[prompts.length - 1] ?? [];
      const text = typeof answer === "string" ? answer : JSON.stringify({ operations: answer });
      return { text, model: "fixture", inputTokens: 1, outputTokens: 1 };
    },
  };
  const draft = await draftProjectByOperations({
    description,
    providers: [provider],
    teamSendsForm,
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  return {
    prompts,
    spec: draft.files["smithable.yml"] ?? "",
    auth: draft.files["smithable.auth.yml"] ?? "",
    content: draft.files["smithable.content.yml"] ?? "",
    swedish: draft.files["smithable.content.sv.yml" as keyof typeof draft.files] ?? "",
    dropped: draft.dropped ?? [],
    ops: (draft.operations ?? []).map((step) => step.op),
    missing: names(draft.files as Record<string, string>, description),
  };
}
const PUBLIC = { pages: ["home", "projects"], read: ["Project"], create: ["Enquiry"] };
/** What it is about has to be chosen, which a form's visitor cannot. */
const ENQUIRY = { email: "email!", message: "text!", about: "Project!" };
const FIRST = [
  { op: "setApp", args: { name: "Fairweather", description: "A roofing firm's work." } },
  { op: "addModel", args: { model: "Project", fields: { name: "string!", about: "text" } } },
  { op: "addPage", args: { page: "projects", model: "Project" } },
  { op: "addModel", args: { model: "Enquiry", fields: ENQUIRY } },
  { op: "addPage", args: { page: "enquiries", model: "Enquiry" } },
  { op: "addLandingPage", args: { page: "home" } },
  { op: "setPublic", args: PUBLIC },
];
const ADD_PHOTOS = {
  op: "addField",
  args: { model: "Project", field: "photos", type: "pictures" },
};
const UNLINK = { op: "removeField", args: { model: "Enquiry", field: "about" } };
const ADD_FORM = { op: "addSection", args: { page: "home", section: "contact", form: "Enquiry" } };
const REMEDY = [ADD_PHOTOS, UNLINK, ADD_FORM];
const PAYROLL = [
  { op: "addModel", args: { model: "Payroll", fields: { name: "string!" } } },
  { op: "addPage", args: { page: "payroll", model: "Payroll" } },
];
/** Visitors meet a section of records they may not read: a flaw. */
const SHOW_PAYROLL = {
  op: "addSection",
  args: { page: "home", section: "pay", records: "Payroll" },
};

test("what a draft promises and lacks goes back to the model once, and what it adds is kept", async () => {
  const { prompts, missing } = await drafted([FIRST, REMEDY]);
  for (const what of [CONTACT, FORM, PHOTOS])
    expect(prompts[1]).toContain(`not in the app: ${what}`);
  expect(prompts[1]).not.toContain("not in the app: a page");
  expect(prompts[1]).toContain("Enquiry.about must have one: make it optional first (changeField)");
  // The section is there now; the details themselves are the owner's to give, and no round asks.
  expect(prompts).toHaveLength(2);
  expect(missing).toEqual([CONTACT]);

  // A model that adds nothing leaves the valid draft, and each thing is still named.
  const kept = await drafted([FIRST]);
  expect(kept.prompts).toHaveLength(2);
  expect(kept.missing).toEqual([CONTACT, FORM, PHOTOS]);
});

test("a form read as the team's own to send is not asked of the draft", async () => {
  const close = { op: "setPublic", args: { ...PUBLIC, create: [] } };
  const { prompts, auth } = await drafted([FIRST, [close], [ADD_PHOTOS]], undefined, true);
  // What the draft lets visitors add with no form is a flaw, as where no form is named.
  expect(prompts[1]).toContain("Visitors may add an Enquiry, but no public page has a form for it");
  expect(prompts[2]).toContain(`not in the app: ${PHOTOS}`);
  for (const prompt of prompts) expect(prompt).not.toContain(`not in the app: ${FORM}`);
  expect(auth).not.toContain("Enquiry");
});

test("a remedy that is refused goes back with the reason, twice at most", async () => {
  const { prompts, missing } = await drafted([FIRST, [ADD_PHOTOS, ADD_FORM], [UNLINK, ADD_FORM]]);
  expect(prompts[2]).toContain("Your addSection was refused");
  expect(prompts[2]).toContain("cannot require a link to another record (Enquiry.about)");
  expect(missing).toEqual([CONTACT]);

  const wrong = ["One", "Two", "Three", "Four"].map((model) => [
    { op: "addField", args: { model, field: "name", type: "string" } },
  ]);
  expect((await drafted([FIRST, ...wrong])).prompts).toHaveLength(4);
});

test("flaws have a round of their own before the promises', which may open nothing", async () => {
  const flawed = [...FIRST, ...PAYROLL, SHOW_PAYROLL, ADD_FORM];
  const { prompts, missing } = await drafted([flawed, [], REMEDY]);
  expect(prompts[1]).toContain("too open");
  expect(prompts[1]).toContain("Payroll");
  // Nothing of a promise in it: not what is missing, nor what was refused, nor the form's flaw.
  expect(prompts[1]).not.toMatch(/not in the app|was refused|has a form for it/);
  expect(prompts[2]).toContain("lacks what it promises");
  expect(prompts[2]).not.toContain("usually setPublic");
  expect(prompts[2]).toContain("Your addSection was refused");
  expect(missing).toEqual([CONTACT]);

  // A round about flaws that cannot be read costs the promises nothing.
  expect((await drafted([flawed, "<invoke>", "<invoke>", REMEDY])).missing).toEqual([CONTACT]);
});

test("an answer about a promise only adds: access and what is there stay", async () => {
  const { spec, auth, ops, content, missing } = await drafted([
    [
      ...FIRST,
      ...PAYROLL,
      { op: "addField", args: { model: "Project", field: "sister", type: "Project" } },
    ],
    [
      { op: "setSignUp", args: { who: "anyone" } },
      { op: "setPublic", args: { read: ["Project", "Payroll"] } },
      // It opens the page it adds.
      { op: "addLandingPage", args: { page: "welcome" } },
      { op: "removeField", args: { model: "Project", field: "about" } },
      { op: "removeField", args: { model: "Project", field: "sister" } },
      { op: "removeField", args: { model: "Enquiry", field: "email" } },
      { op: "removeSection", args: { page: "home", section: "hero" } },
      { op: "setBusiness", args: { phone: "+358 18 555 0199" } },
      ...REMEDY,
      {
        op: "setText",
        args: { path: ["pages", "home", "contact", "title"], text: "Call 018 555 0199" },
      },
      {
        op: "setText",
        args: { path: ["pages", "home", "contact", "title"], text: "Ask bo@roof.example" },
      },
      {
        op: "setText",
        args: { path: ["pages", "home", "contact", "title"], text: "Call 018.555.0199" },
      },
    ],
  ]);
  expect(auth).not.toContain("Payroll");
  expect(ops.filter((op) => op === "setPublic")).toHaveLength(1);
  expect(ops).not.toContain("setSignUp");
  expect(ops).not.toContain("setBusiness");
  expect(content).not.toMatch(/555.0199|bo@roof/);
  expect(spec).not.toContain("welcome");
  expect(spec).toMatch(/Project:[\s\S]*about: text[\s\S]*sister: Project/);
  expect(spec).toContain("email: email!");
  expect(spec).toContain("hero");
  expect(missing).toEqual([CONTACT]);
});

test("a flaw that an answer about a promise brings is left out, and the model told", async () => {
  // That flaw's own round might open something.
  const { prompts, spec, auth } = await drafted([
    [...FIRST, ...PAYROLL],
    [SHOW_PAYROLL],
    [{ op: "setPublic", args: { read: ["Project", "Payroll"] } }],
  ]);
  expect(prompts[2]).toContain("What you added was left out:");
  expect(prompts[2]).toContain("lacks what it promises");
  expect(spec).not.toContain("records: Payroll");
  expect(auth).not.toContain("Payroll");
});

test("an answer about a promise words what has no words and replaces nothing that was there", async () => {
  const faq = { page: "home", section: "faq" };
  const before = [
    ...FIRST,
    { op: "addSection", args: faq },
    {
      op: "setItems",
      args: { ...faq, items: [{ question: "Do you do slate?", answer: "We do." }] },
    },
    { op: "setText", args: { path: ["pages", "home", "faq", "title"], text: "Asked before" } },
    { op: "setText", args: { path: ["pages", "home", "title"], text: "Roofs in town" } },
    { op: "setText", args: { path: ["models", "Project", "label"], text: "Roof job" } },
    { op: "addPrivacyPage", args: {} },
    { op: "addLanguage", args: { language: "sv" } },
    {
      op: "setText",
      args: { path: ["pages", "home", "subtitle"], text: "Tak i stan", language: "sv" },
    },
    { op: "setText", args: { path: ["pages", "privacy", "custom"], text: "Kept a year." } },
  ];
  const more = { page: "home", section: "more" };
  const { content, spec, swedish } = await drafted([
    before,
    [
      ...REMEDY,
      // There already: skipped, and what follows would meet the old one.
      { op: "addSection", args: faq },
      { op: "setItems", args: { ...faq, items: [] } },
      { op: "setText", args: { path: ["pages", "home", "faq", "title"], text: "Replaced" } },
      { op: "setTexts", args: { texts: { "pages.home.faq.title": "Replaced" } } },
      { op: "setText", args: { path: ["models", "Project", "label"], text: "Replaced" } },
      { op: "setText", args: { path: ["business", "name"], text: "Replaced" } },
      // A section named as one of the page's own texts gives no leave to replace that.
      { op: "addSection", args: { page: "home", section: "title", kind: "text" } },
      { op: "setText", args: { path: ["pages", "home", "title"], text: "Replaced" } },
      { op: "setTexts", args: { texts: { "pages.home.title": "Replaced" } } },
      { op: "addSection", args: { page: "privacy", section: "custom", kind: "text" } },
      { op: "setText", args: { path: ["pages", "privacy", "custom"], text: "Replaced" } },
      { op: "setText", args: { path: ["pages", "privacy", "custom", "title"], text: "Replaced" } },
      { op: "setTexts", args: { texts: { "pages.privacy.custom": "Replaced" } } },
      { op: "setText", args: { path: ["pages", "home", "faq"], text: "Replaced" } },
      {
        op: "setText",
        args: { path: ["pages", "home", "subtitle"], text: "Replaced", language: "sv" },
      },
      { op: "addSection", args: { ...more, kind: "faq" } },
      { op: "setItems", args: { ...more, items: [{ question: "And tin?", answer: "Also." }] } },
      { op: "setText", args: { path: ["pages", "home", "contact", "title"], text: "Ask us" } },
      { op: "setTexts", args: { texts: { "pages.home.more.title": "More answers" } } },
    ],
  ]);
  expect(spec).toContain("photos: pictures");
  expect(content + swedish).not.toContain("Replaced");
  expect(swedish).toContain("Tak i stan");
  for (const kept of ["slate?", "Asked before", "Roofs in town", "Roof job", "Kept a year."])
    expect(content).toContain(kept);
  for (const added of ["And tin?", "Ask us", "More answers"]) expect(content).toContain(added);
});

test("a refused mail has the flaws' round, a missing form its own, and neither costs the other", async () => {
  const mail = (recipient: string) => ({
    op: "addOutgoing",
    args: { outgoing: "enquiryIn", when: "Enquiry created", recipient, show: ["email", "about"] },
  });
  const both = await drafted([[...FIRST, mail("nobody")], [mail("admin")], REMEDY]);
  expect(both.prompts[1]).toContain("mail or notice you added was refused");
  expect(both.prompts[1]).not.toContain("not in the app: a form");
  expect(both.prompts[2]).toContain("lacks what it promises");
  expect(both.prompts[2]).not.toContain("mail or notice");
  expect(both.spec).toContain("form: Enquiry");
  expect(both.spec).toMatch(/enquiryIn:[\s\S]*show: \[email\]/);
  expect(both.dropped).toEqual([]);

  // Never put right, it is named, and the form still comes.
  const named = await drafted([[...FIRST, mail("nobody")], [], REMEDY]);
  expect(named.spec).toContain("form: Enquiry");
  expect(named.dropped.join()).toContain("addOutgoing enquiryIn");
});

test("a step with no arguments, or none that can be read, loses nothing else", async () => {
  for (const args of [undefined, null, "home", []])
    for (const op of [
      "addSection",
      "removeSection",
      "removeField",
      "setText",
      "setTexts",
      "setItems",
    ]) {
      const { spec, missing } = await drafted([
        FIRST,
        JSON.stringify({ operations: [{ op, args }] }),
      ]);
      expect(spec).toContain("about: Project");
      expect(missing).toContain(CONTACT);
      const all = JSON.stringify({ operations: [{ op, args }, ...REMEDY] });
      expect((await drafted([FIRST, all])).spec).toContain("form: Enquiry");
    }
});

test("a field that comes with the form may say who fills it, one that was there keeps its rules", async () => {
  const kind = { model: "Enquiry", field: "kind" };
  const { spec, missing } = await drafted([
    FIRST,
    [
      { op: "addField", args: { ...kind, type: "roof | repair" } },
      { op: "setFieldRules", args: { ...kind, by: "person" } },
      { op: "setFieldRules", args: { model: "Enquiry", field: "email", by: "app" } },
      { op: "setFieldDefault", args: { model: "Project", field: "name", value: "Roof" } },
      ...REMEDY,
    ],
  ]);
  expect(missing).toEqual([CONTACT]);
  expect(spec).toContain("form: Enquiry");
  expect(spec).toContain("by: person");
  expect(spec).not.toMatch(/by: app|Roof/);
});

test("only what stands in the way of the form it adds is taken away", async () => {
  // Nothing without the form: put back, and what was added stays.
  const half = await drafted([FIRST, [ADD_PHOTOS, UNLINK, { ...ADD_FORM, args: { page: "no" } }]]);
  expect(half.spec).toContain("about: Project");
  expect(half.spec).toContain("photos: pictures");
  const refused = { op: "addSection", args: { ...ADD_FORM.args, page: "nowhere" } };
  expect((await drafted([FIRST, [ADD_PHOTOS, UNLINK, refused]])).spec).toContain("about: Project");

  // With a form in place, no contact section goes for photos.
  const photos = await drafted([
    [...FIRST, UNLINK, ADD_FORM],
    [{ op: "removeSection", args: { page: "home", section: "contact" } }, ADD_PHOTOS],
  ]);
  expect(photos.spec).toContain("form: Enquiry");
  expect(photos.spec).toContain("photos: pictures");

  // Nor another page's, nor the link of another record visitors add.
  const more = [
    { op: "addSectionsPage", args: { page: "about" } },
    { op: "addSection", args: { page: "about", section: "reach", kind: "contact" } },
    {
      op: "addModel",
      args: { model: "Booking", fields: { name: "string!", job: "Project", next: "Project" } },
    },
    { op: "addPage", args: { page: "bookings", model: "Booking" } },
    {
      op: "setPublic",
      args: { ...PUBLIC, pages: [...PUBLIC.pages, "about"], create: ["Enquiry", "Booking"] },
    },
  ];
  const other = await drafted([
    [...FIRST, ...more],
    [
      { op: "removeField", args: { model: "Booking", field: "job" } },
      { op: "removeSection", args: { page: "about", section: "reach" } },
      ...REMEDY,
    ],
  ]);
  expect(other.spec).toContain("form: Enquiry");
  expect(other.spec).toContain("job: Project");
  expect(other.spec).toContain("reach");

  // One form came of it and another did not, for a second link: what went for the other is back.
  const both = await drafted([
    [...FIRST, ...more],
    [
      ...REMEDY,
      { op: "removeField", args: { model: "Booking", field: "job" } },
      { op: "addSection", args: { page: "home", section: "book", form: "Booking" } },
    ],
  ]);
  expect(both.spec).toContain("job: Project");

  // Nor does a form that was there already count as the one that came.
  const again = await drafted([
    [...FIRST, UNLINK, ADD_FORM, ...more.slice(0, 2)],
    [
      { op: "removeSection", args: { page: "about", section: "reach" } },
      { op: "addSection", args: { page: "about", section: "reach", form: "Nothing" } },
      { op: "removeSection", args: { page: "home", section: "contact" } },
      { op: "addSection", args: { page: "home", section: "other", form: "Nothing" } },
      ADD_PHOTOS,
    ],
  ]);
  expect(again.spec).toContain("form: Enquiry");
  expect(again.spec).toContain("reach");
  expect(again.spec).toContain("photos: pictures");
  // Nor does a working form go for another one.
  const ask = { op: "addModel", args: { model: "Question", fields: { text: "text!" } } };
  const swapped = await drafted([
    [
      ...FIRST,
      UNLINK,
      ADD_FORM,
      ask,
      { op: "addPage", args: { page: "asks", model: "Question" } },
      { op: "addSectionsPage", args: { page: "about" } },
      {
        op: "addSection",
        args: { page: "about", section: "write", kind: "contact", form: "Enquiry" },
      },
      {
        op: "setPublic",
        args: { ...PUBLIC, pages: [...PUBLIC.pages, "about"], create: ["Enquiry", "Question"] },
      },
    ],
    [],
    [
      { op: "removeSection", args: { page: "home", section: "contact" } },
      {
        op: "addSection",
        args: { page: "home", section: "ask", kind: "contact", form: "Question" },
      },
      ADD_PHOTOS,
    ],
  ]);
  expect(swapped.prompts[2]).toContain("lacks what it promises");
  expect(swapped.spec.match(/form: Enquiry/g)).toHaveLength(2);
  expect(swapped.spec).toContain("photos: pictures");
  const reach = { page: "home", section: "reach", kind: "contact" };
  const twice = await drafted([
    [...FIRST, UNLINK, ADD_FORM, { op: "addSection", args: reach }],
    [{ op: "removeSection", args: { page: "home", section: "reach" } }, ADD_FORM, ADD_PHOTOS],
  ]);
  expect(twice.spec).toContain("reach");
  expect(twice.spec).toContain("photos: pictures");
});

test("a link the list filters by and a mail shows leaves both, and nothing else does", async () => {
  const used = [
    { op: "addField", args: { model: "Enquiry", field: "wanted", type: "date" } },
    { op: "setFilters", args: { page: "enquiries", fields: ["about", "wanted"] } },
    {
      op: "addOutgoing",
      args: {
        outgoing: "asked",
        when: "Enquiry created",
        recipient: "admin",
        show: ["email", "about", "wanted"],
      },
    },
  ];
  // A field that is no link stays in both, though the answer would take it.
  const plain = { op: "removeField", args: { model: "Enquiry", field: "wanted" } };
  const { spec, ops } = await drafted([
    [...FIRST, ...used],
    [plain, ...REMEDY],
  ]);
  expect(ops).toContain("addOutgoing");
  expect(spec).toContain("form: Enquiry");
  expect(spec).toMatch(/filters: \[wanted\]/);
  expect(spec).toMatch(/show: \[email, wanted\]/);
  expect(spec).toContain("wanted: date");

  // With room for two more operations (of 160), the mail does not lose a link that stays.
  const texts = Array.from(
    { length: 158 - (await drafted([[...FIRST, ...used]])).ops.length },
    (_, i) => ({
      op: "setText",
      args: { path: ["pages", "home", "title"], text: `Roofs ${i}` },
    }),
  );
  const full = await drafted([[...FIRST, ...used, ...texts], REMEDY]);
  expect(full.spec).toContain("photos: pictures");
  expect(full.spec).toContain("about: Project");
  expect(full.spec).toMatch(/show: \[email, about, wanted\]/);

  // Two links in one mail leave it together.
  const second = { op: "addField", args: { model: "Enquiry", field: "like", type: "Project" } };
  const [wanted, filters, mail] = used;
  const two = await drafted([
    [
      ...FIRST,
      second,
      wanted,
      filters,
      { op: "addOutgoing", args: { ...mail?.args, show: ["email", "about", "like"] } },
    ].filter((step) => step !== undefined),
    [{ op: "removeField", args: { model: "Enquiry", field: "like" } }, ...REMEDY],
  ]);
  expect(two.spec).toContain("form: Enquiry");
  expect(two.spec).toMatch(/show: \[email\]/);
});

test("a promise's round may make a visitor's line long, and changes nothing else by it", async () => {
  const first = FIRST.map((step) =>
    step.op === "addModel" && "model" in step.args && step.args.model === "Enquiry"
      ? {
          op: "addModel",
          args: {
            model: "Enquiry",
            fields: { name: "string!", email: "email!", message: "string!" },
          },
        }
      : step,
  );
  const change = (model: string, field: string, type: string) => ({
    op: "changeField",
    args: { model, field, type },
  });
  const draft = await drafted([
    first,
    [
      // The title, asked for as it stands: not the line that holds a message.
      change("Enquiry", "name", "text!"),
      // A record visitors may not add: left out.
      change("Project", "name", "text!"),
      change("Enquiry", "message", "text!"),
      ADD_FORM,
      ADD_PHOTOS,
    ],
  ]);
  expect(draft.prompts[1]).toContain("Enquiry's message is one line");
  expect(draft.spec).toContain("message: text!");
  expect(draft.spec).not.toContain("name: text");
  expect(draft.missing).not.toContain(FORM);
  // Optional where it was required: left out. No later change hides it, and the photos keep the round.
  const optional = await drafted([first, [change("Enquiry", "message", "text"), ADD_PHOTOS]]);
  expect(optional.prompts[1]).toContain("Enquiry's message is one line");
  expect(optional.spec).toContain("photos: pictures");
  expect(optional.spec).toContain("message: string!");
  // A round that offered no change takes none: here the form has its room, and only photos lack,
  // beside a newsletter whose one line is a surname.
  const photos = await drafted([
    [
      ...FIRST,
      // A form cannot be with a link, so it goes first: the form then has its room.
      UNLINK,
      {
        op: "addModel",
        args: {
          model: "Newsletter",
          fields: { name: "string!", surname: "string!", email: "email!" },
        },
      },
      { op: "setPublic", args: { ...PUBLIC, create: ["Enquiry", "Newsletter"] } },
      ADD_FORM,
    ],
    // The flaws' round first (nobody reads the newsletter), left as it is.
    [],
    [change("Newsletter", "surname", "text!"), ADD_PHOTOS],
  ]);
  expect(photos.prompts[2]).toContain("a place for photos");
  expect(photos.prompts[2]).not.toContain("changeField");
  expect(photos.spec).toContain("form: Enquiry");
  expect(photos.spec).toContain("surname: string!");
  expect(photos.spec).toContain("photos: pictures");
});

test("no number of missing things outweighs one that exposes somebody", () => {
  const missing = Array.from({ length: 2_000_000 }, () => ({ code: "promise-unkept" }));
  expect(weigh([{ code: "public-personal-data" }])).toBeGreaterThan(weigh(missing));
});

test("no remedy opens anything: a form only for what the draft lets visitors add", () => {
  const form = (text: string, files: Record<string, string> = bare) =>
    unkeptPromises(files, text).find((u) => u.what === FORM);
  // Whoever is named as the writer, opening it is the person's to say.
  for (const text of ["Visitors send us an enquiry.", "A site for boats, with a contact form."])
    expect(form(text)).toEqual({ what: FORM });
  const open = {
    "smithable.yml": SPEC.replace(
      "pages:\n",
      "models:\n  Enquiry:\n    fields: { email: email!, message: text! }\npages:\n",
    ),
    "smithable.auth.yml": `${AUTH}  create: [Enquiry]\n`,
  };
  const sent = form("Visitors send us an enquiry.", open)?.fix;
  expect(sent).toContain('"form": "Enquiry"');
  // A message kept as a line of text is no room.
  const holds = (fields: string) => ({
    ...open,
    "smithable.yml": open["smithable.yml"].replace("email: email!, message: text!", fields),
  });
  const short = holds("email: email!, message: string!");
  expect(form("Visitors send us an enquiry.", short)?.fix).toContain("give it a text field first");
  expect(form("Visitors send us an enquiry.", holds("email: email!"))?.fix).toContain(
    "When the one is Enquiry, it has nowhere to write a message yet: give it a text field first (addField)",
  );
  expect(sent).not.toContain("addField");
  const all = [ROOFER, "Visitors read our blog.", "A site with a FAQ, photos and an about page."];
  for (const text of all)
    for (const { fix } of unkeptPromises(open, text)) {
      expect(fix).toContain("Leave who may see, read or add anything as it is.");
      expect(fix).not.toMatch(/setPublic|let visitors/);
    }
  // A page that is there and closed to visitors is named, not opened.
  const payroll = {
    ...bare,
    "smithable.yml": SPEC.replace(
      "  name: Bare",
      "  name: Bare\n  description: Visitors open a crew page.",
    ),
  };
  expect(unkeptPromises(payroll, "A site for boats.")).toEqual([
    { what: "the crew page for visitors" },
  ]);
});

test("the bench's critique judges by the flaws alone", async () => {
  const prompts: string[] = [];
  await draftProjectByOperations({
    harness: "critique",
    description: ROOFER,
    providers: [
      {
        name: "fixture",
        tier: "local",
        location: "local",
        price: { input: 0, output: 0 },
        complete: async ({ user }) => {
          prompts.push(user);
          const text = JSON.stringify({ operations: prompts.length === 1 ? FIRST : [] });
          return { text, model: "fixture", inputTokens: 1, outputTokens: 1 };
        },
      },
    ],
  });
  expect(prompts[1]).toContain("The checks find:");
  expect(prompts[1]).toContain("no public page has a form for it");
  expect(prompts[1]).not.toContain("Promised, and not in the app");
});

test("a call for a quote is a phone, not a form", () => {
  expect(names(bare, "Visitors can request a quote by phone.")).toEqual([]);
  expect(names(bare, "We want visitors to request a quote.")).toEqual([FORM]);
  expect(names(bare, "Visitors can call us to request a quote, or send an enquiry.")).toEqual([
    CONTACT,
    FORM,
  ]);
  expect(names(bare, "Call us to request a quote.")).toEqual([CONTACT]);
  expect(names(starter("painter"), "A site where visitors call us to request a quote.")).toEqual(
    [],
  );
});

test("what visitors are promised is there only on a page they may open", () => {
  const faq = (page: string) => ({
    ...bare,
    "smithable.yml": SPEC.replace(
      "pages:\n",
      `pages:\n  ${page}:\n    route: /${page}\n    sections:\n      faq:\n`,
    ),
  });
  expect(names(faq("help"), "A site for boats. It has a FAQ.")).toEqual([]);
  expect(names(faq("help"), "Visitors read a FAQ about boats.")).toEqual(["a FAQ for visitors"]);
  const open = {
    ...faq("help"),
    "smithable.auth.yml": AUTH.replace("pages: [first]", "pages: [first, help]"),
  };
  expect(names(open, "Visitors read a FAQ about boats.")).toEqual([]);
});

test("a long description hides nothing that comes after it", () => {
  const says = SPEC.replace("  name: Bare", "  name: Bare\n  description: Our work, with photos.");
  const long = `${"We build roofs. ".repeat(5000)}\n\nAnswers:\n- Should visitors get a contact form? Yes\n- And? ${"roofs ".repeat(5000)}`;
  expect(names({ ...bare, "smithable.yml": says }, long)).toEqual([FORM, PHOTOS]);
});

test("a long description is read quickly, whatever it holds", () => {
  const start = process.threadCpuUsage();
  for (const word of ["roof ", "a, ", "contact ", "no ", "customers with ", "a page ", "send "])
    names(bare, word.repeat(20_000));
  const { user, system } = process.threadCpuUsage(start);
  expect(user + system).toBeLessThan(3_000_000);
});
