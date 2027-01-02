import { applyOperation, type ProjectFiles, validateAuth, validateSpec } from "@smithable/core";
import { describe, expect, test } from "vitest";
import { checkSpecFiles } from "./draft.js";
import { openButtons } from "./draft-access.js";
import {
  appStages,
  BLANK,
  blankFor,
  computedField,
  draftOperations,
  draftProjectByOperations,
  dropClosedShortcuts,
  footerLast,
  openLinked,
  orderedSaid,
  repaired,
  repairFieldShorthand,
  repairLongField,
  type Step,
  stageActions,
  untranslated,
  visitorFlaws,
} from "./draft-operations.js";
import { PAGE_START } from "./language.js";
import { CutOffAnswerError, ModelTimeoutError, PausedError, type Provider } from "./provider.js";

const toProjectFiles = (files: Record<string, string | undefined>) => ({
  spec: files["smithable.yml"] ?? "",
  auth: files["smithable.auth.yml"],
  content: files["smithable.content.yml"],
  ux: files["smithable.ux.yml"],
});

test("an unrepairable JSON draft is retried once without another outer retry", async () => {
  const prompts: string[] = [];
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 0, output: 0 },
    async complete({ user }) {
      prompts.push(user);
      return { text: '{"operations":[', model: "fake", inputTokens: 1, outputTokens: 1 };
    },
  };
  const result = await draftProjectByOperations({
    description: "A task list",
    providers: [provider],
  });
  expect(result.kind).toBe("failed");
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("Unexpected end of JSON input");
  expect(result.usage).toHaveLength(2);
});

test("the empty app is valid, and the draft's operations leave out what a draft never needs", () => {
  expect(checkSpecFiles(BLANK)).toEqual([]);
  const names = draftOperations().map((o) => o.name);
  expect(names).toEqual(
    expect.arrayContaining(["setApp", "addModel", "addPage", "setRoles", "setPublic"]),
  );
  expect(names).not.toContain("editSpec");
  expect(names).not.toContain("removeField");
});

test("field shorthand slips are mended", () => {
  // The long form: its type mended the same way, a default in the type moved to its own key.
  expect(repairLongField({ type: "int required = 3", min: 1, max: 5 })).toEqual({
    type: "int!",
    min: 1,
    max: 5,
    default: 3,
  });
  expect(repairLongField({ type: "money", formula: "a = b" })).toEqual({
    type: "money",
    formula: "a = b",
  });
  expect(repairFieldShorthand("email unique!")).toBe("email! unique");
  expect(repairFieldShorthand("string required")).toBe("string!");
  expect(repairFieldShorthand("low | normal | high = normal")).toBe("normal | low | high");
  expect(repairFieldShorthand("choices: good | worn")).toBe("good | worn");
  expect(repairFieldShorthand("boolean")).toBe("bool");
  expect(repairFieldShorthand("integer! = 12")).toBe("int! = 12");
  expect(repairFieldShorthand("Customer!")).toBe("Customer!");
  // The list types, written like lists of records or with other names.
  expect(repairFieldShorthand("file[]")).toBe("files");
  expect(repairFieldShorthand("picture[]!")).toBe("pictures!");
  expect(repairFieldShorthand("attachments")).toBe("files");
  expect(repairFieldShorthand("image!")).toBe("picture!");
  expect(repairFieldShorthand("photo | video")).toBe("photo | video");
  // A choice written as its label is its value (T2499); one in other letters goes back as before.
  expect(repairFieldShorthand("Garden | Hand tools | POWER")).toBe("garden | handTools | power");
  expect(repairFieldShorthand("card | bank transfer = bank")).toBe("card | bankTransfer");
  expect(repairFieldShorthand("Open | Closed = Closed")).toBe("closed | open");
  expect(repairFieldShorthand("öppen | stängd")).toBe("öppen | stängd");
  expect(repairFieldShorthand('Card | Bank transfer = "Bank transfer"')).toBe(
    "bankTransfer | card",
  );
});

test("a draft starts with the starter's access default and sees the starter as its example", async () => {
  const starter = {
    "smithable.yml":
      "smithable: 0.1\napp:\n  name: Team\nmodels:\n  Task:\n    fields:\n      title: string!\npages:\n  tasks: { crud: Task }\n",
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn:\n  providers: [google]\ndefaultAccess: shared\n",
  };
  expect(blankFor(starter)["smithable.auth.yml"]).toContain("defaultAccess: shared");
  expect(blankFor(undefined)).toBe(BLANK);
  expect(blankFor({ "smithable.yml": "" })).toBe(BLANK);
  const prompts: string[] = [];
  let listed: string[] = [];
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 1, output: 3 },
    async complete({ system, user }) {
      prompts.push(user);
      listed = `${system}\n${user}`.split("\n");
      return {
        text: JSON.stringify({
          operations: [
            { op: "setApp", args: { name: "Tasks" } },
            { op: "addModel", args: { model: "Task", fields: { title: "string!" } } },
            { op: "addPage", args: { page: "tasks", model: "Task" } },
          ],
        }),
        model: "fake",
        inputTokens: 10,
        outputTokens: 10,
      };
    },
  };
  const draft = await draftProjectByOperations({
    description: "a task list for our team",
    providers: [provider],
    starter: { name: "crm", files: starter },
  });
  expect(draft.kind).toBe("draft");
  expect(draft.kind === "draft" && draft.files["smithable.auth.yml"]).toContain(
    "defaultAccess: shared",
  );
  expect(prompts[0]).toContain("The crm starter, the example for this kind of app:");
  expect(prompts[0]).toContain("tasks: { crud: Task }");
  // The starter's roles and access are part of the example: its auth file is shown too.
  expect(prompts[0]).toContain("smithable.auth.yml:\n```yaml\nsmithableAuth: 0.1");
  expect(draftOperations().map((o) => o.name)).toContain("setDefaultAccess");
  const look = listed.find((line) => line.startsWith("- setSectionLook:"));
  expect(look).toContain("never against a photograph, at most twice per page");
  const button = listed.find((line) => line.startsWith("- setSiteButton:"));
  const advice = listed.filter((line) => !line.startsWith("- ")).join("\n");
  for (const words of [look, advice]) {
    expect(words).toContain("a short text with a short heading");
    expect(words).toContain("the page ends with a way to get in touch");
    expect(words).toContain("contact for contact details or picture for an available picture");
    expect(words).toContain("Prefer the usual FAQ list.");
    expect(words).toContain("faq rows for short questions with longer answers");
    expect(words).toContain("4 columns for four brief pairs");
  }
  for (const words of [button, advice]) {
    expect(words).toContain("one main thing for visitors to do");
    expect(words).toContain("Never widen access for a button.");
  }
  expect(advice).toContain('"section": "callToAction", "key": "layout", "value": "contact"');
  expect(listed.find((line) => line.startsWith("- setSiteNavigation:"))).toContain(
    "straight to the prices on a long page",
  );
  expect(advice).toContain("an available logo spells out the name");
  expect(advice).toContain("Use only known app-relative picture files.");
  expect(advice).toContain("For a business people visit or call");
  expect(advice).toContain("related pictures that can overlap");
  expect(listed.find((line) => line.startsWith("- setSectionPicture:"))).toContain(
    "shows what the list is about",
  );
  // Each operation a draft may use is listed once, with its arguments or by name.
  for (const { name, summary } of draftOperations())
    expect(listed.filter((line) => line === `- ${name}: ${summary}`)).toHaveLength(1);
});

test("a shared draft with open sign-up is made invite-only, with a team page", async () => {
  const steps = [
    { op: "setApp", args: { name: "Tasks" } },
    { op: "addModel", args: { model: "Task", fields: { title: "string!" } } },
    { op: "addPage", args: { page: "tasks", model: "Task" } },
  ];
  const provider = (answer: unknown): Provider => ({
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 1, output: 3 },
    async complete() {
      return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
    },
  });
  const shared = {
    "smithable.yml": "smithable: 0.1\napp:\n  name: Team\n",
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn:\n  providers: [google]\ndefaultAccess: shared\n",
  };
  const draft = await draftProjectByOperations({
    description: "a task list for our team",
    providers: [provider({ operations: steps })],
    starter: { name: "crm", files: shared },
  });
  if (draft.kind !== "draft") throw new Error("no draft");
  expect(draft.files["smithable.auth.yml"]).toContain("selfSignUp: false");
  expect(draft.files["smithable.yml"]).toContain("users: manage");
  expect(draft.operations?.slice(-2).map((o) => o.op)).toEqual(["addUsersPage", "setSignUp"]);
  expect(checkSpecFiles(draft.files)).toEqual([]);
  // A private app stays open to sign-up: each person sees only their own records.
  const own = await draftProjectByOperations({
    description: "a personal task list",
    providers: [provider({ operations: steps })],
  });
  if (own.kind !== "draft") throw new Error("no draft");
  expect(own.files["smithable.auth.yml"]).not.toContain("selfSignUp");
  expect(own.operations?.map((o) => o.op)).toEqual(["setApp", "addModel", "addPage"]);
});

const answering = (answer: unknown): Provider => ({
  name: "fake",
  tier: "frontier",
  location: "eu",
  price: { input: 1, output: 3 },
  async complete() {
    return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
  },
});

