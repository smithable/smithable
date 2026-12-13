import { type SpecIR, validateSpec } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { describe, expect, test } from "vitest";
import {
  answerSchema,
  plainSchema,
  promptFor,
  proposeChange,
  relevantOperations,
  withoutOperations,
} from "./propose.js";
import { allowedBy, type Provider, parsePolicy, route } from "./provider.js";

const spec = Object.values(
  import.meta.glob("../../../examples/crm/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const index = buildIndex({ ir, generated: {}, custom: [] });

/** A stand-in model that gives these answers in turn, and records what it was asked. */
function scripted(
  answers: unknown[],
  over: Partial<Provider> = {},
): Provider & { prompts: string[]; systems: string[] } {
  const prompts: string[] = [];
  const systems: string[] = [];
  return {
    name: "scripted",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    prompts,
    systems,
    async complete({ system, user }) {
      prompts.push(user);
      systems.push(system);
      const answer = answers.shift();
      if (answer === undefined) throw new Error("no more answers");
      return {
        text: typeof answer === "string" ? answer : JSON.stringify(answer),
        model: "stand-in",
        inputTokens: 1000,
        outputTokens: 50,
      };
    },
    ...over,
  };
}

const propose = (request: string, providers: Provider[]) =>
  proposeChange({ request, files: { spec }, context: buildContext(index, request), providers });

const addPhone = {
  kind: "operations",
  operations: [{ op: "addField", args: { model: "Customer", field: "mobile", type: "phone" } }],
};

describe("proposeChange", () => {
  test.each([
    "Can you show me how to publish this app?",
    "Can you show examples of publishing?",
    "Kan du visa varför sidan är offentlig?",
    "Voitko näyttää mitä julkaiseminen tarkoittaa?",
  ])("a polite information request keeps the docs: %s", async (request) => {
    const model = scripted([{ kind: "answer", text: "Use Review and publish." }]);
    const result = await proposeChange({
      request,
      files: { spec },
      context: buildContext(index, request),
      providers: [model],
      docs: [
        {
          title: "Publishing",
          url: "https://docs.smithable.ai/publish.html",
          text: "Use Review and publish.",
          score: 10,
        },
      ],
    });
    expect(result.kind).toBe("answer");
    expect(model.prompts).toHaveLength(1);
    expect(model.prompts[0]).toContain("From the docs:");
    expect(model.prompts[0]).toContain("Use Review and publish.");
  });
  test.each([
    "Can you add somewhere to keep a customer's mobile?",
    "Kan du lägga till ett fält för kundens mobil?",
    "Voitko lisätä asiakkaan matkapuhelimen?",
  ])(
    "polite instructions go straight to a proposal and retain its assumption: %s",
    async (request) => {
      const model = scripted([
        { ...addPhone, note: "I used a phone field for the mobile number." },
      ]);
      const result = await proposeChange({
        request,
        files: { spec },
        context: buildContext(index, request),
        providers: [model],
        docs: [],
      });
      expect(result).toMatchObject({
        kind: "change",
        note: "I used a phone field for the mobile number.",
      });
      expect(model.prompts).toHaveLength(1);
      expect(model.systems[0]).toContain("two plausible readings");
    },
  );

  test("a question the spec answers needs no model; one it cannot goes to the model as an answer", async () => {
    const model = scripted([
      { kind: "answer", text: "An order is shipped when its status says so." },
    ]);
    const auth =
      "smithableAuth: 0.1\nsignIn: { providers: [google], allowedDomains: [acme.com] }\ndefaultAccess: shared\nroles: { admin: {}, sales: {} }\ndefaultRole: sales\n";
    const answered = await proposeChange({
      request: "Who can delete customers?",
      files: { spec, auth },
      context: buildContext(index, "Who can delete customers?"),
      providers: [model],
    });
    expect(answered).toMatchObject({ kind: "answer", generator: "who-can", usage: [] });
    expect(answered.kind === "answer" && answered.text).toMatch(/can delete customers\.$/);
    expect(model.prompts).toHaveLength(0);
    const asked = await propose("When does an order count as shipped?", [model]);
    expect(asked).toMatchObject({
      kind: "answer",
      text: "An order is shipped when its status says so.",
    });
    expect(model.systems[0]).toContain('{"kind":"answer","text":"…"}');
  });

  test("a request the rules read and cannot make is answered with the reason, and no model is asked", async () => {
    const model = scripted([addPhone]);
    const proposal = await propose("Add a notes field to customers", [model]);
    expect(proposal).toMatchObject({
      kind: "none",
      reason: 'Customers already have a field called "notes".',
    });
    expect(model.prompts).toEqual([]);
  });

  test("a clear request becomes operations, described and dry-run, with what the model used", async () => {
    const model = scripted([addPhone]);
    const proposal = await propose("Sales people keep asking where to put a customer's mobile", [
      model,
    ]);
    expect(proposal).toMatchObject({
      kind: "change",
      operations: [
        { op: "addField", description: "Add field mobile (phone) to Customer", destructive: false },
      ],
      usage: [
        { provider: "scripted", model: "stand-in", tier: "local", inputTokens: 1000, cost: 0 },
      ],
    });
    expect(proposal.kind === "change" && proposal.files.spec).toContain("mobile: phone");
    // The model got the relevant part of the app; a local model has every operation's arguments
    // in its stable system prefix, and the ones that fit named after the context.
    expect(model.prompts[0]).toContain("model:Customer");
    expect(model.systems[0]).toContain("- addField { model: string, field: string (camelCase name");
    expect(model.prompts[0]).toMatch(/Operations that fit this request: .*addField/);
  });

  test("an answer that does not apply gets one repair, with the reason", async () => {
    const wrong = {
      kind: "operations",
      operations: [{ op: "addField", args: { model: "Client", field: "mobile", type: "phone" } }],
    };
    const model = scripted([wrong, addPhone]);
    const proposal = await propose("Sales people keep asking where to put a customer's mobile", [
      model,
    ]);
    expect(proposal.kind).toBe("change");
    expect(model.prompts[1]).toContain("It cannot be applied: addField:");
    expect(proposal.usage).toHaveLength(2);
  });

  test("when a tier cannot do it, the next tier gets the same request; costs add up", async () => {
    const local = scripted(["not json"]);
    const hosted = scripted([addPhone], {
      name: "smithable",
      tier: "smithable",
      location: "eu",
      price: { input: 0.2, output: 0.6 },
    });
    const proposal = await propose("Sales people keep asking where to put a customer's mobile", [
      local,
      hosted,
    ]);
    expect(proposal.kind).toBe("change");
    expect(proposal.usage.map((u) => u.provider)).toEqual(["scripted", "smithable"]);
    expect(proposal.usage[1]?.cost).toBeCloseTo((1000 * 0.2 + 50 * 0.6) / 1e6);
    // The same context for both; the hosted model gets only the operations that fit, after it.
    const context = (p: string) => p.slice(0, p.indexOf("\n\nOperation"));
    expect(context(hosted.prompts[0] ?? "")).toBe(context(local.prompts[0] ?? ""));
    expect(hosted.prompts[0]).toContain("- addField {");
  });

  test("a cheaper tier's \"none\" goes to the next tier; the last tier's stands", async () => {
    const local = scripted([{ kind: "none", reason: "Cannot." }]);
    const hosted = scripted([addPhone], { name: "smithable", tier: "smithable", location: "eu" });
    expect(
      (await propose("Sales people keep asking where to put a customer's mobile", [local, hosted]))
        .kind,
    ).toBe("change");
    const alone = scripted([{ kind: "none", reason: "Cannot." }]);
    expect(
      await propose("Sales people keep asking where to put a customer's mobile", [alone]),
    ).toMatchObject({
      kind: "none",
      reason: "Cannot.",
    });
    const both = [
      scripted([{ kind: "none", reason: "A" }]),
      scripted([{ kind: "none", reason: "B" }], { name: "b", tier: "smithable", location: "eu" }),
    ];
    expect(
      await propose("Sales people keep asking where to put a customer's mobile", both),
    ).toMatchObject({
      kind: "none",
      reason: "B",
    });
  });

  test("operations that change no file are no change: refused, so nothing is applied or traced", async () => {
    // A setting put back to what it already is (Johan's rewritten "Your app" sentence).
    const same = { kind: "operations", operations: [{ op: "setApp", args: { name: "Acme CRM" } }] };
    const model = scripted([same]);
    const proposal = await propose("The app is called Acme CRM", [model]);
    expect(proposal).toMatchObject({ kind: "none", reason: "This changes nothing." });
  });

  test("a list sent as a JSON string is read; one under another key is asked for again, by its shape (T1718)", async () => {
    const asString = scripted([{ ...addPhone, operations: JSON.stringify(addPhone.operations) }]);
    expect(
      await propose("Can you add somewhere to keep a customer's mobile?", [asString]),
    ).toMatchObject({
      kind: "change",
    });
    expect(asString.prompts).toHaveLength(1);
    const wrapped = scripted([{ kind: "operations", result: addPhone.operations }, addPhone]);
    expect(
      await propose("Could you add a place for a customer's mobile?", [wrapped]),
    ).toMatchObject({
      kind: "change",
    });
    expect(wrapped.prompts[1]).toContain(
      "It cannot be applied: The answer has no operations: no operations key; keys: kind, result.",
    );
  });

  test("a request nothing of the app or the docs matches gets the short prompt (T844 A)", async () => {
    const request = "write me a poem about the sea";
    const model = scripted([{ kind: "answer", text: "I make apps, not poems." }]);
    const proposal = await proposeChange({
      request,
      files: { spec },
      context: buildContext(index, request),
      providers: [model],
      // Searched, and only a weak part found: under the floor.
      docs: [{ title: "Help", url: "https://docs.smithable.ai/help.html", text: "…", score: 2 }],
    });
    expect(proposal).toMatchObject({ kind: "answer", text: "I make apps, not poems." });
    // No operations and no docs part in what was sent.
    expect(model.prompts[0]).not.toContain("Operations (change the app only through these):");
  });

  test("an ambiguous request becomes a question, not a guess", async () => {
    const proposal = await propose("Add a date", [
      scripted([
        { kind: "question", question: "A date on what?", options: ["Orders", "Customers"] },
      ]),
    ]);
    expect(proposal).toMatchObject({
      kind: "question",
      question: "A date on what?",
      options: ["Orders", "Customers"],
    });
  });

  test("what only the host knows (existing rows) sends a proposal back for repair", async () => {
    const required = {
      kind: "operations",
      operations: [
        { op: "addField", args: { model: "Customer", field: "mobile", type: "phone!" } },
      ],
    };
    const model = scripted([required, addPhone]);
    const proposal = await proposeChange({
      request: "Sales people keep asking where to put a customer's mobile",
      files: { spec },
      context: buildContext(index, "Sales people keep asking where to put a customer's mobile"),
      providers: [model],
      check: (_before, after) =>
        after.spec.includes("mobile: phone!") ? "There are already 8 customers." : undefined,
    });
    expect(proposal.kind).toBe("change");
    expect(model.prompts[1]).toContain("It cannot be applied: There are already 8 customers.");
  });

  test("custom code is not an operation: the model says so", async () => {
    const proposal = await propose("Email a customer when an order ships", [
      scripted([{ kind: "none", reason: "Sending email needs custom code." }]),
    ]);
    expect(proposal).toMatchObject({ kind: "none", reason: "Sending email needs custom code." });
  });

  test("with no model allowed, nothing is sent anywhere", async () => {
    expect(
      await propose("Sales people keep asking where to put a customer's mobile", []),
    ).toMatchObject({
      kind: "failed",
    });
  });
});

describe("what a model is offered", () => {
  test("operations narrow to the request's concepts; creating ones and app-wide ones stay", () => {
    const names = (concepts: string[]) => relevantOperations(concepts).map((o) => o.name);
    expect(names(["page:orders"])).not.toContain("addField");
    expect(names(["page:orders"])).toEqual(
      expect.arrayContaining(["setNavigation", "setSearch", "addPage", "addModel", "setTheme"]),
    );
    expect(names(["model:Customer", "field:Customer.email"])).toEqual(
      expect.arrayContaining(["addField", "changeField", "grant"]),
    );
    expect(names(["model:Customer"])).not.toContain("setNavigation");
    expect(names([])).not.toContain("removeField");
    expect(names([])).toContain("addModel");
  });

  test("the schemas sent to a model carry none of Smithable's own annotations", () => {
    expect(JSON.stringify(answerSchema(relevantOperations(["model:Customer"])))).not.toContain(
      "x-smithable",
    );
    expect(
      plainSchema({
        type: "object",
        "x-smithable": { ref: "model" },
        properties: { a: { "x-y": 1, type: "string" } },
      }),
    ).toEqual({ type: "object", properties: { a: { type: "string" } } });
    // A stored file is a person's choice and its sizes the host's: a model is offered neither.
    const picture = JSON.stringify(answerSchema(relevantOperations(["page:home"])));
    expect(picture).toContain("setSectionPicture");
    expect(picture).not.toContain('"asset"');
    expect(picture).not.toContain('"rendition"');
    // An argument left out is not required of the model either.
    expect(
      plainSchema({
        type: "object",
        required: ["a", "b"],
        properties: { a: { type: "string" }, b: { type: "string", "x-host": true } },
      }),
    ).toEqual({ type: "object", required: ["a"], properties: { a: { type: "string" } } });
  });

  test("the strict schema holds each operation's own arguments; the loose one only the names", () => {
    const ops = relevantOperations(["model:Customer"]);
    const strict = answerSchema(ops) as {
      properties: {
        operations: {
          items: {
            anyOf: { properties: { op: { const: string }; args: { required?: string[] } } }[];
          };
        };
      };
    };
    const addField = strict.properties.operations.items.anyOf.find(
      (a) => a.properties.op.const === "addField",
    );
    expect(addField?.properties.args.required).toEqual(["model", "field", "type"]);
    const loose = answerSchema(ops, false) as {
      properties: { operations: { items: { properties: { op: { enum: string[] } } } } };
    };
    expect(loose.properties.operations.items.properties.op.enum).toContain("addField");
  });

  test("a hosted model's prompt is the shortest; a local model's has a stable prefix", () => {
    const slice = (concepts: string[], request: string) => ({
      request,
      concepts,
      text: `Request: ${request}`,
      tokens: { semantic: 5, implementation: 0, total: 5 },
    });
    const hosted = promptFor({ location: "eu" }, slice(["page:orders"], "Show orders first"));
    const local = promptFor({ location: "local" }, slice(["page:orders"], "Show orders first"));
    expect(hosted.user).toContain("- setNavigation {");
    expect(hosted.user).not.toContain("- addField {");
    expect(local.system).toContain("- addField {");
    expect(local.user).not.toContain("- addField {");
    expect(local.system).toBe(
      promptFor({ location: "local" }, slice(["model:Customer"], "Customers need a fax")).system,
    );
    // The kit's own words go in the stable prefix, for every provider (A 163).
    const kit = ["AppShell: the menu stays in view while the page scrolls."];
    for (const location of ["eu", "local"] as const)
      expect(
        promptFor({ location }, slice(["page:orders"], "Sticky menu"), undefined, kit).system,
      ).toContain("- AppShell: the menu stays in view");
  });
});

describe("the AI policy", () => {
  const local = scripted([], { name: "ollama", tier: "local", location: "local" });
  const eu = scripted([], { name: "mistral", tier: "smithable", location: "eu" });
  const us = scripted([], { name: "claude", tier: "frontier", location: "elsewhere" });

  test("nothing said uses what is configured; eu-only keeps projects in the EU or on the machine", () => {
    expect(parsePolicy(undefined)).toBe("best-available");
    expect(parsePolicy("eu-only")).toBe("eu-only");
    expect(route([us, eu, local], "eu-only").map((p) => p.name)).toEqual(["ollama", "mistral"]);
  });

  test("local-only, best-available and an allowlist", () => {
    expect(route([us, eu, local], "local-only").map((p) => p.name)).toEqual(["ollama"]);
    expect(route([us, eu, local], "best-available").map((p) => p.name)).toEqual([
      "ollama",
      "mistral",
      "claude",
    ]);
    const allow = parsePolicy("allow:claude");
    expect(allowedBy(allow, us)).toBe(true);
    expect(allowedBy(allow, local)).toBe(false);
    expect(() => parsePolicy("anything")).toThrow("Unknown AI policy");
  });
});

describe("small talk (A 151)", () => {
  test("a greeting or thanks is answered like a chat, by rule, with no model and never a refusal", async () => {
    for (const hello of ["Hi", "hello smith!", "Good morning", "hey there"]) {
      const answer = await propose(hello, []);
      expect(answer.kind).toBe("answer");
      if (answer.kind !== "answer") continue;
      expect(answer.generator).toBe("small talk");
      // It leads back to the app, with something to try from its own names.
      expect(answer.text).toMatch(/^Hello! I'm Smith\. Tell me what to change in /);
      // A field the first kind of record does not have yet, so the try is a real change.
      expect(answer.text).toMatch(/For example “Add a (notes|comments|website) field to /);
      expect(answer.usage).toEqual([]);
    }
    const thanks = await propose("Thanks a lot", []);
    expect(thanks.kind === "answer" && thanks.text).toMatch(
      /^You're welcome! Anything else to change in /,
    );
  });

  test("a change is not small talk: it goes on to the change tiers as before", async () => {
    const asked = await propose("hello, add a phone number to customers", [scripted([addPhone])]);
    expect(asked.kind).toBe("change");
  });

  test("the models are told to answer small talk, never to refuse it", () => {
    const { system } = promptFor({ location: "local" }, buildContext(index, "hi"));
    expect(system).toContain("also for a greeting, thanks or other small talk");
    expect(system).toContain('Never answer "none" to small talk.');
  });
});

test("a question's context leaves out the operations, and keeps the custom code after them", () => {
  const text =
    "Request: who can?\n\nRelevant parts\n\nOperations (change the app only through these):\n- addField x\n- grant y\n\nCustom code:\n--- a.ts\ncode";
  expect(withoutOperations(text)).toBe(
    "Request: who can?\n\nRelevant parts\n\nCustom code:\n--- a.ts\ncode",
  );
  expect(withoutOperations("no list")).toBe("no list");
});

test("a look no setting gives comes back as a checked style rule; one naming a page goes back for repair (T3060)", async () => {
  const model = scripted([
    { kind: "style", rule: '[data-page="home"] [data-kit="card"] { color: #555555 }' },
    { kind: "style", rule: '[data-kit="card"] { color: red }' },
    { kind: "style", rule: '[data-kit="card"] { color: #555555 }', note: "Darker card text." },
  ]);
  const proposal = await propose("Make the text on the cards darker", [model]);
  expect(proposal).toMatchObject({
    kind: "style",
    rule: '[data-kit="card"] { color: #555555 }',
    note: "Darker card text.",
  });
  expect(model.prompts).toHaveLength(3);
  expect(model.prompts[1]).toContain("write it for any page");
  expect(model.prompts[2]).toContain("color: red");
  expect(model.systems[0]).toContain('"kind":"style"');
});

// T3269 (T2085 finding 2): a proposal that takes away what a role could do is never a side line.
describe("a create, read or write a role loses", () => {
  const auth = Object.values(
    import.meta.glob("../../../examples/crm/smithable.auth.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  )[0] as string;
  // sales may create every model; this takes it down to orders, so sales loses Customer and more.
  const narrowed = {
    kind: "operations",
    operations: [{ op: "grant", args: { role: "sales", what: "create", names: ["Order"] } }],
  };
  const ask = (
    request: string,
    model: Provider,
    conversation?: { request: string; reply: string }[],
  ) =>
    proposeChange({
      request,
      files: { spec, auth },
      context: buildContext(index, request),
      providers: [model],
      ...(conversation ? { conversation } : {}),
    });

  test("goes back to the model, which keeps the access on the next round", async () => {
    const model = scripted([narrowed, addPhone]);
    const result = await ask("hello, add a phone number to customers", model);
    expect(result.kind).toBe("change");
    expect(model.prompts[1]).toContain(
      "It takes away what the request did not ask to take away: sales can no longer create Customer records",
    );
  });

  test("still taken away after the repairs, it is put to the person as its own question", async () => {
    const model = scripted(Array(5).fill(narrowed));
    const result = await ask("hello, add a phone number to customers", model);
    expect(result).toMatchObject({
      kind: "question",
      question: expect.stringMatching(
        /^To do this as planned, sales can no longer create Customer records.*\. Is that what you want\?$/,
      ),
      options: ["Yes, take it away", "No, keep it"],
    });
    // The question's yes lets that very change through.
    const question = (result as { question: string }).question;
    const yes = await ask("Yes, take it away", scripted([narrowed]), [
      { request: "hello, add a phone number to customers", reply: question },
    ]);
    expect(yes.kind).toBe("change");
  });

  test("a request that names other roles, but not the model, asks for nothing it loses", async () => {
    // "Only admins" names a role, not Customer's create: the loss goes back to the model.
    const model = scripted([narrowed, addPhone]);
    const result = await ask("hello, only admins may change the order totals", model);
    expect(model.prompts).toHaveLength(2);
    expect(result.kind).toBe("change");
  });

  test("one clause names the role, the model and the access; another clause excuses nothing", async () => {
    const customersOnly = {
      kind: "operations",
      operations: [
        { op: "grant", args: { role: "sales", what: "create", names: ["Order", "FollowUp"] } },
      ],
    };
    const model = scripted([customersOnly, addPhone]);
    await ask("hello, only admins may add orders, and sales may add customers", model);
    expect(model.prompts).toHaveLength(2);
  });

  test("the access must be on the records: adding a field to customers excuses no create", async () => {
    const customersOnly = {
      kind: "operations",
      operations: [
        { op: "grant", args: { role: "sales", what: "create", names: ["Order", "FollowUp"] } },
      ],
    };
    const model = scripted([customersOnly, addPhone]);
    await ask("hello, only admins may add a phone number to existing customers", model);
    expect(model.prompts).toHaveLength(2);
    // The name is the first word of another: customer notes are added, not customers.
    const compound = scripted([customersOnly, addPhone]);
    await ask("hello, only admins may add customer notes", compound);
    expect(compound.prompts).toHaveLength(2);
    // Two words between, one a preposition: notes are added, not customers.
    const notes = scripted([customersOnly, addPhone]);
    await ask("hello, only admins may add notes to customers", notes);
    expect(notes.prompts).toHaveLength(2);
    // One instruction with two models: both asked for, no repair.
    const both = scripted([narrowed]);
    const result = await ask("hello, only admins may add customers and follow ups", both);
    expect(both.prompts).toHaveLength(1);
    expect(result.kind).toBe("change");
  });

  test("a yes to a question about part of the losses lets that change through", async () => {
    // Customer's create is asked for; FollowUp's is the question.
    const request = "hello, only admins may add customers";
    const first = await ask(request, scripted(Array(5).fill(narrowed)));
    expect(first).toMatchObject({
      kind: "question",
      question:
        "To do this as planned, sales can no longer create FollowUp records. Is that what you want?",
    });
    const reply = (first as { question: string }).question;
    const yes = await ask("Yes, take it away", scripted([narrowed]), [{ request, reply }]);
    expect(yes.kind).toBe("change");
  });

  test("a yes after a reply that only listed the losses lets nothing through", async () => {
    const model = scripted(Array(5).fill(narrowed));
    const result = await ask("Yes, take it away", model, [
      {
        request: "hello, add a phone number to customers",
        reply:
          "Done. sales can no longer create Customer records, and sales can no longer create FollowUp records.",
      },
    ]);
    expect(result.kind).toBe("question");
  });

  test("opening every record to everyone loses nobody their own", async () => {
    const opened = {
      kind: "operations",
      operations: [{ op: "setDefaultAccess", args: { access: "shared" } }],
    };
    const privateAuth = auth.replace(/^defaultAccess: shared/m, "defaultAccess: private");
    const model = scripted([opened]);
    const result = await proposeChange({
      request: "hello, let everyone see all records",
      files: { spec, auth: privateAuth },
      context: buildContext(index, "hello, let everyone see all records"),
      providers: [model],
    });
    expect(model.prompts).toHaveLength(1);
    expect(result.kind).toBe("change");
  });

  test("a request that names only other roles asks for it: no question", async () => {
    // Only Customer's create goes, which the request names; FollowUp's stays.
    const customersOnly = {
      kind: "operations",
      operations: [
        { op: "grant", args: { role: "sales", what: "create", names: ["Order", "FollowUp"] } },
      ],
    };
    const model = scripted([customersOnly]);
    const result = await ask("hello, only admins may add customers", model);
    expect(model.prompts).toHaveLength(1);
    expect(result).toMatchObject({ kind: "change", operations: customersOnly.operations });
  });
});
