import { describe, expect, test } from "vitest";
import { planWarnings } from "./plan-checks.js";

const spec = `smithable: 0.1
app: { name: Carpentry }
models:
  Message:
    fields:
      name: string!
      email: email!
      text: text!
      status: { type: new | answered, default: new, by: app }
pages:
  home:
    route: /
    landing:
      hero: {}
  messages:
    crud: Message
`;
const auth = `smithableAuth: 0.1
signIn:
  providers: [email]
defaultAccess: shared
roles:
  admin: {}
  staff:
    pages: all
    create: all
    write: all
defaultRole: staff
public:
  pages: [home]
  create: [Message]
`;
const files = { spec, auth };
const notice = (recipient: string) =>
  `${spec}outgoing:\n  messageSent:\n    when: Message created\n    to: mail\n    recipient: ${recipient}\n`;

describe("planWarnings (T4661)", () => {
  test("a mail to the owner of records visitors make: those have no owner", () => {
    const after = { ...files, spec: notice("owner") };
    expect(planWarnings(files, after, "Mail me each new message", [])).toEqual([
      "The mail messageSent goes to the message's owner, but a message a visitor sends has no owner, so no mail goes out for those. Send it to a role, like the administrators, or to an address instead.",
    ]);
    // To a role it is sent; and a notice already there before the plan is not this plan's doing.
    expect(planWarnings(files, { ...files, spec: notice("admin") }, "", [])).toEqual([]);
    expect(planWarnings(after, after, "", [])).toEqual([]);
  });

  test("a mail to the address a visitor types is never sent, and the plan says so (T7337)", () => {
    const after = { ...files, spec: notice("email") };
    expect(planWarnings(files, after, "Confirm to the customer", [])).toEqual([
      "A visitor who sends a message gets nothing from messageSent. When a visitor sends one, the app does not write to the address or number typed on it, so that nobody can make it write to a stranger. It goes only for a message that somebody signed in adds. To reach the customer, let it go when the staff run an action on the message instead.",
    ]);
    expect(planWarnings(after, after, "", [])).toEqual([]);
    // Where only people who sign in add one, it is sent.
    const team = { auth: auth.replace("  create: [Message]\n", "") };
    expect(planWarnings({ ...files, ...team }, { ...after, ...team }, "", [])).toEqual([]);
    // Without an auth file everyone is a visitor, and nobody signs in to run an action.
    expect(planWarnings({ spec }, { spec: after.spec }, "", [])).toEqual([
      "A visitor who sends a message gets nothing from messageSent. When a visitor sends one, the app does not write to the address or number typed on it, so that nobody can make it write to a stranger.",
    ]);
  });

  test("a mail asked for and left out is said; one set up, there before or not asked for is not", () => {
    const phone = {
      ...files,
      spec: spec.replace("text: text!", "text: text!\n      phone: phone"),
    };
    const both = "Add a phone number to the message form, and email me when one comes in";
    const line =
      "You asked for a mail, but this change does not set one up. Ask for it on its own, saying who gets it and when.";
    const asked = "Add a phone number to messages. Email me when a message comes in.";
    expect(planWarnings(files, phone, asked, [])).toEqual([line]);
    expect(planWarnings(files, phone, both, [])).toEqual([line]);
    expect(planWarnings(files, phone, "Add a phone number to messages", [])).toEqual([]);
    // The plan that sets it up says so in its own steps; a mail to a role from before is it.
    expect(planWarnings(files, { ...files, spec: notice("admin") }, asked, [])).toEqual([]);
    const had = { ...files, spec: notice("admin") };
    const more = {
      ...had,
      spec: had.spec.replace("text: text!", "text: text!\n      phone: phone"),
    };
    expect(planWarnings(had, more, asked, [])).toEqual([]);
  });

  test("a field only the app may fill in, which nothing fills: nobody can", () => {
    const price = spec.replace(
      "      text: text!\n",
      "      text: text!\n      quotedPrice: { type: decimal, by: app }\n",
    );
    expect(planWarnings(files, { ...files, spec: price }, "Add a quoted price", [])).toEqual([
      "Nobody can fill in message's quoted price, the owner included: only the app may set it, and nothing in the app does (no default, action or incoming call).",
    ]);
    // An incoming call that sets a field of that name on another model does not fill it.
    const other = `${price.replace("models:\n", "models:\n  Order:\n    fields:\n      quotedPrice: decimal\n")}incoming:\n  orders:\n    create: Order\n    as: admin\n    set: { quotedPrice: 1 }\n`;
    expect(planWarnings(files, { ...files, spec: other }, "", [])).toHaveLength(1);
    // An action that sets it fills it.
    const set = `${price}actions:\n  quote:\n    on: Message\n    set: { quotedPrice: asked }\n`;
    expect(planWarnings(files, { ...files, spec: set }, "", [])).toEqual([]);
  });

  test("a heading asked for and the page's title changed", () => {
    const title = [{ op: "setText", args: { path: ["pages", "home", "title"], text: "Hello" } }];
    const [line] = planWarnings(files, files, "Change the home page's heading to: Hello", title);
    expect(line).toMatch(/^You asked for a heading, and this changes the page's own title/);
    // The section's heading changed, or no heading asked for: nothing to say.
    const hero = [
      { op: "setText", args: { path: ["pages", "home", "hero", "title"], text: "Hello" } },
    ];
    expect(planWarnings(files, files, "Change the home page's heading to: Hello", hero)).toEqual(
      [],
    );
    expect(planWarnings(files, files, "Rename the home page to Hello", title)).toEqual([]);
    expect(
      planWarnings(files, files, "Change the page title to Hello, keep the heading", title),
    ).toEqual([]);
    expect(
      planWarnings(files, files, "Change the heading to Hello, leave the page title", title),
    ).toHaveLength(1);
    expect(
      planWarnings(files, files, "Change the heading to Hello, don't change the page title", title),
    ).toHaveLength(1);
    expect(
      planWarnings(files, files, "Change the heading to Hello, don’t change the page title", title),
    ).toHaveLength(1);
    // Another step beside it does not hide it.
    const icon = { op: "setIcon", args: { page: "home", icon: "house" } };
    expect(
      planWarnings(files, files, "The home heading should say Hello", [...title, icon]),
    ).toHaveLength(1);
  });
});
