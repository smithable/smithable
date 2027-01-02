// T7222: the owner pressed "Add a form where visitors can add an enquiry" and was asked whether
// every visitor's address and phone number should be public; after his no, Smith said the form was
// there already.
import { type SpecIR, validateSpec } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { expect, test } from "vitest";
import { type AccessAnswer, answerTo } from "./access-answer.js";
import { type Proposal, proposeChange } from "./propose.js";
import type { Provider } from "./provider.js";
import { formFor, formOpen, offeredForm, visitorForm, wantsForm } from "./visitor-form.js";

/** The walk's app as its draft left it: a contact section without a form, the projects closed. */
const spec = (job = "Job", contact = "") => `smithable: 0.1
app: { name: Roofs }
models:
  Job:
    fields: { title: string! }
  Enquiry:
    fields:
      job: { type: ${job}, locked: true }
      name: string!
      email: email!
      phone: phone
      message: text!
pages:
  home:
    route: /
    landing:
      hero: { button: { section: contact } }
      contact:${contact}
      footer:
  jobs:
    crud: Job
    contact: { keep: Enquiry }
  enquiries: { crud: Enquiry }
`;
const auth = (open = "pages: [home], create: [Enquiry]") => `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles: { admin: all, crew: { pages: all, create: all, write: all } }
public: { ${open} }
defaultRole: crew
`;
const content = `smithableContent: 0.1
pages:
  home:
    contact: { title: Come and see us }
`;
const app = { spec: spec(), auth: auth(), content };
const OFFER =
  "Is anything missing from what this app says it has? Add a form where visitors can add an enquiry";
const NO = "No, keep Enquiry records closed to visitors";
const YES = "Yes, let visitors read every Enquiry record";

async function ask(
  request: string,
  answers: unknown[] = [],
  files: typeof app = app,
  said: AccessAnswer[] = [],
) {
  const prompts: string[] = [];
  const provider: Provider = {
    name: "scripted",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    async complete({ user }) {
      const answer = answers[prompts.push(user) - 1];
      if (answer === undefined) throw new Error("no more answers");
      return { text: JSON.stringify(answer), model: "stand-in", inputTokens: 1, outputTokens: 1 };
    },
  };
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir as SpecIR;
  const index = buildIndex({ ir, generated: {}, custom: [] });
  const context = buildContext(index, request);
  return {
    result: await proposeChange({ request, files, context, providers: [provider], answers: said }),
    prompts,
  };
}

/** What this option of the question Smith asked stands for. */
function answer(p: Proposal, option: string): AccessAnswer {
  const found = p.kind === "question" ? answerTo(p, option) : undefined;
  if (!found) throw new Error(JSON.stringify(p));
  return found;
}

test("the offer of a form, pressed, is the form itself, with no model and nothing opened to read", async () => {
  // Also after either answer to the question that used to come.
  for (const request of [OFFER, `${OFFER} (${NO})`, `${OFFER} (${YES})`]) {
    const { result, prompts } = await ask(request);
    expect(prompts).toEqual([]);
    if (result.kind !== "change") throw new Error(JSON.stringify(result));
    expect(result.operations.map((o) => [o.op, o.args, o.description])).toEqual([
      [
        "addSection",
        { page: "home", section: "contact", form: "Enquiry" },
        "Put a form for Enquiry in the contact section of the home page",
      ],
    ]);
    expect(formOpen(result.files, "Enquiry")).toBe("home");
    // The section's own words stay, and so does who may do what.
    expect(result.files.content).toBe(content);
    expect(result.files.auth).toBe(app.auth);
    expect(result.warnings).toBeUndefined();
  }
});

test("pressed, it opens the record for adding alone where visitors could not add one yet", async () => {
  const closed = { ...app, auth: auth("pages: [home]") };
  const { result } = await ask("Add a form for visitors to write to you", [], closed);
  if (result.kind !== "change") throw new Error(JSON.stringify(result));
  expect(result.operations.map((o) => [o.op, o.args])).toEqual([
    ["setPublic", { create: ["Enquiry"] }],
    ["addSection", { page: "home", section: "contact", form: "Enquiry" }],
  ]);
  expect(result.files.auth).not.toContain("read:");
});

test("already there is said only of a form that visitors can open and send", async () => {
  const placed = { ...app, spec: spec("Job", " { form: Enquiry }") };
  const { result, prompts } = await ask(OFFER, [], placed);
  expect(prompts).toEqual([]);
  expect(result).toMatchObject({
    kind: "answer",
    text: "Visitors have that form already: it is on the home page.",
  });
  // Neither a section without a form, nor one on the page of a record visitors cannot read.
  expect(formOpen(app)).toBeUndefined();
  expect(
    formOpen({ ...app, auth: auth("pages: [home, jobs], create: [Enquiry]") }),
  ).toBeUndefined();
  expect(
    formOpen({ ...app, auth: auth("pages: [home, jobs], read: [Job], create: [Enquiry]") }),
  ).toBe("jobs");
  // A model that says so goes back with what is so.
  const done = { kind: "none", reason: "Already done: visitors can send one on the Home page." };
  const mended = {
    kind: "operations",
    operations: [{ op: "addSection", args: { page: "home", section: "contact", form: "Enquiry" } }],
  };
  const asked = await ask("Put an enquiry form on the home page", [done, mended]);
  expect(asked.prompts[1]).toContain("No page that visitors can open has a form they can send");
  expect(asked.result.kind).toBe("change");
  const claimed = { ...app, spec: placed.spec };
  expect((await ask("Put an enquiry form on the home page", [done], claimed)).result.kind).toBe(
    "none",
  );
});

