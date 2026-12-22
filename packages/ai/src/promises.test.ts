import { expect, test } from "vitest";
import { draftProjectByOperations, weigh } from "./draft-operations.js";
import { photosToAdd, unkeptPromises } from "./promises.js";
import type { Provider } from "./provider.js";
import { STARTER_TEXTS } from "./starter-descriptions.js";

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
const names = (files: Record<string, string>, text: string) =>
  unkeptPromises(files, text).map((u) => u.what);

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

test("the app's own description is a promise too, whatever was asked", () => {
  const says = SPEC.replace(
    "  name: Bare",
    "  name: Bare\n  description: Our work, with a contact form.",
  );
  expect(names({ ...bare, "smithable.yml": says }, "A site for boats.")).toEqual([FORM]);
  // Unless the person kept that form to some.
  const members = "A site for boats. The contact form is for members.";
  expect(names({ ...bare, "smithable.yml": says }, members)).toEqual([]);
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
  // The records starter's items hold no picture yet, though its text says so.
  expect(unkept).toEqual([`records: ${PHOTOS}`]);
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

test("what a draft promises and lacks goes back to the model once, and what it adds is kept", async () => {
  const prompts: string[] = [];
  const model = (answers: (object | string)[]): Provider => ({
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async ({ user }) => {
      prompts.push(user);
      const answer = answers[prompts.length - 1] ?? { operations: [] };
      const text = typeof answer === "string" ? answer : JSON.stringify(answer);
      return { text, model: "fixture", inputTokens: 1, outputTokens: 1 };
    },
  });
  const first = [
    { op: "setApp", args: { name: "Fairweather", description: "A roofing firm's work." } },
    { op: "addModel", args: { model: "Project", fields: { name: "string!", about: "text" } } },
    { op: "addPage", args: { page: "projects", model: "Project" } },
    { op: "addModel", args: { model: "Enquiry", fields: { email: "email!", about: "Project" } } },
    { op: "addPage", args: { page: "enquiries", model: "Enquiry" } },
    { op: "addLandingPage", args: { page: "home" } },
    {
      op: "setPublic",
      args: { pages: ["home", "projects"], read: ["Project"], create: ["Enquiry"] },
    },
  ];
  const remedy = [
    { op: "addField", args: { model: "Project", field: "photos", type: "pictures" } },
    { op: "removeField", args: { model: "Enquiry", field: "about" } },
    { op: "addSection", args: { page: "home", section: "contact", form: "Enquiry" } },
  ];
  const none = { operations: [] };
  const draft = await draftProjectByOperations({
    description: ROOFER,
    providers: [model([{ operations: first }, none, { operations: remedy }])],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  // The flaw (a record visitors may add and nowhere to add it) has a round of its own.
  expect(prompts[1]).toContain("no public page has a form for it");
  expect(prompts[1]).not.toContain("not in the app");
  for (const what of [CONTACT, FORM, PHOTOS])
    expect(prompts[2]).toContain(`not in the app: ${what}`);
  expect(prompts[2]).not.toContain("not in the app: a page");
  // The section is there now; the details themselves are the owner's to give, and no round asks.
  expect(prompts).toHaveLength(3);
  expect(unkeptPromises(draft.files, ROOFER)).toEqual([
    { what: CONTACT, needs: expect.any(String) },
  ]);

  // A model that adds nothing leaves the valid draft, and each thing is still named.
  prompts.length = 0;
  const kept = await draftProjectByOperations({
    description: ROOFER,
    providers: [model([{ operations: first }])],
  });
  if (kept.kind !== "draft") throw new Error(kept.message);
  expect(prompts).toHaveLength(3);
  expect(names(kept.files as Record<string, string>, ROOFER)).toEqual([CONTACT, FORM, PHOTOS]);

  // A remedy that is refused goes back with the reason (a contact form may ask for no other
  // record), so the model can put it right; what it then adds is in the app.
  prompts.length = 0;
  const linked = remedy.filter((step) => step.op !== "removeField");
  const mended = await draftProjectByOperations({
    description: ROOFER,
    providers: [
      model([
        { operations: first },
        { operations: linked },
        {
          operations: [
            { op: "removeField", args: { model: "Enquiry", field: "about" } },
            { op: "addSection", args: { page: "home", section: "contact", form: "Enquiry" } },
          ],
        },
      ]),
    ],
  });
  if (mended.kind !== "draft") throw new Error(mended.message);
  expect(prompts[2]).toContain("Your addSection was refused");
  expect(prompts[2]).toContain("cannot link to other records");
  expect(names(mended.files as Record<string, string>, ROOFER)).toEqual([CONTACT]);

  // It takes away nothing but what stands in the form's way.
  prompts.length = 0;
  const cut = await draftProjectByOperations({
    description: ROOFER,
    providers: [
      model([
        {
          operations: [
            ...first,
            { op: "addField", args: { model: "Project", field: "sister", type: "Project" } },
          ],
        },
        // A round about flaws that cannot be read costs the promises nothing.
        "<invoke>",
        "<invoke>",
        {
          operations: [
            { op: "removeField", args: { model: "Project", field: "about" } },
            { op: "removeField", args: { model: "Project", field: "sister" } },
            { op: "removeField", args: { model: "Enquiry", field: "email" } },
            { op: "removeSection", args: { page: "home", section: "hero" } },
            { op: "setPublic", args: { read: ["Project", "Enquiry"] } },
            ...remedy,
          ],
        },
      ]),
    ],
  });
  if (cut.kind !== "draft") throw new Error(cut.message);
  expect(cut.files["smithable.yml"]).toMatch(/Project:[\s\S]*about: text/);
  expect(cut.files["smithable.yml"]).toContain("sister: Project");
  expect(cut.files["smithable.yml"]).toContain("email: email!");
  expect(cut.files["smithable.yml"]).toContain("hero");
  expect(cut.operations?.filter((step) => step.op === "setPublic")).toHaveLength(1);
  expect(names(cut.files as Record<string, string>, ROOFER)).toEqual([CONTACT]);

  // Taken away for a form that does not come of it: put back, and what was added stays.
  prompts.length = 0;
  const half = await draftProjectByOperations({
    description: ROOFER,
    providers: [
      model([
        { operations: first },
        none,
        { operations: remedy.filter((s) => s.op !== "addSection") },
      ]),
    ],
  });
  if (half.kind !== "draft") throw new Error(half.message);
  expect(half.files["smithable.yml"]).toContain("about: Project");
  expect(half.files["smithable.yml"]).toContain("photos: pictures");

  // With a form in place nothing is taken away for photos.
  prompts.length = 0;
  const photos = await draftProjectByOperations({
    description: ROOFER,
    providers: [
      model([
        {
          operations: [...first, ...remedy.filter((s) => s.op !== "addField")],
        },
        {
          operations: [
            { op: "removeSection", args: { page: "home", section: "contact" } },
            // It opens the page it adds.
            { op: "addLandingPage", args: { page: "welcome" } },
            { op: "addField", args: { model: "Project", field: "photos", type: "pictures" } },
          ],
        },
      ]),
    ],
  });
  if (photos.kind !== "draft") throw new Error(photos.message);
  expect(photos.files["smithable.yml"]).toContain("form: Enquiry");
  expect(photos.files["smithable.yml"]).not.toContain("welcome");
  expect(photos.files["smithable.yml"]).toContain("photos: pictures");

  // Nor a link of another record visitors add.
  const booking = [
    { op: "addModel", args: { model: "Booking", fields: { name: "string!", job: "Project" } } },
    { op: "addPage", args: { page: "bookings", model: "Booking" } },
    { op: "setPublic", args: { create: ["Enquiry", "Booking"] } },
  ];
  prompts.length = 0;
  const booked = await draftProjectByOperations({
    description: ROOFER,
    providers: [
      model([
        {
          operations: [...first, ...remedy.filter((s) => s.op !== "addField"), ...booking],
        },
        none,
        {
          operations: [
            { op: "removeField", args: { model: "Booking", field: "job" } },
            { op: "addField", args: { model: "Project", field: "photos", type: "pictures" } },
          ],
        },
      ]),
    ],
  });
  if (booked.kind !== "draft") throw new Error(booked.message);
  expect(prompts.at(-1)).toContain("lacks what it promises");
  expect(booked.files["smithable.yml"]).toContain("job: Project");
  expect(booked.files["smithable.yml"]).toContain("photos: pictures");

  // A refusal waits for the promises' own round: the one about flaws may open something.
  prompts.length = 0;
  const section = remedy.filter((s) => s.op === "addSection");
  await draftProjectByOperations({
    description: ROOFER,
    providers: [model([{ operations: [...first, ...section] }, none])],
  });
  expect(prompts[1]).toContain("too open");
  expect(prompts[1]).not.toContain("was refused");
  expect(prompts[2]).toContain("Your addSection was refused");

  // The reason goes back twice at most, whatever it says the next time: no round after round.
  prompts.length = 0;
  const wrong = (model: string) => ({
    operations: [{ op: "addField", args: { model, field: "name", type: "string" } }],
  });
  await draftProjectByOperations({
    description: ROOFER,
    providers: [model([{ operations: first }, ...["One", "Two", "Three", "Four"].map(wrong)])],
  });
  expect(prompts).toHaveLength(4);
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
  expect(form("Visitors send us an enquiry.", open)?.fix).toContain('"form": "Enquiry"');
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

test("an answer about a promise that opens something has that part left out", async () => {
  const answers = [
    [
      { op: "setApp", args: { name: "Fairweather", description: "A roofing firm's work." } },
      {
        op: "addModel",
        args: { model: "Project", fields: { name: "string!", photos: "pictures" } },
      },
      { op: "addPage", args: { page: "projects", model: "Project" } },
      { op: "addModel", args: { model: "Payroll", fields: { sum: "integer!" } } },
      { op: "addPage", args: { page: "payroll", model: "Payroll" } },
      { op: "addLandingPage", args: { page: "home" } },
      { op: "setPublic", args: { pages: ["home", "projects"], read: ["Project"] } },
    ],
    [
      { op: "addSection", args: { page: "home", section: "contact" } },
      { op: "setSignUp", args: { who: "anyone" } },
      {
        op: "setPublic",
        args: { pages: ["home", "projects", "payroll"], read: ["Project", "Payroll"] },
      },
    ],
  ];
  const prompts: string[] = [];
  const asked = (harness?: "critique") =>
    draftProjectByOperations({
      ...(harness ? { harness } : {}),
      description: "A roofing firm's site. Visitors see our projects and our contact details.",
      providers: [
        {
          name: "fixture",
          tier: "local",
          location: "local",
          price: { input: 0, output: 0 },
          complete: async ({ user }) => {
            prompts.push(user);
            const text = JSON.stringify({ operations: answers[prompts.length - 1] ?? [] });
            return { text, model: "fixture", inputTokens: 1, outputTokens: 1 };
          },
        },
      ],
    });
  const draft = await asked();
  if (draft.kind !== "draft") throw new Error(draft.message);
  expect(prompts[1]).toContain("lacks what it promises");
  expect(prompts[1]).not.toContain("usually setPublic");
  expect(draft.files["smithable.yml"]).toContain("contact");
  expect(draft.files["smithable.auth.yml"]).not.toContain("Payroll");
  expect(draft.operations?.filter((step) => step.op === "setPublic")).toHaveLength(1);
  expect(draft.operations?.some((step) => step.op === "setSignUp")).toBe(false);

  // The bench's critique judges by the flaws alone, so its answer is never one about a promise.
  prompts.length = 0;
  await asked("critique");
  expect(prompts[1]).toContain("The checks find:");
  expect(prompts[1]).not.toContain("Promised, and not in the app");
});

test("a detail the description gives is the model's to put in, one it does not is asked for", () => {
  const files = starter("painter");
  const empty = {
    ...files,
    "smithable.content.yml": (files["smithable.content.yml"] ?? "").replace(
      /^ {2}(address|phone|email): .*\n/gm,
      "",
    ),
  };
  const [given] = unkeptPromises(empty, "A site with our contact details: +358 18 555 0142.");
  expect(given?.fix).toContain("setBusiness");
  expect(given?.needs).toBeUndefined();
  // Somebody else's address is not the firm's.
  for (const other of [
    "A site with our contact details. The supplier is info@supplier.example.",
    "Show our contact details and list the supplier's email as orders@supplier.example.",
    "Show our contact details. Never show our phone, +358 18 555 0142.",
    "Show our contact details. Our phone is for staff only: +358 18 555 0142.",
    "Show our contact details. Our phone is restricted to admins: +358 18 555 0142.",
  ])
    expect(unkeptPromises(empty, other)[0]?.fix).toBeUndefined();
  const [asked] = unkeptPromises(empty, "A site with our contact details.");
  expect(asked?.fix).toBeUndefined();
  expect(asked?.needs).toContain("phone number");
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
  const says = SPEC.replace(
    "  name: Bare",
    "  name: Bare\n  description: Our work, with a contact form.",
  );
  const long = `${"We build roofs. ".repeat(5000)}\n\nAnswers:\n- Should it show photos? Yes\n- And? ${"roofs ".repeat(5000)}`;
  expect(names({ ...bare, "smithable.yml": says }, long)).toEqual([FORM, PHOTOS]);
});

test("a long description is read quickly, whatever it holds", () => {
  const start = Date.now();
  for (const word of ["roof ", "a, ", "contact ", "no ", "customers with ", "a page ", "send "])
    names(bare, word.repeat(20_000));
  expect(Date.now() - start).toBeLessThan(3000);
});