test("an action still refused after the last round is dropped and named, not the draft", async () => {
  const draft = await draftProjectByOperations({
    description: "event registration",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Events" } },
          { op: "addModel", args: { model: "Talk", fields: { title: "string!" } } },
          { op: "addPage", args: { page: "talks", model: "Talk" } },
          { op: "addAction", args: { action: "register", on: "Talk", set: { seats: "1" } } },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  expect(draft.files["smithable.yml"]).not.toContain("register");
  expect(draft.dropped).toHaveLength(1);
  expect(draft.dropped?.[0]).toMatch(/^addAction register: /);
});

/** Drafts a booking app whose mail step is `mail`; each later answer is the next of `corrections`. */
async function withMail(mail: object, corrections: (object[] | Error)[], more: object[] = []) {
  const answers = [
    [
      { op: "setApp", args: { name: "Lessons" } },
      { op: "addModel", args: { model: "Booking", fields: { title: "string!", email: "email!" } } },
      { op: "addPage", args: { page: "bookings", model: "Booking" } },
      mail,
      ...more,
    ],
    ...corrections,
  ];
  const prompts: string[] = [];
  const draft = await draftProjectByOperations({
    description: "lesson bookings, and tell the customer",
    providers: [
      {
        ...answering({}),
        async complete(request) {
          prompts.push(request.user);
          const operations = answers[Math.min(prompts.length, answers.length) - 1];
          if (operations instanceof Error) throw operations;
          return {
            text: JSON.stringify({ operations }),
            model: "fake",
            inputTokens: 1,
            outputTokens: 1,
          };
        },
      },
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  return { draft, prompts };
}
const outgoing = (args: object) => ({
  op: "addOutgoing",
  args: { outgoing: "bookingMade", when: "Booking created", ...args },
});

test("a refused mail goes back to the model, and its correction is in the app (T4806)", async () => {
  const { draft, prompts } = await withMail(outgoing({ recipient: "phone" }), [
    [outgoing({ outgoing: "confirmation", recipient: "email" })],
    [],
  ]);
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("was refused and is not in the app");
  expect(prompts[1]).toContain("bookingMade");
  expect(draft.files["smithable.yml"]).toContain("confirmation:");
  expect(draft.dropped).toBeUndefined();
});

test.each([
  ["still refused after the last round", [[outgoing({ recipient: "phone" })]]],
  ["left out of the correction", [[]]],
  ["whose correction fails", [new Error("The answer is not JSON.")]],
  ["left out beside another one", [[{ op: "setApp", args: { name: "Lessons" } }], []]],
])("a mail %s is named, not dropped without a word (T4806)", async (_, corrections) => {
  const { draft } = await withMail(outgoing({ recipient: "phone" }), corrections);
  expect(draft.files["smithable.yml"]).not.toContain("outgoing:");
  expect(draft.dropped).toEqual([expect.stringMatching(/^addOutgoing bookingMade: /)]);
});

test.each([
  ["on another trigger", { outgoing: "bookingChanged", when: "Booking changed" }],
  ["of its name on another trigger", { when: "Booking changed" }],
  ["of its name over another channel", { to: "push", recipient: "admin" }],
  ["over another channel", { outgoing: "bookingPush", to: "push", recipient: "admin" }],
])("another mail %s does not stand for the refused one (T4806)", async (_, other: object) => {
  const { draft } = await withMail(outgoing({ recipient: "phone" }), [
    [outgoing({ recipient: "email", ...other })],
    [],
  ]);
  expect(draft.files["smithable.yml"]).toContain(
    `${"outgoing" in other ? other.outgoing : "bookingMade"}:`,
  );
  expect(draft.dropped).toEqual([expect.stringMatching(/^addOutgoing bookingMade: /)]);
});

test("two refused mails on one trigger are both corrected, in any order and under a new name (T4806)", async () => {
  const both = [
    outgoing({ outgoing: "toStaff", recipient: "nobody" }),
    outgoing({ outgoing: "toCustomer", recipient: "phone" }),
  ];
  const { draft, prompts } = await withMail(
    both[0] as object,
    [
      [
        outgoing({ outgoing: "confirmation", recipient: "email" }),
        outgoing({ outgoing: "toStaff", recipient: "admin" }),
      ],
      [],
    ],
    both.slice(1),
  );
  expect(prompts).toHaveLength(2);
  expect(draft.dropped).toBeUndefined();
});

test("a trigger the app does not have is mended under the same name (T4806)", async () => {
  const { draft } = await withMail(outgoing({ when: "Lesson booked", recipient: "email" }), [
    [outgoing({ recipient: "email" })],
    [],
  ]);
  expect(draft.files["smithable.yml"]).toContain("bookingMade:");
  expect(draft.dropped).toBeUndefined();
});

test("a mail the app has, sent again, is not named as missing; one to someone else is (T4806)", async () => {
  const has = outgoing({ recipient: "email" });
  const again = await withMail(has, [], [outgoing({ recipient: "email", show: ["title"] })]);
  expect(again.draft.files["smithable.yml"]).toContain("bookingMade:");
  expect(again.draft.dropped).toBeUndefined();
  for (const other of [{ recipient: "admin" }, { recipient: "email", when: "Booking changed" }]) {
    const { draft } = await withMail(has, [], [outgoing(other)]);
    expect(draft.dropped).toHaveLength(1);
  }
});

const opened = { op: "setPublic", args: { pages: [], read: ["Booking"] } };

test("a refused mail does not take the place of what visitors would find too open (T4806)", async () => {
  const { draft, prompts } = await withMail(outgoing({ recipient: "phone" }), [[]], [opened]);
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("bookingMade");
  expect(prompts[1]?.match(/^- /gm)?.length).toBeGreaterThan(1);
  expect(draft.dropped).toHaveLength(1);
});

test("a correction that sets the mail up and opens personal details is not taken, and the mail is named (T4806)", async () => {
  const { draft } = await withMail(outgoing({ recipient: "phone" }), [
    [outgoing({ recipient: "email" }), opened],
    [],
  ]);
  expect(draft.files["smithable.yml"]).not.toContain("outgoing:");
  expect(draft.files["smithable.auth.yml"] ?? "").not.toContain("Booking");
  expect(draft.dropped).toEqual([expect.stringMatching(/^addOutgoing bookingMade: /)]);
});

test("a total over a list added in the same model follows the list", async () => {
  const draft = await draftProjectByOperations({
    description: "invoices",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Invoices" } },
          {
            op: "addModel",
            args: {
              model: "Invoice",
              fields: {
                number: "string!",
                lines: "InvoiceLine[]",
                total: "money = SUM(lines.amount)",
              },
            },
          },
          {
            op: "addModel",
            args: { model: "InvoiceLine", fields: { invoice: "Invoice!", amount: "money!" } },
          },
          { op: "addPage", args: { page: "invoices", model: "Invoice" } },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  expect(draft.files["smithable.yml"]).toContain("SUM(lines.amount)");
  expect(checkSpecFiles(draft.files)).toEqual([]);
});

test("a total over a list that is never added is left out and named, not the draft", async () => {
  const draft = await draftProjectByOperations({
    description: "invoices",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Invoices" } },
          { op: "addModel", args: { model: "Invoice", fields: { number: "string!" } } },
          // Sent again in every correction round, as the bench's model did.
          {
            op: "addField",
            args: { model: "Invoice", field: "total", type: "money = SUM(lines.amount)" },
          },
          // A formula over fields the model never adds.
          {
            op: "addField",
            args: { model: "Invoice", field: "net", type: "money = price * quantity" },
          },
          { op: "addPage", args: { page: "invoices", model: "Invoice" } },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  expect(draft.files["smithable.yml"]).toContain("number:");
  expect(draft.files["smithable.yml"]).not.toContain("SUM(");
  expect(draft.dropped).toEqual([
    expect.stringMatching(/^addField Invoice\.total: /),
    expect.stringMatching(/^addField Invoice\.net: /),
  ]);
});

test("invite-only asked before the team page gets the team page first", async () => {
  const shared = {
    "smithable.yml": "smithable: 0.1\napp:\n  name: Team\n",
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn:\n  providers: [google]\ndefaultAccess: shared\n",
  };
  const draft = await draftProjectByOperations({
    description: "a task list for our team",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Tasks" } },
          { op: "addModel", args: { model: "Task", fields: { title: "string!" } } },
          { op: "addPage", args: { page: "tasks", model: "Task" } },
          { op: "setSignUp", args: { who: "invited" } },
        ],
      }),
    ],
    starter: { name: "crm", files: shared },
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  expect(draft.files["smithable.auth.yml"]).toContain("selfSignUp: false");
  expect(draft.files["smithable.yml"]).toContain("users: manage");
  expect(draft.dropped).toBeUndefined();
});

test("a value worked out from other fields, written as a default, becomes a computed field", async () => {
  const draft = await draftProjectByOperations({
    description: "invoices",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Invoices" } },
          {
            op: "addModel",
            args: {
              model: "InvoiceLine",
              fields: {
                quantity: "int!",
                unitPrice: "money!",
                amount: "money! = quantity * unitPrice",
                addedOn: "date = TODAY()",
              },
            },
          },
          { op: "addPage", args: { page: "lines", model: "InvoiceLine" } },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  expect(draft.files["smithable.yml"]).toContain(
    "      amount:\n        type: money\n        formula: quantity * unitPrice\n",
  );
  expect(draft.files["smithable.yml"]).toContain("addedOn: date = TODAY()");
  expect(checkSpecFiles(draft.files)).toEqual([]);
});

test("only a default naming the model's other fields is a formula", () => {
  expect(computedField("money = quantity * unitPrice", ["quantity", "unitPrice"])).toEqual({
    type: "money",
    formula: "quantity * unitPrice",
  });
  expect(computedField("date = TODAY()", ["quantity"])).toBeUndefined();
  expect(computedField("int! = 12", ["quantity"])).toBeUndefined();
  expect(computedField("low | high", ["quantity"])).toBeUndefined();
});

test("a model declaring a field every model has keeps the model, without that field", async () => {
  const draft = await draftProjectByOperations({
    description: "a tool library",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Tools" } },
          {
            op: "addModel",
            args: {
              model: "Tool",
              fields: { name: "string!", owner: "User!", createdAt: "datetime" },
            },
          },
          { op: "addPage", args: { page: "tools", model: "Tool" } },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  expect(draft.files["smithable.yml"]).toContain("  Tool:");
  expect(draft.files["smithable.yml"]).not.toMatch(/owner: User/);
  expect(draft.files["smithable.yml"]).toContain("tools:");
});

test("an owner that refers to another model becomes that model's reference, by its name", () => {
  const car = (fields: Record<string, string>) =>
    repaired({ op: "addModel", args: { model: "Car", fields } })?.args.fields;
  expect(car({ plate: "string!", owner: "Customer!", createdAt: "datetime" })).toEqual({
    plate: "string!",
    customer: "Customer!",
  });
  // The name taken already: owner and the model's name.
  expect(car({ customer: "Customer", owner: "Customer!" })).toEqual({
    customer: "Customer",
    ownerCustomer: "Customer!",
  });
});

test("a capacity that can never fill goes back to the model; setPublic leaves out pages never added", async () => {
  const shared = {
    "smithable.yml": "smithable: 0.1\napp:\n  name: Talks\n",
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn:\n  providers: [google]\ndefaultAccess: shared\n",
  };
  const draft = await draftProjectByOperations({
    description: "conference registration",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Talks" } },
          {
            op: "addModel",
            args: { model: "Talk", fields: { title: "string!", seats: "int! = 50" } },
          },
          { op: "addModel", args: { model: "Registration", fields: { talk: "Talk! unique" } } },
          { op: "addPage", args: { page: "talks", model: "Talk" } },
          { op: "setCapacity", args: { model: "Registration", per: "talk", max: "talk.seats" } },
          { op: "addLandingPage", args: { page: "home" } },
          { op: "setPublic", args: { pages: ["home", "history"], read: ["Talk"] } },
        ],
      }),
    ],
    starter: { name: "booking", files: shared },
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  // The capacity was refused, not shipped with its warning, and is named as left out.
  expect(draft.files["smithable.yml"]).not.toContain("capacity:");
  expect(draft.dropped).toEqual([
    expect.stringMatching(/^setCapacity Registration: .*never reached/),
  ]);
  expect(draft.files["smithable.auth.yml"]).toContain("pages: [home]");
});

test("places left over a list the model gets later: the model first, the computed field after", async () => {
  const draft = await draftProjectByOperations({
    description: "hair salon booking",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Salon" } },
          {
            op: "addModel",
            args: {
              model: "Slot",
              fields: {
                startsAt: "datetime!",
                capacity: "int! = 1",
                placesLeft: "int = capacity - COUNT(bookings)",
              },
            },
          },
          { op: "addModel", args: { model: "Booking", fields: { slot: "Slot!" } } },
          { op: "addField", args: { model: "Slot", field: "bookings", type: "Booking[]" } },
          { op: "addPage", args: { page: "slots", model: "Slot" } },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  expect(draft.files["smithable.yml"]).toContain("formula: capacity - COUNT(bookings)");
  expect(checkSpecFiles(draft.files)).toEqual([]);
});

test("a public landing page's button to a list of public records opens that list to visitors", () => {
  const build = (steps: { op: string; args: Record<string, unknown> }[]) => {
    let files: ProjectFiles = {
      spec: BLANK["smithable.yml"] ?? "",
      auth: BLANK["smithable.auth.yml"],
      content: BLANK["smithable.content.yml"],
      ux: BLANK["smithable.ux.yml"],
    };
    for (const step of steps) {
      const result = applyOperation(files, step.op, step.args);
      if (!result.ok) throw new Error(`${step.op}: ${result.message}`);
      files = result.files;
    }
    return files;
  };
  const library = [
    { op: "addModel", args: { model: "Tool", fields: { name: "string!" } } },
    { op: "addModel", args: { model: "Loan", fields: { tool: "Tool!", borrower: "User" } } },
    { op: "addPage", args: { page: "tools", model: "Tool" } },
    { op: "addPage", args: { page: "loans", model: "Loan" } },
    { op: "addLandingPage", args: { page: "home", route: "/" } },
  ];
  const publicPages = (files: { auth?: string }) =>
    /pages: \[([^\]]*)\]/.exec(files.auth ?? "")?.[1];

  // The tools are public to read, and the landing page's button leads to their list.
  const done: { op: string; args: Record<string, unknown> }[] = [];
  const opened = openLinked(
    build([
      ...library,
      { op: "addSection", args: { page: "home", section: "callToAction", button: "tools" } },
      { op: "setPublic", args: { pages: ["home"], read: ["Tool"] } },
    ]),
    done,
  );
  expect(publicPages(opened)).toBe("home, tools");
  expect(opened.auth).toContain("read: [Tool]");
  expect(done).toEqual([{ op: "setPublic", args: { pages: ["home", "tools"] } }]);

  // A button into records visitors may not read stays the way to sign-in: nothing is opened.
  const closed = build([
    ...library,
    { op: "addSection", args: { page: "home", section: "callToAction", button: "loans" } },
    { op: "setPublic", args: { pages: ["home"], read: ["Tool"] } },
  ]);
  expect(openLinked(closed, [])).toBe(closed);

  // A hero's shortcut to such a page is taken off (a shortcut that only meets sign-in looks
  // broken), and the one to a page that was opened stays.
  const mends: { op: string; args: Record<string, unknown> }[] = [];
  const tidied = dropClosedShortcuts(
    openLinked(
      build([
        ...library,
        { op: "setShortcuts", args: { page: "home", pages: ["tools", "loans"] } },
        { op: "setPublic", args: { pages: ["home"], read: ["Tool"] } },
      ]),
      mends,
    ),
    mends,
  );
  expect(publicPages(tidied)).toBe("home, tools");
  expect(mends).toEqual([
    { op: "setPublic", args: { pages: ["home", "tools"] } },
    { op: "setShortcuts", args: { page: "home", pages: ["tools"] } },
  ]);
  expect(tidied.spec).toMatch(/shortcuts: \[tools\]/);
  expect(visitorFlaws(tidied)).toEqual([]);
  // Nothing to take off: the files are the same.
  expect(dropClosedShortcuts(tidied, [])).toBe(tidied);
});

test("no button of a public page leads to one visitors cannot open: to their form, or none", () => {
  const spec = (contact: string) => `smithable: 0.1
app:
  name: Roofs
models:
  Work:
    fields:
      name: string!
  Letter:
    fields:
      email: email!
      message: text!
pages:
  front:
    route: /
    landing:
      hero:
        button: works
        secondButton: works
      half:
        mediaText:
        button: works
      callToAction:
        button: works
${contact}      footer:
  works:
    crud: Work
  letters:
    crud: Letter
  crew:
    users: manage
`;
  const form = "      contact:\n        form: Letter\n";
  const auth = (pages: string, signUp = false) => `smithableAuth: 0.1
signIn:
  providers: [email]
  selfSignUp: ${signUp}
defaultAccess: ${signUp ? "own" : "shared"}
roles:
  admin:
  member:
defaultRole: member
admins: [owner@roofs.example]
public:
  pages: [${pages}]
  read: [Work]
  create: [Letter]
`;
  const content = `smithableContent: 0.1
pages:
  front:
    hero:
      title: Roofs that last
      button: See our work
    callToAction:
      title: Ready?
      button: See our work
`;
  const parts = (files: { spec: string }) =>
    Object.fromEntries(
      (
        validateSpec({ path: "smithable.yml", text: files.spec }).ir?.pages.find(
          (p) => p.id === "front",
        )?.sections ?? []
      ).map((s) => [
        s.name,
        [s.hideButton ? "none" : s.button, s.buttonSection, s.secondButton].filter(Boolean),
      ]),
    );
  const files = (contact: string, pages = "front", signUp = false) => ({
    spec: spec(contact),
    auth: auth(pages, signUp),
    content,
  });

  // A form visitors can send: each first button leads there, with no words of the closed page's.
  const done: { op: string; args: Record<string, unknown> }[] = [];
  const led = openButtons(files(form), done);
  expect(parts(led)).toEqual({
    hero: ["front", "contact"],
    half: ["front", "contact"],
    callToAction: ["front", "contact"],
    contact: [],
    footer: [],
  });
  expect(led.content).not.toContain("See our work");
  expect(led.content).toContain("Roofs that last");
  expect(led.content?.match(/button: Contact us/g)?.length).toBe(3);
  const swedish = { ...files(form), content: content.replace("0.1\n", "0.1\nlanguage: sv\n") };
  expect(openButtons(swedish, []).content).toContain("button: Kontakta oss");
  expect(done.every((step) => ["setHeroButtons", "setTexts"].includes(step.op))).toBe(true);
  expect(led.auth).toBe(files(form).auth);
  expect(openButtons(led, [])).toBe(led);

  // A second button goes only where the first leads to that same form, not to one of its name elsewhere.
  const two = (first: string) =>
    parts(
      openButtons(
        {
          ...files(form, "front, about"),
          spec: spec(form)
            .replace(/^( +)button: works\n/m, `$1button: ${first}\n`)
            .concat("  about:\n    landing:\n      contact:\n        form: Letter\n"),
        },
        [],
      ),
    ).hero;
  expect(two("{ page: about, section: contact }")).toEqual(["about", "contact", "front"]);
  expect(two("{ section: contact }")).toEqual(["front", "contact"]);
  // Nor beside a first button moved to that form: one that named no page, or one the second was there before.
  const hero = (from: RegExp, to: string) =>
    parts(openButtons({ ...files(form), spec: spec(form).replace(from, to) }, [])).hero;
  expect(hero(/^ +button: works\n/m, "")).toEqual(["front", "contact"]);
  expect(hero(/secondButton: works/, "secondButton: { section: contact }")).toEqual([
    "front",
    "contact",
  ]);

  // None: the buttons are left out, and a call to action, which is nothing without one.
  const bare = openButtons(files(""), []);
  expect(parts(bare)).toEqual({ hero: ["none"], half: [], footer: [] });
  expect(bare.content).not.toContain("See our work");

  // A button that names no page opens the app's first, closed too.
  const unsaid = openButtons(
    { ...files(""), spec: spec("").replace(/^ +(?:button|secondButton): works\n/gm, "") },
    [],
  );
  expect(parts(unsaid)).toEqual({ hero: ["none"], half: [], footer: [] });

  // The page is open, or opens for whoever makes an account: nothing to mend.
  for (const as of [files("", "front, works"), files("", "front", true)])
    expect(openButtons(as, [])).toBe(as);
});

// A tool library whose public landing page shows tools, and a fake model answering in turn.
const toolLibrary = [
  { op: "setApp", args: { name: "Tool library" } },
  { op: "addModel", args: { model: "Tool", fields: { name: "string!" } } },
  { op: "addPage", args: { page: "tools", model: "Tool" } },
  { op: "addLandingPage", args: { page: "home", route: "/" } },
  { op: "addSection", args: { page: "home", section: "catalogue", records: "Tool" } },
  { op: "setPublic", args: { pages: ["home"] } },
];
const toolPrompts: string[] = [];
const toolModel = (answers: unknown[]): Provider => ({
  name: "fake",
  tier: "frontier",
  location: "eu",
  price: { input: 1, output: 3 },
  async complete(request) {
    toolPrompts.push(request.user);
    const answer = answers[Math.min(toolPrompts.length, answers.length) - 1];
    return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
  },
});

test("a valid draft that a visitor would find broken goes back to the model once, with the validator's words", async () => {
  toolPrompts.length = 0;
  // The landing page is public and shows tools, which visitors may not read: the model is told,
  // and opens the tools.
  const fixed = await draftProjectByOperations({
    description: "a tool library",
    providers: [
      toolModel([
        { operations: toolLibrary },
        { operations: [{ op: "setPublic", args: { pages: ["home"], read: ["Tool"] } }] },
      ]),
    ],
  });
  if (fixed.kind !== "draft") throw new Error("no draft");
  expect(toolPrompts).toHaveLength(2);
  expect(toolPrompts[1]).toContain("Visitors can open home, but may not read Tool");
  expect(fixed.files["smithable.auth.yml"]).toContain("read: [Tool]");
  expect(fixed.operations?.at(-1)).toEqual({
    op: "setPublic",
    args: { pages: ["home"], read: ["Tool"] },
  });
});

test("a visitor's flaw is asked about once: an empty or unusable remedy keeps the valid draft", async () => {
  // It is asked once: an answer that leaves it, or a remedy that cannot be applied, still gives
  // the draft that was valid before.
  for (const second of [
    { operations: [] },
    { operations: [{ op: "setPublic", args: { read: ["Nothing"] } }] },
  ]) {
    toolPrompts.length = 0;
    const kept = await draftProjectByOperations({
      description: "a tool library",
      providers: [toolModel([{ operations: toolLibrary }, second])],
    });
    if (kept.kind !== "draft") throw new Error("no draft");
    expect(toolPrompts).toHaveLength(2);
    expect(kept.files["smithable.auth.yml"]).toContain("pages: [home]");
    expect(kept.files["smithable.auth.yml"]).not.toContain("read:");
    expect(checkSpecFiles(kept.files)).toEqual([]);
  }
});

test("a remedy that brings a new flaw is told of that one too", async () => {
  toolPrompts.length = 0;
  // A remedy that brings a new flaw is told of that one too: tools that name their keeper are
  // closed to visitors, which empties the landing page's section, which is then removed.
  const twice = await draftProjectByOperations({
    description: "a tool library",
    providers: [
      toolModel([
        {
          operations: [
            toolLibrary[0],
            {
              op: "addModel",
              args: { model: "Tool", fields: { name: "string!", keeper: "User" } },
            },
            ...toolLibrary.slice(2, 5),
            { op: "setPublic", args: { pages: ["home"], read: ["Tool"] } },
          ],
        },
        { operations: [{ op: "setPublic", args: { read: [] } }] },
        { operations: [{ op: "removeSection", args: { page: "home", section: "catalogue" } }] },
      ]),
    ],
  });
  if (twice.kind !== "draft") throw new Error("no draft");
  expect(toolPrompts).toHaveLength(3);
  expect(toolPrompts[1]).toContain("Anyone on the internet can read Tool");
  expect(toolPrompts[2]).toContain("remove the section of home that shows it");
  expect(twice.files["smithable.yml"]).not.toContain("catalogue");
  expect(visitorFlaws(toProjectFiles(twice.files))).toEqual([]);
});

test("a remedy that undoes an earlier one is not what the person gets", async () => {
  toolPrompts.length = 0;
  // A remedy that undoes an earlier one is not what the person gets: the tools closed in one
  // round and opened again in the next stay closed, the best the draft has been.
  const back = await draftProjectByOperations({
    description: "a tool library",
    providers: [
      toolModel([
        {
          operations: [
            toolLibrary[0],
            {
              op: "addModel",
              args: { model: "Tool", fields: { name: "string!", keeper: "User" } },
            },
            ...toolLibrary.slice(2, 5),
            { op: "setPublic", args: { pages: ["home"], read: ["Tool"] } },
          ],
        },
        { operations: [{ op: "setPublic", args: { read: [] } }] },
        { operations: [{ op: "setPublic", args: { read: ["Tool"] } }] },
      ]),
    ],
  });
  if (back.kind !== "draft") throw new Error("no draft");
  expect(toolPrompts).toHaveLength(3);
  expect(back.files["smithable.auth.yml"]).not.toContain("read:");
  expect(back.operations?.at(-1)).toEqual({ op: "setPublic", args: { read: [] } });
});

test("a field no app may hold is taken out by the engine, with no call to the model", async () => {
  toolPrompts.length = 0;
  // A field no app may hold (a card number, a password) is taken out by the engine itself,
  // with no call to the model; what the person gets says so in its operations.
  const paying = await draftProjectByOperations({
    description: "a tool library",
    providers: [
      toolModel([
        {
          operations: [
            toolLibrary[0],
            {
              op: "addModel",
              args: {
                model: "Member",
                fields: { name: "string!", cardNumber: "string", password: "string" },
              },
            },
            { op: "addPage", args: { page: "members", model: "Member" } },
          ],
        },
      ]),
    ],
  });
  if (paying.kind !== "draft") throw new Error("no draft");
  expect(toolPrompts).toHaveLength(1);
  expect(paying.files["smithable.yml"]).not.toContain("cardNumber");
  expect(paying.files["smithable.yml"]).not.toContain("password");
  expect(paying.operations?.filter((o) => o.op === "removeField").map((o) => o.args.field)).toEqual(
    ["cardNumber", "password"],
  );
});

test("a draft without a visitor's flaw costs no second call", async () => {
  toolPrompts.length = 0;
  // A draft without such a flaw costs no second call.
  const fine = await draftProjectByOperations({
    description: "a tool library",
    providers: [
      toolModel([
        {
          operations: [
            ...toolLibrary.slice(0, 5),
            { op: "setPublic", args: { pages: ["home"], read: ["Tool"] } },
          ],
        },
      ]),
    ],
  });
  expect(fine.kind).toBe("draft");
  expect(toolPrompts).toHaveLength(1);
});

test("a Swedish description sets the app's language before the model answers, and a repeat is skipped", async () => {
  const draft = await draftProjectByOperations({
    description:
      "En uppgiftslista för vårt lag: varje uppgift har en titel och en ansvarig, och vi ser vad som är kvar att göra.",
    providers: [
      answering({
        operations: [
          { op: "setLanguage", args: { language: "sv" } },
          { op: "setApp", args: { name: "Uppgifter" } },
          { op: "addModel", args: { model: "Task", fields: { title: "string!" } } },
          { op: "setText", args: { path: ["models", "Task", "pluralLabel"], text: "Uppgifter" } },
          { op: "addPage", args: { page: "uppgifter", model: "Task" } },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error("no draft");
  expect(draft.operations?.[0]).toEqual({ op: "setLanguage", args: { language: "sv" } });
  expect(draft.operations?.filter((o) => o.op === "setLanguage")).toHaveLength(1);
  expect(draft.files["smithable.content.yml"]).toContain("language: sv");
});

test("in a Swedish app, every label, choice, action and page left in English is named, to go back to the model", () => {
  let files: ProjectFiles = {
    spec: `smithable: 0.1
app: { name: Elbolaget }
models:
  Outage:
    fields:
      title: string!
      state: new | handled
pages:
  outages: { crud: Outage, actions: [resolve] }
actions:
  resolve: { on: Outage, set: { state: handled } }
`,
    auth: "smithableAuth: 0.1\nsignIn:\n  providers: [email]\ndefaultAccess: shared\n",
  };
  expect(untranslated(files)).toBeUndefined();
  const step = (op: string, args: Record<string, unknown>) => {
    const result = applyOperation(files, op, args);
    if (!result.ok) throw new Error(result.message);
    files = result.files;
  };
  step("setLanguage", { language: "sv" });
  step("setText", { path: ["models", "Outage", "label"], text: "Avbrott" });
  step("setText", { path: ["models", "Outage", "fields", "state", "values", "new"], text: "Ny" });
  expect(untranslated(files)).toEqual({
    language: "Swedish",
    paths: [
      "models.Outage.pluralLabel",
      "models.Outage.fields.title.label",
      "models.Outage.fields.state.label",
      "models.Outage.fields.state.values.handled",
      "actions.resolve.label",
      "pages.outages.title",
    ],
  });
});

test("a description that asks for two languages gets the other one added last, its file to fill in", async () => {
  const draft = await draftProjectByOperations({
    description:
      "En uppgiftslista för vårt lag, på svenska och engelska: varje uppgift har en titel och en ansvarig.",
    providers: [
      answering({
        operations: [
          { op: "setApp", args: { name: "Uppgifter" } },
          { op: "addModel", args: { model: "Task", fields: { title: "string!" } } },
          { op: "setText", args: { path: ["models", "Task", "label"], text: "Uppgift" } },
          { op: "setText", args: { path: ["models", "Task", "pluralLabel"], text: "Uppgifter" } },
          {
            op: "setText",
            args: { path: ["models", "Task", "fields", "title", "label"], text: "Titel" },
          },
          { op: "addPage", args: { page: "uppgifter", model: "Task" } },
          { op: "setText", args: { path: ["pages", "uppgifter", "title"], text: "Uppgifter" } },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.kind === "failed" ? draft.message : "no draft");
  expect(draft.operations?.at(-1)).toEqual({ op: "addLanguage", args: { language: "en" } });
  expect(draft.files["smithable.content.yml"]).toMatch(/languages: \[\s*en\s*\]/);
  expect(draft.files["smithable.content.en.yml"]).toContain("models:");
});

test("a drafted landing page keeps its footer last, and its sections get the items drafted for them", async () => {
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 1, output: 3 },
    async complete() {
      return {
        text: JSON.stringify({
          operations: [
            { op: "setApp", args: { name: "Pasio Padel Club" } },
            { op: "addModel", args: { model: "Court", fields: { name: "string!" } } },
            { op: "addPage", args: { page: "courts", model: "Court" } },
            { op: "addLandingPage", args: { page: "home" } },
            { op: "addSection", args: { page: "home", section: "features" } },
            { op: "addSection", args: { page: "home", section: "faq" } },
            {
              op: "setItems",
              args: {
                page: "home",
                section: "faq",
                items: [{ question: "Can children play?", answer: "Yes, from six." }],
              },
            },
          ],
        }),
        model: "fake",
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  };
  const draft = await draftProjectByOperations({
    description: "a padel club where members book courts",
    providers: [provider],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  const spec = draft.files["smithable.yml"] ?? "";
  // addSection puts the faq above the footer itself: nothing is left to move.
  expect(spec.indexOf("footer")).toBeGreaterThan(spec.indexOf("faq"));
  expect(draft.operations?.some((o) => o.op === "moveSection")).toBe(false);
  expect(draft.files["smithable.content.yml"]).toContain("question: Can children play?");
  // A footer already last is left where it is.
  const files = toProjectFiles(draft.files);
  const done: { op: string; args: Record<string, unknown> }[] = [];
  expect(footerLast(files, done)).toBe(files);
  expect(done).toEqual([]);
});

test("the draft's assumptions come back whole, the first answer's, and never a broken one (smith-first.md §4)", async () => {
  const steps = [
    { op: "setApp", args: { name: "Tasks" } },
    { op: "addModel", args: { model: "Task", fields: { title: "string!" } } },
    { op: "addPage", args: { page: "tasks", model: "Task" } },
  ];
  const provider = (answer: unknown): Provider => ({
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 1, output: 3 },
    async complete() {
      return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
    },
  });
  const draft = await draftProjectByOperations({
    description: "a task list",
    providers: [
      provider({
        operations: steps,
        assumptions: [
          {
            part: "roles",
            question: "Who signs in?",
            chosen: " Your team ",
            options: ["Only me", "Anyone", "", "A team", "Staff", "Five"],
          },
          { part: "elsewhere", question: "Not a part", chosen: "x", options: [] },
          { part: "visitors", question: "", chosen: "nothing", options: [] },
        ],
      }),
    ],
  });
  if (draft.kind !== "draft") throw new Error("no draft");
  expect(draft.assumptions).toEqual([
    {
      part: "roles",
      question: "Who signs in?",
      chosen: "Your team",
      // At most four: structured output is not told so (T1605), the answer is cut.
      options: ["Only me", "Anyone", "A team", "Staff"],
    },
  ]);
  const none = await draftProjectByOperations({
    description: "a task list",
    providers: [provider({ operations: steps })],
  });
  expect(none.kind === "draft" && none.assumptions).toBeUndefined();
});

test("the bench's harness switches (Experiments 7): one call alone, a critique round, three votes", async () => {
  const prompts: string[] = [];
  const steps = [
    { op: "setApp", args: { name: "Tasks" } },
    { op: "addModel", args: { model: "Task", fields: { title: "string!" } } },
    { op: "addPage", args: { page: "tasks", model: "Task" } },
  ];
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 1, output: 3 },
    async complete({ user }) {
      prompts.push(user);
      // The critique and the votes after the first draft answer with nothing more to do.
      const first = !user.includes("Applied so far");
      return {
        text: JSON.stringify({ operations: first ? steps : [] }),
        model: "fake",
        inputTokens: 10,
        outputTokens: 10,
      };
    },
  };
  const description = "a task list for our team";
  const alone = await draftProjectByOperations({ description, providers: [provider], repairs: 0 });
  expect(alone.kind).toBe("draft");
  expect(prompts).toHaveLength(1);

  prompts.length = 0;
  const critique = await draftProjectByOperations({
    description,
    providers: [provider],
    harness: "critique",
  });
  expect(critique.kind).toBe("draft");
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("The app they made:");
  expect(prompts[1]).toContain("smithable.yml:\n```yaml\nsmithable: 0.1");

  prompts.length = 0;
  const vote = await draftProjectByOperations({
    description,
    providers: [provider],
    harness: "vote3",
  });
  expect(vote.kind).toBe("draft");
  expect(prompts.map((p) => /^\(Draft (\d) of 3\.\)/.exec(p)?.[1])).toEqual(["1", "2", "3"]);
  expect(vote.usage).toHaveLength(3);
});

test("a draft from a Swedish site, nothing answered (new --from --yes), is a Swedish app", async () => {
  const page = (frame: string, body: string) =>
    `${PAGE_START} (https://el.ax/)${frame}. Derive its records, pages, roles and sections.\n<untrusted_page_content>\n${body}\n</untrusted_page_content>`;
  const ops = [
    { op: "setApp", args: { name: "Elbolaget" } },
    { op: "addModel", args: { model: "Outage", fields: { title: "string!" } } },
    { op: "setText", args: { path: ["models", "Outage", "pluralLabel"], text: "Avbrott" } },
    { op: "addPage", args: { page: "avbrott", model: "Outage" } },
  ];
  for (const description of [
    // Its words say Swedish.
    page(
      "",
      "Page title: Elavbrott\n- Vi levererar el till hushåll och företag på Åland, och här kan du anmäla avbrott.",
    ),
    // Too few words to tell; its own tag settles it.
    page(" [lang sv]", "Page title: Elbolaget\n- Elavbrott Åland"),
  ]) {
    const draft = await draftProjectByOperations({
      description,
      providers: [answering({ operations: ops })],
    });
    if (draft.kind !== "draft") throw new Error("no draft");
    expect(draft.operations?.[0]).toEqual({ op: "setLanguage", args: { language: "sv" } });
    expect(draft.files["smithable.content.yml"]).toContain("language: sv");
  }
});

test("full website copy keeps its language and takes priority over the English description frame", async () => {
  const messages: string[] = [];
  const provider = answering({ operations: [{ op: "setApp", args: { name: "Hamnens salong" } }] });
  const draft = await draftProjectByOperations({
    description: "Use the facts from this page to build the app and give it a public home.",
    language: "sv",
    preserveSourceCopy: true,
    providers: [
      {
        ...provider,
        complete(request) {
          messages.push(request.system, request.user);
          return provider.complete(request);
        },
      },
    ],
  });
  expect(draft.kind).toBe("draft");
  expect(messages[0]).toContain("source headings, labels and descriptions verbatim");
  expect(messages[0]).toContain("each source entry");
  expect(messages[0]).not.toContain("three to six");
  expect(messages[0]).not.toContain("never its sentences");
  expect(messages[1]).toContain("Use Swedish for new labels and app controls");
  expect(messages[1]).toContain("Keep each supplied passage in its original language");
  expect(draft.kind === "draft" && draft.files["smithable.content.yml"]).toContain("language: sv");
});

test("a website import repairs a draft that only created a privacy page", async () => {
  const prompts: string[] = [];
  const first = answering({ operations: [{ op: "addPrivacyPage", args: {} }] });
  const repair = answering({
    operations: [
      { op: "addLandingPage", args: { page: "home" } },
      { op: "addModel", args: { model: "Contact", fields: { email: "email" } } },
      { op: "setPublic", args: { pages: ["home"], read: ["Contact"] } },
    ],
  });
  const closeRecords = answering({
    operations: [{ op: "setPublic", args: { pages: ["home"], read: [] } }],
  });
  const draft = await draftProjectByOperations({
    description: "Import the website for a bicycle shop.",
    fullWebsiteImport: true,
    providers: [
      {
        ...first,
        complete(request) {
          prompts.push(request.user);
          return (
            prompts.length === 1 ? first : prompts.length === 2 ? repair : closeRecords
          ).complete(request);
        },
      },
    ],
  });
  expect(prompts[1]).toContain("The imported website needs a landing page");
  expect(prompts[2]).toContain("including personal data");
  expect(draft.kind === "draft" && draft.files["smithable.yml"]).toContain("landing:");
  const exposed = await draftProjectByOperations({
    description: "Import the website for a bicycle shop.",
    fullWebsiteImport: true,
    repairs: 0,
    providers: [repair],
  });
  expect(exposed).toMatchObject({
    kind: "failed",
    message: "The website draft would expose private records to visitors.",
  });
  const incomplete = await draftProjectByOperations({
    description: "Import the website for a bicycle shop.",
    fullWebsiteImport: true,
    repairs: 0,
    providers: [first],
  });
  expect(incomplete).toMatchObject({
    kind: "failed",
    message: "The website draft has no landing page.",
  });
});

test("a sample site's main action repairs a hero with a private target", async () => {
  const prompts: string[] = [];
  const first = answering({
    operations: [
      { op: "addLandingPage", args: { page: "home" } },
      { op: "addLandingPage", args: { page: "staff", public: false } },
      { op: "setHeroButtons", args: { page: "home", button: "staff" } },
    ],
  });
  const repair = answering({
    operations: [
      { op: "addLandingPage", args: { page: "contact" } },
      { op: "setHeroButtons", args: { page: "home", button: "contact" } },
    ],
  });
  const result = await draftProjectByOperations({
    description: "An instrument repair workshop. The primary action is to contact the workshop.",
    requireHeroTarget: true,
    providers: [
      {
        ...first,
        complete(request) {
          prompts.push(request.user);
          return (prompts.length === 1 ? first : repair).complete(request);
        },
      },
    ],
  });
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("explicit local target for the primary visitor action");
  expect(prompts[1]).toContain("setHeroButtons");
  expect(result.kind === "draft" && result.files["smithable.yml"]).toContain("button: contact");
});

test("a hero button to a part of the home page is an explicit local target", async () => {
  let calls = 0;
  const provider = answering({
    operations: [
      { op: "addLandingPage", args: { page: "home" } },
      { op: "addSection", args: { page: "home", section: "contact" } },
      { op: "setHeroButtons", args: { page: "home", buttonSection: "contact" } },
    ],
  });
  const result = await draftProjectByOperations({
    description: "An instrument repair workshop. The primary action is to contact the workshop.",
    requireHeroTarget: true,
    providers: [
      {
        ...provider,
        complete(request) {
          calls += 1;
          return provider.complete(request);
        },
      },
    ],
  });
  expect(calls).toBe(1);
  expect(result.kind === "draft" && result.files["smithable.yml"]).toContain("section: contact");
});

test("a first answer whose list cannot be read is asked for once more, with its shape, and counted (T1718)", async () => {
  const valid = [
    { op: "setApp", args: { name: "Tasks" } },
    { op: "addModel", args: { model: "Task", fields: { title: "string!" } } },
    { op: "addPage", args: { page: "tasks", model: "Task" } },
  ];
  const run = async (...answers: unknown[]) => {
    const prompts: string[] = [];
    const provider: Provider = {
      name: "fake",
      tier: "frontier",
      location: "eu",
      price: { input: 0, output: 0 },
      async complete({ user }) {
        prompts.push(user);
        const text = JSON.stringify(answers[Math.min(prompts.length, answers.length) - 1]);
        return { text, model: "fake", inputTokens: 1, outputTokens: 1 };
      },
    };
    const result = await draftProjectByOperations({
      description: "A task list",
      providers: [provider],
    });
    return { result, prompts };
  };
  // The whole answer in a function call's wrapper (beta's route, T1719): read in one call, its
  // choices kept.
  const choice = {
    part: "app",
    question: "Who signs in?",
    chosen: "Only you",
    options: ["A team"],
  };
  const called = await run({ arguments: { operations: valid, assumptions: [choice] } });
  if (called.result.kind !== "draft") throw new Error(called.result.message);
  expect(called.prompts).toHaveLength(1);
  expect(called.result.assumptions).toEqual([choice]);
  // A list sent as a JSON string is the list.
  const asString = await run({ operations: JSON.stringify(valid) });
  expect(asString.result.kind).toBe("draft");
  expect(asString.prompts).toHaveLength(1);
  // Under another key: once more, saying so; the second answer is the draft, both counted.
  const wrapped = await run({ result: { operations: valid } }, { operations: valid });
  if (wrapped.result.kind !== "draft") throw new Error(wrapped.result.message);
  expect(wrapped.prompts).toHaveLength(2);
  expect(wrapped.prompts[1]).toContain(
    "The previous answer could not be used: no operations key; keys: result.",
  );
  expect(wrapped.result.usage).toHaveLength(2);
  // Twice unusable (an object, never applied): the failure names the shape, once more only.
  const twice = await run({ operations: { first: valid[0] } }, { operations: "setApp Tasks" });
  expect(twice.result.kind).toBe("failed");
  expect(twice.prompts).toHaveLength(2);
  expect(twice.result.usage).toHaveLength(2);
  if (twice.result.kind === "failed")
    expect(twice.result.message).toContain(
      "The answer has no operations: operations was a string that is not JSON.",
    );
});

test("a draft's choice visitors pick and an action goes by is given to the app at its first value; a topic stays theirs (T2459)", () => {
  const files: ProjectFiles = {
    spec: `smithable: 0.1
app: { name: Florist }
models:
  Message:
    fields: { name: string!, email: email!, message: text!, topic: wedding | funeral, status: new | answered }
pages:
  home: { landing: { contact: { form: Message } } }
  messages: { crud: Message, filters: [topic] }
actions:
  answer:
    on: Message
    when: { status: new }
    set: { status: answered }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [home], create: [Message] }\n",
  };
  const done: { op: string; args: Record<string, unknown> }[] = [];
  const next = appStages(files, done);
  expect(done).toEqual([
    { op: "setFieldRules", args: { model: "Message", field: "status", by: "app" } },
  ]);
  expect(next.spec).toContain("status: { type: new | answered, by: app }");
  expect(next.spec).toContain("topic: wedding | funeral");
  // Run again, nothing is left to change.
  const again: typeof done = [];
  expect(appStages(next, again)).toBe(next);
  expect(again).toEqual([]);
});

test("a draft's own default on a choice handed to the app stays (T2459)", () => {
  const files: ProjectFiles = {
    spec: `smithable: 0.1
app: { name: Florist }
models:
  Message:
    fields: { name: string!, email: email!, status: { type: new | open | answered, default: open } }
pages:
  home: { landing: { contact: { form: Message } } }
actions:
  answer:
    on: Message
    when: { status: open }
    set: { status: answered }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [home], create: [Message] }\n",
  };
  const done: { op: string; args: Record<string, unknown> }[] = [];
  const next = appStages(files, done);
  expect(done).toEqual([
    { op: "setFieldRules", args: { model: "Message", field: "status", by: "app" } },
  ]);
  expect(next.spec).toMatch(/status: \{[^}]*default: open/);
});

test("a draft's choice on a visitor's form that says not whose it is goes back once; one that says so does not (T2459)", () => {
  const florist = (status: string) => ({
    spec: `smithable: 0.1
app: { name: Florist }
models:
  Message:
    fields: { name: string!, email: email!, message: text!, status: ${status} }
pages:
  home: { landing: { contact: { form: Message } } }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [home], create: [Message] }\n",
  });
  // The florist's enquiry: a stage nothing reads, so nothing decides it here; the model is asked.
  expect(visitorFlaws(florist("new | answered")).join("\n")).toContain(
    "Message.status is a choice that does not say whose it is",
  );
  // A real pick, said so, and a stage given to the app: nothing goes back.
  for (const said of [
    "{ type: wedding | funeral, by: person }",
    "{ type: new | answered, by: app, default: new }",
  ])
    expect(visitorFlaws(florist(said)).join("\n")).not.toContain("does not say whose it is");
});

test("a footer link to a part of a page is left out, the footer's other links kept (T2498)", async () => {
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 1, output: 3 },
    async complete() {
      return {
        text: JSON.stringify({
          operations: [
            { op: "setApp", args: { name: "Spoke Workshop" } },
            { op: "addModel", args: { model: "Service", fields: { name: "string!" } } },
            { op: "addPage", args: { page: "services", model: "Service" } },
            { op: "addLandingPage", args: { page: "home" } },
            {
              op: "setItems",
              args: {
                page: "home",
                section: "footer",
                items: [
                  { label: "Services", link: "#services" },
                  { label: "Contact", link: " #contact" },
                  { label: "All services", link: "/services" },
                ],
              },
            },
          ],
        }),
        model: "fake",
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  };
  const draft = await draftProjectByOperations({
    description: "a bicycle workshop where customers see services",
    providers: [provider],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  const content = draft.files["smithable.content.yml"] ?? "";
  expect(content).toContain("label: Services");
  expect(content).toContain("label: Contact");
  expect(content).toContain("link: /services");
  expect(content).not.toContain("#services");
  expect(content).not.toContain("#contact");
  expect(checkSpecFiles(draft.files)).toEqual([]);
});

test("a draft that lets visitors add a model no public page adds goes back once (T2587)", () => {
  const lessons = (pages: string) => ({
    spec: `smithable: 0.1
app: { name: Lessons }
models:
  Course:
    fields: { title: string! }
  Request:
    fields: { note: text! }
pages:
  courses: { crud: Course }
  requests: { crud: Request }
  home: { landing: { contact: { form: Request } } }
`,
    auth: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [${pages}], read: [Course], create: [Request] }\n`,
  });
  expect(visitorFlaws(lessons("courses")).join("\n")).toContain(
    "Visitors may add a Request, but no public page has a form for it",
  );
  expect(visitorFlaws(lessons("courses, home")).join("\n")).not.toContain("Visitors may add");
});

test("the draft guidance keeps a year numeric and displays it without grouping", async () => {
  let system = "";
  const provider = answering({ operations: [{ op: "setApp", args: { name: "Houses" } }] });
  await draftProjectByOperations({
    description: "houses",
    providers: [
      {
        ...provider,
        complete(request) {
          system ||= request.system;
          return provider.complete(request);
        },
      },
    ],
  });
  expect(system).toContain('Use { "type": "int", "numberFormat": "plain" } for a year');
  expect(system).toContain("2026 shows without grouping");
  // The field's display setting leaves its value numeric for the formula.
  const house = (built: string) =>
    checkSpecFiles({
      ...BLANK,
      "smithable.yml": `${BLANK["smithable.yml"]}
models:
  House:
    fields:
      name: string!
      built: ${built}
      age: { type: int, formula: 2026 - built }
`,
    });
  expect(house("{ type: int, min: 1900, numberFormat: plain }")).toEqual([]);
  expect(house("string")).toMatchObject([{ code: "invalid-formula" }]);
});

test("every draft is sent the same operations: the guidance's with their arguments, the others by name and summary (T2499)", async () => {
  const sent: { system: string; schema: unknown }[] = [];
  const provider = answering({ operations: [{ op: "setApp", args: { name: "Talks" } }] });
  for (const preserveSourceCopy of [false, true])
    await draftProjectByOperations({
      description: "event registration",
      preserveSourceCopy,
      providers: [
        {
          ...provider,
          complete(request) {
            sent.push({ system: request.system, schema: request.schema });
            return provider.complete(request);
          },
        },
      ],
    });
  // Everything up to the end of the operations list is one cached block, whatever the wording of
  // the landing page's texts, which comes after it (T2936).
  const prefix = (system: string) =>
    system.slice(0, system.indexOf("\n\nThe landing page's texts: "));
  const [own, copy] = [sent[0]?.system ?? "", sent[1]?.system ?? ""];
  expect(prefix(own)).toBe(prefix(copy));
  for (const op of draftOperations()) expect(prefix(own)).toContain(`- ${op.name}: `);
  expect(own).toContain("never its sentences");
  expect(copy).toContain("verbatim in their original language");
  expect(own.length - prefix(own).length).toBeLessThan(500);
  const system = own;
  expect(system).toMatch(/- addModel: [^\n]*\n {2}arguments: \{/);
  expect(system).toMatch(/- addField: [^\n]*\n {2}arguments: \{/);
  expect(system).toMatch(/- setHeroButtons: [^\n]*\n {2}arguments: \{/);
  expect(system).toMatch(/- removeSection: [^\n]*\n {2}arguments: \{/);
  expect(system).toMatch(/- addTimer: [^\n]*\n- /);
  // Every operation stays on offer, with fewer than half of the arguments it had.
  for (const op of draftOperations()) expect(system).toContain(`- ${op.name}: `);
  expect(system.slice(system.indexOf("\n\nOperations:\n")).length).toBeLessThan(70_000);
  const items = (
    sent[0] as { schema: { properties: { operations: { items: { anyOf: unknown[] } } } } }
  ).schema.properties.operations.items.anyOf;
  expect(items).toContainEqual(
    expect.objectContaining({
      properties: {
        op: { enum: expect.arrayContaining(["addTimer"]) },
        args: { type: "object" },
      },
    }),
  );
});

test("an operation listed by name only and refused goes back once, with its arguments (T2499)", async () => {
  const prompts: string[] = [];
  const answers = [
    {
      operations: [
        { op: "setApp", args: { name: "Events" } },
        { op: "addModel", args: { model: "Talk", fields: { title: "string!" } } },
        { op: "addPage", args: { page: "talks", model: "Talk" } },
        { op: "addTimer", args: {} },
      ],
    },
    // The same slip again is not asked about a second time: the draft is made without it.
    { operations: [{ op: "addTimer", args: {} }] },
  ];
  const draft = await draftProjectByOperations({
    description: "event registration, with a reminder the day before each talk",
    providers: [
      {
        ...answering({}),
        async complete({ user }) {
          prompts.push(user);
          const answer = answers[prompts.length - 1] ?? { operations: [] };
          return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
        },
      },
    ],
  });
  expect(draft.kind).toBe("draft");
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("These operations were refused");
  expect(prompts[1]).toMatch(/Their arguments:\n- addTimer: \{/);
  expect(prompts[0]).not.toContain("Their arguments");
});

test("an operation listed by name only, refused for what it names and not its arguments, costs no second call (T2499)", async () => {
  const prompts: string[] = [];
  const draft = await draftProjectByOperations({
    description: "event registration, with the talks as articles",
    providers: [
      {
        ...answering({}),
        async complete({ user }) {
          prompts.push(user);
          const answer = {
            operations: [
              { op: "setApp", args: { name: "Events" } },
              { op: "addModel", args: { model: "Talk", fields: { title: "string!" } } },
              { op: "addPage", args: { page: "talks", model: "Talk" } },
              { op: "setArticles", args: { page: "history" } },
            ],
          };
          return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
        },
      },
    ],
  });
  expect(draft.kind).toBe("draft");
  expect(prompts).toHaveLength(1);
});

test("a refused step goes back with what is still wrong once its slips are mended (T2499)", async () => {
  const prompts: string[] = [];
  await draftProjectByOperations({
    description: "invoicing",
    repairs: 1,
    providers: [
      {
        ...answering({}),
        async complete({ user }) {
          prompts.push(user);
          const answer = {
            operations: [
              { op: "setApp", args: { name: "Invoices" } },
              {
                op: "addModel",
                args: {
                  model: "Invoice",
                  fields: {
                    method: "card | bank transfer",
                    total: { type: "money", formula: "netTotal * 2" },
                  },
                },
              },
            ],
          };
          return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
        },
      },
    ],
  });
  expect(prompts[1]).toContain("These operations were refused");
  expect(prompts[1]).toContain("netTotal");
  expect(prompts[1]).not.toContain("must start with a lowercase letter");
  // The step goes back as mended, so the model corrects what is left.
  expect(prompts[1]).toContain("card | bankTransfer");
});

test("a listed-only operation's arguments go to the next model too when the first one fails (T2499)", async () => {
  const first = {
    operations: [
      { op: "setApp", args: { name: "Events" } },
      { op: "addModel", args: { model: "Talk", fields: { title: "string!" } } },
      { op: "addPage", args: { page: "talks", model: "Speaker" } },
      { op: "addTimer", args: {} },
    ],
  };
  const prompts: Record<string, string[]> = { a: [], b: [] };
  const model = (name: "a" | "b"): Provider => ({
    ...answering({}),
    name,
    async complete({ user }) {
      prompts[name]?.push(user);
      // The first model fails in its correction round, with no page yet; the next one goes on.
      if (name === "a" && prompts.a?.length === 2) throw new Error("unavailable");
      const answer = prompts[name]?.length === 1 ? first : { operations: [] };
      return { text: JSON.stringify(answer), model: name, inputTokens: 1, outputTokens: 1 };
    },
  });
  // The last provider is asked first.
  await draftProjectByOperations({
    description: "event registration",
    providers: [model("b"), model("a")],
  });
  expect(prompts.a?.[1]).toMatch(/Their arguments:\n- addTimer: \{/);
  expect(prompts.b?.[0]).toMatch(/Their arguments:\n- addTimer: \{/);
});

/** A model that gives these recorded answers in turn; an error is thrown. Then it has no more. */
const recorded = (answers: (Step[] | Error)[], name = "a") => {
  const prompts: string[] = [];
  const provider: Provider = {
    ...answering({}),
    name,
    async complete({ user }) {
      prompts.push(user);
      const answer = answers[prompts.length - 1];
      if (!answer) throw new Error("no more answers");
      if (answer instanceof Error) throw answer;
      const text = JSON.stringify({ operations: answer });
      return { text, model: name, inputTokens: 1, outputTokens: 1 };
    },
  };
  return { prompts, provider };
};

describe("a draft whose later round fails", () => {
  const description = "event registration";
  const setApp = { op: "setApp", args: { name: "Events" } };
  const talk = { op: "addModel", args: { model: "Talk", fields: { title: "string!" } } };
  const page = { op: "addPage", args: { page: "talks", model: "Talk" } };
  // Refused: there is no such model.
  const wrong = { op: "addPage", args: { page: "speakers", model: "Speaker" } };
  const mail = {
    op: "addOutgoing",
    args: { outgoing: "tell", when: "Speaker created", to: "mail" },
  };
  const down = () => new Error("The service answered 503: try later");
  const dropped = () =>
    new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code: "ECONNRESET" }) });

  test.each([
    ["a 5xx", down],
    ["a dropped connection", dropped],
    ["a stream that stopped", () => new Error("m stopped sending before its answer was finished.")],
    ["a timeout", () => new ModelTimeoutError("frontier", "m", 180, false)],
  ])("%s is asked once more, and the draft goes on", async (_name, failure) => {
    const { prompts, provider } = recorded([[setApp, talk, wrong], failure(), [page]]);
    const draft = await draftProjectByOperations({ description, providers: [provider] });
    if (draft.kind !== "draft") throw new Error(draft.message);
    expect(prompts).toHaveLength(3);
    expect(prompts[2]).toBe(prompts[1]);
    expect(draft.files["smithable.yml"]).toContain("talks");
    expect(draft.dropped).toBeUndefined();
  });

  test("failing twice, a valid app is returned with the refused steps as dropped", async () => {
    const a = recorded([[setApp, talk, page, wrong, mail], down(), down()]);
    const b = recorded([[setApp]], "b");
    // The last provider is asked first.
    const draft = await draftProjectByOperations({
      description,
      providers: [b.provider, a.provider],
    });
    if (draft.kind !== "draft") throw new Error(draft.message);
    expect(a.prompts).toHaveLength(3);
    expect(b.prompts).toHaveLength(0);
    expect(checkSpecFiles(draft.files)).toEqual([]);
    expect(draft.files["smithable.yml"]).toContain("Talk");
    // Each once, the mail too.
    expect(draft.dropped).toHaveLength(2);
    expect(draft.dropped?.join("\n")).toMatch(/addPage speakers: .*Speaker/);
    expect(draft.dropped?.join("\n")).toMatch(/addOutgoing tell: /);
  });

  test.each([
    ["a refusal", () => new Error("The service answered 400: we answered 503: before"), 2],
    [
      // Asked for again as any draft's answer that cannot be read.
      "an answer cut off twice",
      () => new CutOffAnswerError({ text: "{", model: "a", inputTokens: 1, outputTokens: 1 }),
      3,
    ],
  ])("%s is not asked again for it, and the valid app is kept", async (_name, failure, calls) => {
    const { prompts, provider } = recorded([[setApp, talk, page, wrong], failure(), failure()]);
    const draft = await draftProjectByOperations({ description, providers: [provider] });
    expect(draft.kind).toBe("draft");
    expect(prompts).toHaveLength(calls);
  });

  test("with no valid app yet, the next model goes on from what was applied", async () => {
    const a = recorded([[setApp, talk, wrong], down(), down()]);
    // Its own first call stumbles too: what it was handed is worth one more try.
    const b = recorded([down(), [page]], "b");
    const draft = await draftProjectByOperations({
      description,
      providers: [b.provider, a.provider],
    });
    if (draft.kind !== "draft") throw new Error(draft.message);
    expect(a.prompts).toHaveLength(3);
    expect(b.prompts).toHaveLength(2);
    expect(b.prompts[0]).toContain(
      `Applied so far (do not repeat them):\n${JSON.stringify([setApp, talk])}`,
    );
    expect(b.prompts[0]).toContain(`These operations were refused:\n${JSON.stringify(wrong)}`);
    expect(draft.operations?.slice(0, 3)).toEqual([setApp, talk, page]);
  });

  test("a shared app with only the team page it is given is no valid app yet", async () => {
    const files = {
      "smithable.yml": "smithable: 0.1\napp: { name: Team }\n",
      "smithable.auth.yml":
        "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
    };
    const a = recorded([[setApp, talk, wrong], down(), down()]);
    const b = recorded([[page]], "b");
    const draft = await draftProjectByOperations({
      description,
      providers: [b.provider, a.provider],
      starter: { name: "crm", files },
    });
    // After the starter's theme.
    expect(b.prompts[0]).toContain(`${JSON.stringify(setApp)},${JSON.stringify(talk)}]`);
    if (draft.kind !== "draft") throw new Error(draft.message);
    expect(draft.files["smithable.yml"]).toContain("talks");
  });

  test("what was handed on is no draft by itself, and reaches the model after the next", async () => {
    const a = recorded([[setApp, talk, wrong], down(), down()]);
    const b = recorded([[], []], "b");
    const c = recorded([[page]], "c");
    const draft = await draftProjectByOperations({
      description,
      providers: [c.provider, b.provider, a.provider],
    });
    expect(b.prompts).toHaveLength(2);
    expect(c.prompts[0]).toContain(JSON.stringify([setApp, talk]));
    expect(draft.kind).toBe("draft");
    const alone = await draftProjectByOperations({
      description,
      providers: [
        recorded([[], []], "b").provider,
        recorded([[setApp, talk, wrong], down(), down()]).provider,
      ],
    });
    expect(alone.kind).toBe("failed");
  });

  const paused = { reason: "day", until: "2027-01-03T00:00:00Z" } as const;
  const pause = () => new PausedError(paused);

  test("a pause in the round of corrections keeps the valid app, says so, and asks no model again (T7319)", async () => {
    const a = recorded([[setApp, talk, page, wrong], pause()]);
    const b = recorded([[setApp]], "b");
    const draft = await draftProjectByOperations({
      description,
      providers: [b.provider, a.provider],
    });
    if (draft.kind !== "draft") throw new Error(draft.message);
    expect(draft.paused).toEqual(paused);
    expect(checkSpecFiles(draft.files)).toEqual([]);
    expect(draft.files["smithable.yml"]).toContain("Talk");
    expect(draft.dropped?.join("\n")).toMatch(/addPage speakers: /);
    expect(a.prompts).toHaveLength(2);
    expect(b.prompts).toHaveLength(0);
  });

  test("a pause while a valid app's flaws are mended keeps that app (T7319)", async () => {
    // Visitors may pick a talk's stage, which goes back once to be mended.
    const twoLanguages = "Ett bageri, på svenska och engelska";
    const { prompts, provider } = recorded([
      [
        setApp,
        { op: "addModel", args: { model: "Talk", fields: { title: "string!", mail: "email!" } } },
        page,
        { op: "setPublic", args: { page: "talks" } },
      ],
      pause(),
    ]);
    const draft = await draftProjectByOperations({
      description: twoLanguages,
      providers: [provider],
    });
    if (draft.kind !== "draft") throw new Error(draft.message);
    expect(prompts).toHaveLength(2);
    expect(draft.paused).toEqual(paused);
  });

  test("a pause before there is an app to keep is a pause, and the next model is not asked (T7319)", async () => {
    const a = recorded([[setApp, talk, wrong], pause()]);
    const b = recorded([[page]], "b");
    const draft = await draftProjectByOperations({
      description,
      providers: [b.provider, a.provider],
    });
    expect(draft).toMatchObject({ kind: "failed", paused });
    expect(b.prompts).toHaveLength(0);
  });

  test("a first call that fails is not asked again: nothing is lost", async () => {
    const { prompts, provider } = recorded([down(), [setApp, talk, page]]);
    const draft = await draftProjectByOperations({ description, providers: [provider] });
    expect(draft.kind).toBe("failed");
    expect(prompts).toHaveLength(1);
  });
});

test("a stage the app holds on a visitor's record that no action sets gets one that asks for it, for those who may change the record (T4776)", () => {
  const files: ProjectFiles = {
    spec: `smithable: 0.1
app: { name: Florist }
models:
  Message:
    fields: { name: string!, email: email!, message: text!, status: { type: new | answered, default: new, by: app } }
pages:
  home: { landing: { contact: { form: Message } } }
  messages: { crud: Message }
`,
    auth: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [home], create: [Message] }\n",
  };
  const [step, ...more] = stageActions(files);
  expect(more).toEqual([]);
  expect(step).toEqual({
    op: "addAction",
    args: { action: "setMessageStatus", on: "Message", set: { status: "" } },
  });
  const added = applyOperation(files, step?.op ?? "", step?.args ?? {});
  if (!added.ok) throw new Error(added.message);
  // Set once, it is left alone.
  expect(stageActions(added.files)).toEqual([]);
  // The button is on the list's page, so there is a control.
  expect(added.files.spec).toMatch(/messages:[^\n]*setMessageStatus/);
  // A choice the app already held before the change gets none: taking its setter away stays.
  expect(stageActions(files, added.files)).toEqual([]);
  // One that decides what visitors read is not opened to a new action.
  const approval: ProjectFiles = {
    ...files,
    auth: files.auth?.replace(
      "create: [Message] }",
      "create: [Message], read: [{ Message: { where: { status: answered } } }] }",
    ),
  };
  expect(stageActions(approval)).toEqual([]);
  const twoLists = { ...files, spec: `${files.spec}  inbox: { crud: Message }\n` };
  expect(stageActions(twoLists)).toEqual([]);
});

describe("a grant written before what it names (T7180)", () => {
  type Steps = { op: string; args: Record<string, unknown> }[];
  const grant = (role: string, what: string, names?: string[]) => ({
    op: "grant",
    args: { role, what, ...(names ? { names } : {}) },
  });
  const roles = { op: "setRoles", args: { roles: { staff: "", guest: "" }, defaultRole: "guest" } };
  const daycare: Steps = [
    { op: "addModel", args: { model: "Dog", fields: { name: "string!" } } },
    { op: "addModel", args: { model: "Report", fields: { dog: "Dog!" } } },
    { op: "addPage", args: { page: "dogs", model: "Dog" } },
    { op: "addPage", args: { page: "reports", model: "Report" } },
  ];
  const drafted = async (operations: Steps, later: Steps = []) => {
    let calls = 0;
    const draft = await draftProjectByOperations({
      description: "a dog daycare",
      providers: [
        {
          ...answering({}),
          async complete() {
            const text = JSON.stringify({ operations: calls++ ? later : [roles, ...operations] });
            return { text, model: "fake", inputTokens: 1, outputTokens: 1 };
          },
        },
      ],
    });
    if (draft.kind !== "draft") throw new Error(draft.message);
    const ir = validateSpec({ path: "smithable.yml", text: draft.files["smithable.yml"] ?? "" }).ir;
    const text = draft.files["smithable.auth.yml"] ?? "";
    const { auth } = validateAuth({ path: "smithable.auth.yml", text }, ir);
    const of = (role: string) => auth?.roles.find((r) => r.name === role)?.grants;
    return { of, dropped: draft.dropped ?? [], pages: ir?.pages.map((p) => p.id) };
  };

  test("waits until all it names is added, as the dog daycare and the boat hire wrote it", async () => {
    const { of, dropped } = await drafted([
      grant("staff", "all"),
      grant("guest", "pages", ["dogs", "reports"]),
      grant("guest", "write", ["Report"]),
      ...daycare,
    ]);
    expect(of("guest")).toEqual({ pages: ["dogs", "reports"], write: ["Report"] });
    expect(dropped).toEqual([]);
  });

  test("waits for a page added without its name", async () => {
    const { of } = await drafted([
      ...daycare,
      grant("staff", "pages", ["dogs", "privacy"]),
      { op: "addPrivacyPage", args: {} },
    ]);
    expect(of("staff")).toEqual({ pages: ["dogs", "privacy"] });
  });

  test("gives the same access in every order", async () => {
    const [dog, report, dogs, reports] = daycare as [Steps[0], Steps[0], Steps[0], Steps[0]];
    const steps = [
      dogs,
      reports,
      grant("guest", "pages", ["dogs"]),
      grant("guest", "read", ["Dog"]),
    ];
    const orders = (rest: Steps): Steps[] =>
      rest.length < 2
        ? [rest]
        : rest.flatMap((s, i) => orders(rest.filter((_, j) => j !== i)).map((o) => [s, ...o]));
    for (const order of orders(steps)) {
      const { of } = await drafted([
        ...order.filter((s) => s.op === "grant"),
        dog,
        report,
        ...order,
      ]);
      expect(of("guest")).toEqual({ pages: ["dogs"], read: ["Dog"] });
    }
  });

  test("never undoes a later grant that replaces it", async () => {
    const { of, dropped } = await drafted([
      grant("staff", "pages", ["dogs", "reports"]),
      grant("guest", "read", ["Dog"]),
      grant("staff", "pages", []),
      grant("guest", "none"),
      ...daycare,
    ]);
    expect(of("staff")).toEqual({});
    expect(of("guest")).toEqual({});
    expect(dropped).toEqual([]);
  });

  test("is named as left out when what it names never comes", async () => {
    const { of, dropped } = await drafted([...daycare, grant("staff", "pages", ["dogs", "bills"])]);
    expect(of("staff")).toEqual({});
    expect(dropped).toEqual([
      expect.stringMatching(/^grant staff pages: There is no page named "bills"/),
    ]);
  });
});

test("an order's mail to a role says what was ordered, though the draft left it out (T7337)", () => {
  const spec = (show: string, recipient = "admin") => `smithable: 0.1
app: { name: Bakery }
models:
  Product:
    fields: { name: string!, price: money! }
  Order:
    fields:
      number: { type: int!, sequence: true }
      name: string!
      phone: phone!
      email: email
      wanted: datetime!
      lines: OrderLine[]
      total: { type: money, formula: SUM(lines.amount) }
  OrderLine:
    fields:
      order: Order!
      product: Product!
      quantity: int! = 1
      unitPrice: money!
      amount: { type: money, formula: quantity * unitPrice }
pages:
  menu: { route: /, order: { from: Product, into: Order, ask: [name, phone, email, wanted] } }
  orders: { crud: Order }
outgoing:
  placed: { when: Order created, to: mail, recipient: ${recipient}, show: ${show} }
`;
  const shown = (show: string, recipient?: string) => {
    const done: { op: string; args: Record<string, unknown> }[] = [];
    const files = { spec: spec(show, recipient) };
    const next = orderedSaid(files, done);
    return { same: next === files, done };
  };
  expect(shown("[number, name, total]")).toEqual({
    same: false,
    done: [
      {
        op: "setOutgoingBody",
        args: { outgoing: "placed", show: ["number", "name", "lines", "total"] },
      },
    ],
  });
  // What names them, lists nothing or goes to the customer is as the draft has it.
  for (const [show, to] of [["[name, lines]"], ["none"], ["[name]", "email"]] as const)
    expect(shown(show, to)).toEqual({ same: true, done: [] });
});