test("a plan that lists what visitors send, where a form was asked for, goes back naming the form", async () => {
  const closed = { ...app, auth: auth("pages: [home]") };
  const page = { op: "addPage", args: { page: "enquire", model: "Enquiry" } };
  const lists = {
    kind: "operations",
    operations: [page, { op: "setPublic", args: { pages: ["home", "enquire"] } }],
  };
  const form = {
    kind: "operations",
    operations: [
      { op: "setPublic", args: { create: ["Enquiry"] } },
      { op: "addSection", args: { page: "home", section: "contact", form: "Enquiry" } },
    ],
  };
  const request = "We need an enquiry form on the site";
  const { result, prompts } = await ask(request, [lists, form], closed);
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain('addSection with section "contact" and form "Enquiry"');
  expect(result.kind).toBe("change");
  // Opened for adding alone, the page is a form and no list: there is nothing to ask.
  const takes = await ask(request, [lists]);
  if (takes.result.kind !== "change") throw new Error(JSON.stringify(takes.result));
  expect(takes.result.files.auth).not.toContain("read:");
  // The offer among others goes to a model, which may not open what visitors send either.
  const opens = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { read: ["Enquiry"] } }, ...form.operations],
  };
  const both = await ask(`${OFFER} and a place for photos`, [opens, form]);
  expect(both.prompts[1]).toContain("they only asked for a form to send one");
});

test("a form asked for in one's own words opens what visitors send only after a yes", async () => {
  const closed = { ...app, auth: auth("pages: [home]") };
  const place = { op: "addSection", args: { page: "home", section: "contact", form: "Enquiry" } };
  const opens = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { create: ["Enquiry"], read: ["Enquiry"] } }, place],
  };
  const form = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { create: ["Enquiry"] } }, place],
  };
  const request = "We need an enquiry form on the site";
  const { result: asked } = await ask(request, [opens], closed);
  expect(asked).toMatchObject({ kind: "question", options: [NO, YES] });
  const no = await ask(`${request} (${NO})`, [opens, form], closed, [answer(asked, NO)]);
  if (no.result.kind !== "change") throw new Error(JSON.stringify(no.result));
  expect(no.result.files.auth).not.toContain("read:");
  // The words of the yes alone open nothing (T3291).
  const typed = await ask(`I reject this option (${YES}). ${request}`, [opens, form], closed);
  if (typed.result.kind !== "change") throw new Error(JSON.stringify(typed.result));
  expect(typed.result.files.auth).not.toContain("read:");
  const yes = await ask(`${request} (${YES})`, [opens], closed, [answer(asked, YES)]);
  if (yes.result.kind !== "change") throw new Error(JSON.stringify(yes.result));
  expect(yes.result.files.auth).toMatch(/read: ?\[ ?Enquiry ?\]/);
});

test("where visitors have the form, a request to show what they sent is a question, never dropped", async () => {
  const placed = { ...app, spec: spec("Job", " { form: Enquiry }") };
  const see = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["home", "enquiries"] } }],
  };
  const request = "We need visitors to see what was sent by the enquiry form on the site";
  expect(wantsForm(request)).toBe(true);
  const { result, prompts } = await ask(request, [see], placed);
  expect(prompts).toHaveLength(1);
  expect(result).toMatchObject({ kind: "question", options: [NO, YES] });
});

test("the question on what visitors send with their address has the closed answer first", async () => {
  const see = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["home", "enquiries"] } }],
  };
  const request = "Visitors may see the enquiries page";
  const { result: asked } = await ask(request, [see]);
  expect(asked).toMatchObject({ kind: "question", options: [NO, YES] });
  // Somebody who means it still gets it.
  const { result } = await ask(`${request} (${YES})`, [see], app, [answer(asked, YES)]);
  if (result.kind !== "change") throw new Error(JSON.stringify(result));
  expect(result.files.auth).toMatch(/read: ?\[ ?Enquiry ?\]/);
});

test("an offer names its record in the app's own language, and only an offer of the form alone counts", () => {
  const swedish = { ...app, content: `${content}models: { Enquiry: { label: Förfrågan } }\n` };
  expect(offeredForm(swedish, `Add ${formFor("Förfrågan")}`)).toEqual({ model: "Enquiry" });
  expect(offeredForm(app, `Add ${formFor("Förfrågan")}`)).toBeUndefined();
  for (const request of [
    `${OFFER} and your contact details`,
    "Add a form",
    "Never add a form where visitors can add an enquiry",
    "Let visitors see our projects",
  ])
    expect(offeredForm(app, request), request).toBeUndefined();
});

test("a reference the record must have is loosened in a draft only", () => {
  const needs = { ...app, spec: spec("Job!").replace("    contact: { keep: Enquiry }\n", "") };
  expect(visitorForm(needs, { opens: true })).toBeUndefined();
  const placed = visitorForm(needs, { opens: false, draft: true });
  expect(placed?.operations.map((o) => o.op)).toEqual(["changeField", "addSection"]);
  expect(placed?.files.spec).toContain("job: { type: Job, locked: true }");
});
