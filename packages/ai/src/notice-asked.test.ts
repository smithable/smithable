import { type SpecIR, validateSpec } from "@smithable/core";
import { describe, expect, test } from "vitest";
import { noticeAsked, noticeMissing } from "./notice-asked.js";

const app = (outgoing = "") =>
  validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Roofing }
models:
  Enquiry:
    fields: { name: string!, email: email!, message: text! }
pages:
  enquiries: { crud: Enquiry }
${outgoing}`,
  }).ir as SpecIR;
const mail = (recipient: string, when = "Enquiry created", to = "mail") =>
  app(`outgoing:\n  told: { when: ${when}, to: ${to}, recipient: ${recipient} }\n`);

/** A contractor's description, as one was given. */
const SITE =
  "A website for a roofing firm called Acme Roofing. Visitors see our services, a gallery of finished projects with photos and a page for each project, our contact details, and send an enquiry asking for a quote. We see the enquiries and get an e-mail for each.";

describe("noticeAsked (T4773)", () => {
  test.each([
    SITE,
    "Email me when someone books",
    "Add a contact form that emails us",
    "A booking site. Notify me by email when a class is full.",
    "Mail me each new message",
    "I want to be notified by e-mail about new orders",
    "When a customer books a class we get a mail",
    "When a customer sends an enquiry we get an email",
    "Vi ser förfrågningarna och får ett mejl för varje",
    "Mejla oss när någon bokar",
    "Notify me by SMS and email when a customer changes their phone number",
  ])("a mail to the one who asks: %s", (text) => {
    expect(noticeAsked(text)).toEqual({ mine: true, mail: true });
  });

  test.each([
    "Customers get an email when their order ships",
    "Email the customer when an order ships",
    "Send the customer an email when their order is marked shipped",
    "Bookings with email reminders",
    "Send a confirmation email to the guest",
    "When a customer books, send them an email when it is confirmed",
    "Send customers an email when their order is confirmed",
    "The app can send an email when an order ships",
  ])("a mail to someone else: %s", (text) => {
    expect(noticeAsked(text)).toEqual({ mine: false, mail: true });
  });

  test("a notice of any kind, when no mail is named", () => {
    expect(noticeAsked("Notify me when stock is low")).toEqual({ mine: true, mail: false });
    expect(noticeAsked("Notify me when a customer changes their email address")).toEqual({
      mine: true,
      mail: false,
    });
  });

  test.each([
    "Customers with name, phone and email address",
    "Our contact details: phone, e-mail and opening hours",
    "Add a button to email us",
    "Visitors can email us about a quote",
    "Visitors can email us when they want a quote",
    "When a customer emails us, make a ticket",
    "Customers can send us an email when they have questions",
    "Let visitors send an email when they need help",
    "Tenants can send us an email when something breaks",
    "Kunder kan skicka ett mejl när de har frågor",
    "Notify me by SMS when a customer changes their email address",
    "Notify me by SMS when a customer changes their email",
    "When we get an email, make a ticket of it",
    "Store an email for each customer",
    "An internal CRM, no email notifications",
    "Don't email me when someone books",
    "Stop the email reminders",
    "Notify me with a push notification when an order comes",
    "People sign in with a code sent to their email",
    "We send an enquiry form to each customer",
    "Get the email address of each visitor",
    "Show the year of a project as 2026",
  ])("no notice is asked for: %s", (text) => {
    expect(noticeAsked(text)).toBeUndefined();
  });
});

test("a long text is read in a moment: a run of marks, and many mails without a full stop", () => {
  const started = performance.now();
  expect(noticeAsked("!".repeat(100_000))).toBeUndefined();
  expect(noticeAsked("email us when ".repeat(7_000))).toEqual({ mine: true, mail: true });
  // Each took seconds when its time grew with the square of its length.
  expect(performance.now() - started).toBeLessThan(1_500);
});

describe("noticeMissing (T4773)", () => {
  test("missing without a mail, and with one that goes to whoever sent the record", () => {
    expect(noticeMissing(SITE, app())).toEqual({ mine: true, mail: true });
    expect(noticeMissing(SITE, mail("owner"))).toBeDefined();
    expect(noticeMissing(SITE, mail("email"))).toBeDefined();
  });

  test("there with a mail to a role, or to the owner of a record that changes", () => {
    expect(noticeMissing(SITE, mail("admin"))).toBeUndefined();
    expect(noticeMissing(SITE, mail("admin", "Enquiry created", "[mail, push]"))).toBeUndefined();
    expect(noticeMissing(SITE, mail("owner", "Enquiry changed"))).toBeUndefined();
  });

  test("a push is not the mail asked for, but is a notice; the customer's mail is any mail", () => {
    const push = mail("admin", "Enquiry created", "push");
    expect(noticeMissing(SITE, push)).toBeDefined();
    expect(noticeMissing("Notify me of each enquiry", push)).toBeUndefined();
    const customers = "Customers get an email when they send an enquiry";
    expect(noticeMissing(customers, app())).toBeDefined();
    expect(noticeMissing(customers, mail("owner"))).toBeUndefined();
  });

  test("nothing asked, nothing missing", () => {
    expect(
      noticeMissing("A website for a roofing firm with a contact form", app()),
    ).toBeUndefined();
  });
});
