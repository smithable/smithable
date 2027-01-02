// T7307: a description ended "we see the enquiries and get an e-mail for each"; the draft had no such
// mail, and the person had to ask for it again in other words.
import { type SpecIR, validateSpec } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { expect, test } from "vitest";
import { mailFor, offeredMail, ownerMailOffer } from "./owner-mail.js";
import { type Proposal, proposeChange } from "./propose.js";
import type { Provider } from "./provider.js";

const SITE =
  "A website for a roofing firm called Acme Roofing. Visitors see our services, a gallery of finished projects with photos and a page for each project, our contact details, and send an enquiry asking for a quote. We see the enquiries and get an e-mail for each.";
const spec = (rest = "") => `smithable: 0.1
app: { name: Roofing }
models:
  Service:
    fields: { name: string! }
  Project:
    fields: { title: string! }
  Booking:
    fields: { day: date!, guest: string!, email: email! }
  Enquiry:
    fields: { name: string!, email: email!, message: text!, status: new | answered }
pages:
  services: { crud: Service }
  projects: { crud: Project }
  bookings: { crud: Booking }
  enquiries: { crud: Enquiry }
${rest}`;
const AUTH = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles: { admin: all, crew: { pages: all, create: all, write: all } }
public: { create: [Enquiry] }
defaultRole: crew
`;
const app = { spec: spec(), auth: AUTH };
const outgoing = (text: string) => validateSpec({ path: "smithable.yml", text }).ir?.outgoing;
const QUESTION = "Your description asks for a mail. Is it set up?";

/** The offer as Studio sends it, to a model that must not be asked. */
async function press(files: typeof app, request: string): Promise<Proposal> {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir as SpecIR;
  const provider: Provider = {
    name: "never asked",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async () => {
      throw new Error("a model was asked");
    },
  };
  const context = buildContext(buildIndex({ ir, generated: {}, custom: [] }), request);
  return proposeChange({ request, files, context, providers: [provider] });
}

test("the walk's own words get the offer, and the press sets the mail up with no model", async () => {
  expect(ownerMailOffer(app, SITE)).toBe("Enquiry");
  const result = await press(app, `${QUESTION} ${mailFor("Enquiry")}`);
  if (result.kind !== "change") throw new Error(JSON.stringify(result));
  expect(result.operations.map((o) => o.op)).toEqual(["addOutgoing", "setOutgoingBody"]);
  expect(outgoing(result.files.spec)).toEqual([
    expect.objectContaining({
      name: "enquiryReceived",
      when: { model: "Enquiry", event: "created" },
      recipient: { kind: "role", role: "admin" },
      replyTo: "email",
    }),
  ]);
  // Nothing else changes: who may do what stays as it was.
  expect(result.files.auth).toBe(AUTH);
  const made = { ...app, spec: result.files.spec };
  expect(ownerMailOffer(made, SITE)).toBeUndefined();
  // Pressed again, from a line that is still on the screen.
  expect(await press(made, mailFor("Enquiry"))).toMatchObject({
    kind: "answer",
    text: "That mail is set up already: the app's administrators get one for each new enquiry.",
  });
});

test.each([
  ["Email us each new enquiry", "Enquiry"],
  ["Notify me by email about new bookings", "Booking"],
  ["I want to be notified by e-mail for every new enquiry from the website", "Enquiry"],
  ["When a customer sends an enquiry we get an email", "Enquiry"],
  ["Email me when a new booking comes in", "Booking"],
  ["Visitors see each project, and when they send an enquiry we get an email", "Enquiry"],
])("one kind, each new one: %s", (text, label) => {
  expect(ownerMailOffer(app, text)).toBe(label);
});

test("the words people see are read too, in Swedish", () => {
  const content = `smithableContent: 0.1
models:
  Enquiry: { label: Förfrågan, pluralLabel: Förfrågningar }
`;
  const swedish = { ...app, content };
  expect(ownerMailOffer(swedish, "Vi ser förfrågningar och får ett mejl för varje")).toBe(
    "Förfrågan",
  );
  expect(offeredMail(swedish, mailFor("Förfrågan"))).toMatchObject({ model: "Enquiry" });
});

test.each([
  // Who it is for is someone else, or not said.
  "Customers get an email when they send an enquiry",
  "An email when a booking is made",
  // No kind is named, or two are.
  "We get an e-mail for each",
  "We see the enquiries and bookings and get an e-mail for each",
  "Email us each new enquiry and booking",
  // Not each new one: a change, a time, a summary, some of them.
  "Email me when an enquiry is answered",
  "Email me each enquiry that is cancelled",
  "We see the enquiries and get an email every day",
  "We get an email every morning with a summary of the enquiries",
  "Email us each new enquiry over 1000 euros",
  "Email us each urgent enquiry",
  "Email us when a visitor sends an enquiry about a big project",
  "Email us each new enquiry, but not at night",
  // Another way than mail, or none at all.
  "Notify me by SMS about each new enquiry",
  "Don't email us each new enquiry",
  "A website for a roofing firm with an enquiry form",
])("no offer: %s", (text) => {
  expect(ownerMailOffer(app, text)).toBeUndefined();
});

test("no offer without sign-in, when nobody runs the app, nor where the mail is there", () => {
  const none = "smithableAuth: 0.1\nsignIn: none\n";
  expect(ownerMailOffer({ ...app, auth: none }, SITE)).toBeUndefined();
  const there = spec("outgoing:\n  told: { when: Enquiry created, to: mail, recipient: admin }\n");
  expect(ownerMailOffer({ ...app, spec: there }, SITE)).toBeUndefined();
});

test("a name that is taken gets another, and a record that is no message no address to reply to", async () => {
  const taken = {
    ...app,
    spec: spec(
      "outgoing:\n  enquiryReceived: { when: Enquiry created, to: mail, recipient: email }\n",
    ),
  };
  expect(ownerMailOffer(taken, SITE)).toBe("Enquiry");
  const result = await press(taken, mailFor("Enquiry"));
  if (result.kind !== "change") throw new Error(JSON.stringify(result));
  expect(outgoing(result.files.spec)?.map((o) => o.name)).toEqual([
    "enquiryReceived",
    "enquiryReceivedMail",
  ]);
  expect(offeredMail(app, mailFor("Booking"))?.operations).toHaveLength(1);
});

test("only the offer's own words are the offer", () => {
  for (const request of [
    "Mail the administrators",
    "Mail the administrators each new invoice",
    "Mail the administrators each new enquiry and booking",
    "Do not mail the administrators each new enquiry",
    `${mailFor("Enquiry")} and call me`,
  ])
    expect(offeredMail(app, request), request).toBeUndefined();
});
