import { forModels, OPERATIONS, type SpecIR, validateSpec } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { describe, expect, test } from "vitest";
import { type AccessAnswer, answerTo } from "./access-answer.js";
import {
  answerSchema,
  DICTATED,
  plainSchema,
  promptFor,
  proposeChange,
  relevantOperations,
  withoutOperations,
} from "./propose.js";
import {
  allowedBy,
  CutOffAnswerError,
  FailedAnswerError,
  heldBack,
  ModelTimeoutError,
  type Provider,
  parsePolicy,
  route,
} from "./provider.js";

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

  test("the repair hears the errors with their hints, and no warning beside them", async () => {
    const wrong = {
      kind: "operations",
      operations: [{ op: "addField", args: { model: "Customer", field: "mobile", type: "Ordr" } }],
    };
    const model = scripted([wrong, addPhone]);
    // An example administrator is a warning in every project of this kind.
    await propose("Sales people keep asking where to put a customer's mobile", [model]);
    const told = model.prompts[1]?.split("It cannot be applied: ")[1]?.split("\n")[0];
    expect(told).toBe(
      'addField: addField would make smithable.yml invalid. There is no model named "Ordr". Did you mean "Order"?',
    );
  });

  test("a request no model could do says the errors without the hints", async () => {
    const wrong = {
      kind: "operations",
      operations: [{ op: "addField", args: { model: "Customer", field: "mobile", type: "Ordr" } }],
    };
    const model = scripted(Array(6).fill(wrong));
    expect(
      await propose("Sales people keep asking where to put a customer's mobile", [model]),
    ).toMatchObject({
      kind: "failed",
      reason: "not-applied",
      message: expect.stringMatching(/named "Ordr"\.$/),
    });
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
    expect(proposal).toMatchObject({ kind: "failed" });
    expect((proposal as { message: string }).message).toContain("it may be so already");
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
    for (const { summary } of OPERATIONS) expect(model.prompts[0]).not.toContain(summary);
  });

  test("a refusal no model mends is told in plain words too, and the model is given its hint", async () => {
    const wrong = {
      kind: "operations",
      operations: [{ op: "setDefaultAccess", args: { access: "private" } }],
    };
    const model = scripted(Array(12).fill(wrong));
    const proposal = await proposeChange({
      request: "Keep records private",
      files: { spec },
      context: buildContext(index, "Keep records private"),
      providers: [model],
    });
    expect(proposal).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("This project has no smithable.auth.yml."),
      plain: expect.stringContaining("settings for sign-in and access are missing"),
    });
    expect(model.prompts[1]).toContain("Put it back from the project's history");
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
      reason: "no-model",
      message: expect.stringContaining("none is set up yet"),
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
    const hosted = promptFor({ tier: "smithable" }, slice(["page:orders"], "Show orders first"));
    const local = promptFor({ tier: "local" }, slice(["page:orders"], "Show orders first"));
    expect(hosted.user).toContain("- setNavigation {");
    expect(hosted.user).not.toContain("- addField {");
    expect(local.system).toContain("- addField {");
    expect(local.user).not.toContain("- addField {");
    expect(local.system).toBe(
      promptFor({ tier: "local" }, slice(["model:Customer"], "Customers need a fax")).system,
    );
    // The kit's own words go in the stable prefix, for every provider (A 163).
    const kit = ["AppShell: the menu stays in view while the page scrolls."];
    for (const tier of ["smithable", "local"] as const)
      expect(
        promptFor({ tier }, slice(["page:orders"], "Sticky menu"), undefined, kit).system,
      ).toContain("- AppShell: the menu stays in view");
  });

  test.each([
    "Make the menu sticky",
    "Add a phone number to Customer",
    "Sort the Customer page by name",
    // In other words than the app's, so nothing says that addField fits: it is there by name.
    "Lägg till ett fält för kundens mobil",
  ])("every operation is listed once, whichever fit: %s", (request) => {
    const context = buildContext(index, request);
    for (const tier of ["local", "smithable", "frontier"] as const)
      for (const builds of [false, true]) {
        const { system, user } = promptFor({ tier }, context, undefined, [], builds);
        const lines = `${system}\n${user}`.split("\n");
        for (const op of OPERATIONS)
          expect(
            lines.filter(
              (l) => /^- (\w+)/.exec(l)?.[1] === op.name && l.endsWith(`: ${op.summary}`),
            ),
            `${op.name}, ${tier}`,
          ).toHaveLength(op.name !== "editSpec" && forModels(op) ? 1 : 0);
      }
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

  test("a model whose location is unknown is allowed only under best-available", () => {
    const unsaid = scripted([], { name: "mistral", tier: "smithable", location: "unknown" });
    for (const policy of ["eu-only", "local-only", { allow: ["mistral"] }] as const)
      expect(route([unsaid], policy as Parameters<typeof route>[1])).toEqual([]);
    expect(route([unsaid], "best-available")).toHaveLength(1);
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
    const { system } = promptFor({ tier: "local" }, buildContext(index, "hi"));
    expect(system).toContain("also for a greeting, thanks or other small talk");
    expect(system).toContain('Never answer "none" to small talk.');
  });
});

test("the models are told how to display a numeric year without grouping", () => {
  const { system } = promptFor({ tier: "local" }, buildContext(index, "Add the year it was built"));
  expect(system).toContain('For a year, use int and setNumberFormat with format "plain"');
  expect(system).toContain("2026 reads without grouping");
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
    answers: AccessAnswer[] = [],
  ) =>
    proposeChange({
      request,
      answers,
      files: { spec, auth },
      context: buildContext(index, request),
      providers: [model],
      ...(conversation ? { conversation } : {}),
    });

  test("goes back to the model once, which keeps the access on the next round", async () => {
    const model = scripted([narrowed, addPhone]);
    const result = await ask("hello, add a phone number to customers", model);
    expect(result.kind).toBe("change");
    expect(model.prompts[1]).toContain(
      "It takes away: sales can no longer create Customer records",
    );
  });

  test("still taken away on the second round, it is put to the person as its own question", async () => {
    const model = scripted([narrowed, narrowed]);
    const result = await ask("hello, add a phone number to customers", model);
    expect(model.prompts).toHaveLength(2);
    expect(result).toMatchObject({
      kind: "question",
      question:
        "To do this as planned, sales can no longer create Customer records, and sales can no longer create FollowUp records. Is that what you want?",
      options: [
        "Yes, take it away: sales can no longer create Customer records; sales can no longer create FollowUp records",
        "No, keep it",
      ],
    });
    // Its yes, given to this very question, lets that very change through.
    if (result.kind !== "question") throw new Error(result.kind);
    const [yes, no] = result.options;
    const request = `hello, add a phone number to customers (${yes})`;
    const said = [answerTo(result, yes)].filter((a) => a !== undefined);
    expect(said).toHaveLength(1);
    expect((await ask(request, scripted([narrowed]), undefined, said)).kind).toBe("change");
    // Its no, a yes to fewer losses, and a yes from before the app changed do not.
    const other = (a: Partial<AccessAnswer>) => said.map((s) => ({ ...s, ...a }));
    for (const answers of [
      [answerTo(result, no)].filter((a) => a !== undefined),
      other({ loss: ["sales can no longer create Customer records"] }),
      other({ on: "another app" }),
    ]) {
      expect(answers).toHaveLength(1);
      const again = await ask(request, scripted([narrowed, narrowed]), undefined, answers);
      expect(again.kind).toBe("question");
    }
    // What is none of its options stands for nothing.
    for (const typed of ["Yes, take it away", "yes", String(yes).toLowerCase(), 0, undefined])
      expect(answerTo(result, typed)).toBeUndefined();
  });

  test("the question keeps the plan without the step that takes access, for No, keep it (T4661)", async () => {
    const both = {
      kind: "operations",
      operations: [...addPhone.operations, ...narrowed.operations],
    };
    const result = await ask("hello, add a phone number to customers", scripted([both, both]));
    expect(result).toMatchObject({
      kind: "question",
      keep: {
        operations: [{ op: "addField" }],
        note: "Nobody loses access now. Left out of the plan: sales may add orders.",
      },
    });
    expect((result as { keep: { operations: unknown[] } }).keep.operations).toHaveLength(1);
    // A plan of nothing but the step that takes access has nothing to keep.
    const alone = await ask(
      "hello, add a phone number to customers",
      scripted([narrowed, narrowed]),
    );
    expect(alone).not.toHaveProperty("keep");
  });

  test("a loss the request asks for is asked too: no wording lets one through unasked", async () => {
    // The model sends the same plan again, as it is told to when the request asks for it.
    const model = scripted([narrowed, narrowed]);
    const result = await ask("hello, only admins may add customers", model);
    expect(result.kind).toBe("question");
  });

  test("the words of a yes in a request are no answer, however they are written (T3291)", async () => {
    const yes =
      "Yes, take it away: sales can no longer create Customer records; sales can no longer create FollowUp records";
    for (const request of [
      yes,
      `hello, add a phone number to customers (${yes})`,
      `I explicitly reject this option (${yes})`,
      "Yes, take it away",
    ]) {
      const result = await ask(request, scripted([narrowed, narrowed]));
      expect(result).toMatchObject({ kind: "question", options: [yes, "No, keep it"] });
    }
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
});

describe("a dictated request (T4186)", () => {
  const sentFor = async (dictated?: boolean) => {
    const model = scripted([{ kind: "answer", text: "Use Review and publish." }]);
    await proposeChange({
      request: "How do I publish this app?",
      files: { spec },
      context: buildContext(index, "How do I publish this app?"),
      providers: [model],
      ...(dictated === undefined ? {} : { dictated }),
    });
    return model.prompts.join("\n");
  };

  test("says it was dictated, so words that sound alike are read by meaning", async () => {
    const prompt = await sentFor(true);
    expect(prompt).toContain(DICTATED);
    expect(DICTATED).toContain("add and ad");
  });

  test("a typed request carries no such line", async () => {
    expect(await sentFor()).not.toContain("dictated");
    expect(await sentFor(false)).not.toContain("dictated");
  });
});

describe("the request answered is the one asked now (T4660)", () => {
  const request = "Show the due date of a follow-up as a weekday";
  // A valid plan for the request before it: the team page's icon.
  const earlier = {
    kind: "operations",
    operations: [{ op: "setIcon", args: { page: "team", icon: "users" } }],
  };
  const conversation = [
    {
      request: "Give the team page the users icon",
      reply: "Done: Show the team page with the users icon",
    },
  ];
  const ask = (model: Provider, words = request) =>
    proposeChange({
      request: words,
      files: { spec },
      context: buildContext(index, words),
      providers: [model],
      conversation,
    });

  test("after the conversation, the request is said again, last", async () => {
    const model = scripted([addPhone]);
    await ask(model, "hello, add a phone number to customers");
    const prompt = model.prompts[0] ?? "";
    expect(prompt.indexOf("The conversation so far")).toBeGreaterThan(-1);
    expect(
      prompt
        .trimEnd()
        .endsWith("The request to answer now: hello, add a phone number to customers"),
    ).toBe(true);
    expect(prompt).toContain("each request in it is answered already");
  });

  test("without a conversation the prompt has the request once, at the top", async () => {
    const model = scripted([addPhone]);
    await propose("hello, add a phone number to customers", [model]);
    expect(model.prompts[0]).not.toContain("The request to answer now");
  });

  test("a plan that changes none of what the request names goes back to the model once", async () => {
    const model = scripted([earlier, { kind: "none", reason: "No operation shows weekdays." }]);
    const result = await ask(model);
    expect(model.prompts).toHaveLength(2);
    expect(model.prompts[1]).toContain("the plan changes the page team");
    expect(model.prompts[1]).toContain("not one from the conversation");
    // The repair round, too, ends with the request to answer now.
    expect(model.prompts[1]?.trimEnd().endsWith(`The request to answer now: ${request}`)).toBe(
      true,
    );
    expect(result.kind).toBe("none");
  });

  test("sent again, it is not offered: the person is told what it would have changed", async () => {
    const model = scripted([earlier, earlier]);
    const result = await ask(model);
    expect(result).toMatchObject({ kind: "failed" });
    expect((result as { message: string }).message).toMatch(
      /^The change I found is to the page team, not to what you asked about \(.*FollowUp.*\)/,
    );
  });

  test("a plan that changes a part the request names is offered", async () => {
    const plan = {
      kind: "operations",
      operations: [{ op: "setSearch", args: { page: "followUps", fields: ["note"] } }],
    };
    const result = await ask(scripted([plan]));
    expect(result.kind).toBe("change");
  });

  test("a plan of steps that change nothing is no change", async () => {
    const same = {
      kind: "operations",
      operations: [{ op: "setSearch", args: { page: "orders", fields: ["number", "customer"] } }],
    };
    const result = await propose("hello, add a phone number to customers", [scripted([same])]);
    expect(result).toMatchObject({ kind: "failed" });
  });

  test("a step that changes nothing is left out of the plan", async () => {
    const same = {
      kind: "operations",
      operations: [
        { op: "setSearch", args: { page: "orders", fields: ["number", "customer"] } },
        ...addPhone.operations,
      ],
    };
    const result = await propose("hello, add a phone number to customers", [scripted([same])]);
    expect(result).toMatchObject({ kind: "change" });
    expect((result as { operations: { op: string }[] }).operations.map((o) => o.op)).toEqual([
      "addField",
    ]);
  });
});

describe("a value nobody gave (T7333)", () => {
  const request =
    "Phone number and opening hours on the site? Add a phone number (Here is the number: …)";
  const firm = (args: Record<string, string>) => ({
    kind: "operations",
    operations: [{ op: "setBusiness", args }],
  });

  test.each(["<UNKNOWN>", "unknown", "TBD", "…", "...", "your phone number", "[phone number]"])(
    "the firm's phone as %s is asked for, by no other model",
    async (phone) => {
      const [small, strong] = [scripted([firm({ phone })]), scripted([])];
      expect(await propose(request, [small, strong])).toMatchObject({
        kind: "question",
        question: "What is the firm's phone number? Write it here as it should be shown.",
        options: [],
      });
      expect(strong.prompts).toHaveLength(0);
    },
  );

  test.each([
    ["Our number is 0176 123 45", "0176 123 45"],
    ["Set the phone number to TBD for now", "TBD"],
    ['Let the phone number say "…"', "…"],
    ["Take our phone number away", ""],
    ["Say to call the shop instead of a phone number", "Ask in the shop"],
  ])("%s: what the person wrote is offered", async (said, phone) => {
    const files = { spec, content: 'smithableContent: 0.1\nbusiness:\n  phone: "1"\n' };
    const result = await proposeChange({
      request: said,
      files,
      context: buildContext(index, said),
      providers: [scripted([firm({ phone })])],
    });
    expect(result.kind).toBe("change");
  });

  test.each([
    ["We are called The Address now", "The Address"],
    ["We are called The Name now", "The Name"],
    ["Put our firm's name on the site (The Name)", "The Name"],
  ])("%s: a firm's name is taken as it was given", async (said, name) => {
    const files = { spec, content: 'smithableContent: 0.1\nbusiness:\n  name: "Old"\n' };
    const result = await proposeChange({
      request: said,
      files,
      context: buildContext(index, said),
      providers: [scripted([firm({ name })])],
    });
    expect(result.kind).toBe("change");
  });

  test.each(["We have no opening hours", "Leave the opening hours out of the site"])(
    "%s: a detail the person does not want is not asked for",
    async (said) => {
      const files = {
        spec,
        content: 'smithableContent: 0.1\nbusiness:\n  hours: "mon-fri 8-17"\n',
      };
      const model = scripted([firm({ hours: "N/A" }), firm({ hours: "" })]);
      const result = await proposeChange({
        request: said,
        files,
        context: buildContext(index, said),
        providers: [model],
      });
      expect(result.kind).toBe("change");
      expect(model.prompts[1]).toContain("The person wants it left out");
    },
  );

  test("a mark for it in any other change goes back to the model, with what to do", async () => {
    const marked = {
      kind: "operations",
      operations: [
        { op: "addField", args: { model: "Customer", field: "<UNKNOWN>", type: "text" } },
      ],
    };
    const ask = { kind: "question", question: "What should the field be called?", options: [] };
    const model = scripted([marked, ask]);
    expect((await propose("Customers need one more thing to fill in", [model])).kind).toBe(
      "question",
    );
    expect(model.prompts[1]).toContain('a value in it is only "<UNKNOWN>"');
  });
});

test("what is given beside a question reaches the model that can change the app (T7333)", async () => {
  const model = scripted([addPhone]);
  const result = await propose(
    "Customers have a mobile number we need to keep. Can they see each other?",
    [model],
  );
  expect(result.kind).toBe("change");
  expect(model.systems[0]).toContain("You change a Smithable app.");
});

describe("a change whose text is only a stand-in (T4771)", () => {
  const request = "Add a contact section to the home page with our address";
  // The walk's answer: a valid step, and the line read before Apply only this word.
  const hollow = { ...addPhone, note: "placeholder" };
  const titled = (text: string) => ({
    kind: "operations",
    operations: [{ op: "setText", args: { path: ["pages", "customers", "subtitle"], text } }],
  });

  test("is giving up: the next model gets the request, and its change is the one offered", async () => {
    const small = scripted([hollow]);
    const strong = scripted([{ ...addPhone, note: "The number is optional." }], {
      name: "strong",
      tier: "frontier",
    });
    const result = await propose(request, [small, strong]);
    expect(small.prompts).toHaveLength(1);
    expect(strong.prompts).toHaveLength(1);
    expect(result).toMatchObject({ kind: "change", note: "The number is optional." });
    expect(result.usage).toHaveLength(2);
  });

  test("with one address, it is asked again as a repair, which a gateway sends to its stronger model", async () => {
    const repairs: (boolean | undefined)[] = [];
    const answers = [hollow, addPhone];
    const model = scripted([], {
      async complete({ repair }) {
        repairs.push(repair);
        const text = JSON.stringify(answers.shift());
        return { text, model: "stand-in", inputTokens: 1, outputTokens: 1 };
      },
    });
    expect((await propose(request, [model])).kind).toBe("change");
    expect(repairs).toEqual([undefined, true]);
  });

  test("from the last model twice, nothing is offered, and it is not called impossible", async () => {
    const model = scripted([hollow, hollow, addPhone]);
    const result = await propose(request, [model]);
    expect(model.prompts).toHaveLength(2);
    expect(model.prompts[1]).toContain('the note is only "placeholder"');
    expect(result).toMatchObject({ kind: "failed" });
    expect((result as { message: string }).message).toContain("It may still be possible");
  });

  test("a style rule's note counts too", async () => {
    const rule = { kind: "style", rule: ".card { border-radius: 0 }", note: "Placeholder." };
    const model = scripted([rule, addPhone]);
    await propose(request, [model]);
    expect(model.prompts).toHaveLength(2);
  });

  test.each(["placeholder", "Placeholder text", "[Your text here]", "Lorem ipsum dolor sit amet."])(
    "a text in the change that is only %s",
    async (text) => {
      const model = scripted([titled(text), addPhone]);
      expect((await propose(request, [model])).kind).toBe("change");
      expect(model.prompts[1]).toContain("a text in it is only");
    },
  );

  test.each(["TODO", "…", "Placeholder note", "Platshållare", "[insert address here]"])(
    "a note that is only %s",
    async (note) => {
      const model = scripted([{ ...addPhone, note }, addPhone]);
      expect((await propose(request, [model])).kind).toBe("change");
      expect(model.prompts[1]).toContain("the note is only");
    },
  );

  test("the last model's own words stand after a stand-in: it may say that it cannot", async () => {
    const strong = scripted([{ kind: "none", reason: "No operation does it." }], {
      tier: "frontier",
    });
    expect(await propose(request, [scripted([hollow]), strong])).toMatchObject({
      kind: "none",
      reason: "No operation does it.",
    });
  });

  test.each([
    ["the word in a longer text", request, titled("The placeholder shown before a number")],
    [
      "asked for",
      "Give the customers page a subtitle with placeholder text",
      titled("Lorem ipsum dolor sit amet."),
    ],
    [
      "quoted in the request",
      'Set the customers subtitle to "Your text here"',
      titled("Your text here"),
    ],
    [
      "asked for beside a no",
      "Add a customers subtitle with placeholder text, but no phone number",
      titled("Lorem ipsum"),
    ],
    ["a note in another script", request, { ...addPhone, note: "検索…" }],
    [
      "a name, not a text",
      "Customers need one more thing to fill in, called placeholder",
      {
        kind: "operations",
        operations: [
          { op: "addField", args: { model: "Customer", field: "placeholder", type: "text" } },
        ],
      },
    ],
  ])("offered as it is: %s", async (_, words, answer) => {
    const model = scripted([answer]);
    expect((await propose(words, [model])).kind).toBe("change");
    expect(model.prompts).toHaveLength(1);
  });

  test("an earlier request for such a text lets none through now", async () => {
    const words = "Write our address as the customers subtitle";
    const model = scripted([titled("Placeholder"), titled("Storagatan 1, Mariehamn")]);
    const result = await proposeChange({
      request: words,
      files: { spec },
      context: buildContext(index, words),
      providers: [model],
      conversation: [{ request: "Fill the home page with placeholder text", reply: "Done." }],
    });
    expect(result.kind).toBe("change");
    expect(model.prompts).toHaveLength(2);
  });

  test.each([
    "Remove the placeholder and write our address as the customers subtitle",
    "Replace the placeholder text in the customers subtitle with our address",
    "Replace some placeholder text in the customers subtitle with our address",
    "Write our address as the customers subtitle without using placeholder text",
    "Write our address as the customers subtitle and avoid using placeholder text",
    "Write our address as the customers subtitle and stop using placeholder text",
    "Write our address as the customers subtitle instead of using placeholder text",
    "Write our address as the customers subtitle rather than using placeholder text",
    "Write our address in the customers subtitle, don't use placeholder text",
    "Write our address in the customers subtitle, don't ever use placeholder text",
  ])("a request that speaks of one lets none through: %s", async (words) => {
    const model = scripted([titled("Placeholder"), titled("Storagatan 1, Mariehamn")]);
    expect((await propose(words, [model])).kind).toBe("change");
    expect(model.prompts).toHaveLength(2);
  });
});

describe("he tries harder (T4692)", () => {
  const request = "hello, add a phone number to customers";
  const cannot = { kind: "none", reason: "No operation adds a phone." };
  const nothing = {
    kind: "operations",
    operations: [{ op: "setSearch", args: { page: "orders", fields: ["number", "customer"] } }],
  };
  const elsewhere = {
    kind: "operations",
    operations: [{ op: "setIcon", args: { page: "team", icon: "users" } }],
  };
  const hollow = { ...addPhone, note: "placeholder" };
  const broken = {
    kind: "operations",
    operations: [{ op: "addField", args: { model: "Nobody", field: "phone", type: "phone" } }],
  };

  /** One address: a marked call goes to its stronger model, as a gateway sends it. */
  function address(small: unknown[], strong: unknown[], over: Partial<Provider> = {}) {
    const asked: { model: "small" | "strong"; prompt: string }[] = [];
    const provider: Provider = {
      name: "gateway",
      tier: "smithable",
      location: "eu",
      price: { input: 0, output: 0 },
      stronger: { model: "strong", location: "eu" },
      async complete({ user, repair }) {
        const model = repair ? "strong" : "small";
        asked.push({ model, prompt: user });
        const answer = (repair ? strong : small).shift();
        if (answer === undefined) throw new Error("no more answers");
        return { text: JSON.stringify(answer), model, inputTokens: 1, outputTokens: 1 };
      },
      ...over,
    };
    return { asked, provider };
  }
  const run = (providers: Provider[], over: Partial<Parameters<typeof proposeChange>[0]> = {}) =>
    proposeChange({
      request,
      files: { spec },
      context: buildContext(index, request),
      providers,
      ...over,
    });
  const models = (asked: { model: string }[]) => asked.map(({ model }) => model);

  const givenUp: [string, unknown, string | undefined][] = [
    ["says it cannot", cannot, "A smaller model said this cannot be done"],
    ["changes nothing", nothing, "leave the app as it is"],
    ["changes something else", elsewhere, undefined],
    ["leaves a stand-in", hollow, undefined],
    ["fails the checks", broken, undefined],
  ];

  test.each(givenUp)(
    "behind one address, the stronger model gets a request the first %s",
    async (_what, answer, claim) => {
      const { asked, provider } = address([answer], [addPhone]);
      let closer = 0;
      const result = await run([provider], { onCloser: () => closer++ });
      expect(result.kind).toBe("change");
      expect(models(asked)).toEqual(["small", "strong"]);
      expect(closer).toBe(1);
      expect(result.usage).toHaveLength(2);
      if (claim) expect(asked[1]?.prompt).toContain(claim);
    },
  );

  test.each(givenUp.slice(0, 4))(
    "behind two addresses, the next model gets a request the first %s",
    async (_what, answer) => {
      // Something else is told to the model once first, as before.
      const small = scripted(answer === elsewhere ? [answer, answer] : [answer]);
      const strong = scripted([addPhone], { tier: "frontier" });
      let closer = 0;
      const result = await run([small, strong], { onCloser: () => closer++ });
      expect(result.kind).toBe("change");
      expect(strong.prompts).toHaveLength(1);
      expect(strong.prompts[0]).toContain("Check that against the operations");
      expect(closer).toBe(1);
    },
  );

  test("each model gives up once, and the last one's words stand", async () => {
    const { asked, provider } = address([cannot], [{ kind: "none", reason: "Truly not." }]);
    expect(await run([provider])).toMatchObject({ kind: "none", reason: "Truly not." });
    expect(models(asked)).toEqual(["small", "strong"]);
  });

  test("a repair round was the stronger model's turn: it is not asked again for a no", async () => {
    const { asked, provider } = address([broken], [cannot]);
    expect((await run([provider])).kind).toBe("none");
    expect(models(asked)).toEqual(["small", "strong"]);
  });

  test.each([
    ["leaves a stand-in", hollow, "failed"],
    ["changes something else", elsewhere, "failed"],
  ])(
    "the stronger model that %s after the first said no has had its turn",
    async (_w, answer, kind) => {
      const { asked, provider } = address([cannot], [answer, addPhone]);
      expect((await run([provider])).kind).toBe(kind);
      expect(models(asked)).toEqual(["small", "strong"]);
    },
  );

  test("the stronger model may still mend an answer that fails the checks", async () => {
    const { asked, provider } = address([cannot], [broken, addPhone]);
    expect((await run([provider])).kind).toBe("change");
    expect(models(asked)).toEqual(["small", "strong", "strong"]);
  });

  test("an allowlist reaches a stronger model only when it names it", async () => {
    for (const [allow, reached] of [
      [["gateway"], false],
      [["strong"], false],
      [["gateway", "strong"], true],
    ] as const) {
      const { asked, provider } = address([broken, broken, broken, broken], [addPhone]);
      const providers = route([provider], { allow: [...allow] });
      if (providers.length) await run(providers);
      expect(models(asked).includes("strong")).toBe(reached);
    }
  });

  test("a stronger model with a blank name, or its provider's own, is not named", async () => {
    for (const [model, policy] of [
      [" ", "eu-only"],
      ["gateway", { allow: ["gateway"] }],
    ] as const) {
      const { asked, provider } = address([broken, broken, broken, broken], [addPhone], {
        stronger: { model, location: "eu" },
      });
      await run(route([provider], typeof policy === "string" ? policy : { allow: ["gateway"] }));
      expect(models(asked)).not.toContain("strong");
    }
  });

  test("all the steps there are get their turn, the one behind an address first", async () => {
    const { asked, provider } = address([cannot], [cannot]);
    const next = scripted([addPhone], { tier: "frontier" });
    expect((await run([provider, next])).kind).toBe("change");
    expect(models(asked)).toEqual(["small", "strong"]);
    expect(next.prompts).toHaveLength(1);
  });

  test("the request asked now is still said last, after the claim", async () => {
    const { asked, provider } = address([cannot], [addPhone]);
    await run([provider], { conversation: [{ request: "Hi there", reply: "Hello." }] });
    expect(asked[1]?.prompt.trimEnd().endsWith(`The request to answer now: ${request}`)).toBe(true);
  });

  test("an address that names no stronger model is asked no more than before", async () => {
    for (const [answer, times, kind] of [
      [cannot, 1, "none"],
      [nothing, 1, "failed"],
      [elsewhere, 2, "failed"],
    ] as const) {
      const model = scripted([answer, answer, answer]);
      let closer = 0;
      expect((await run([model], { onCloser: () => closer++ })).kind).toBe(kind);
      expect(model.prompts).toHaveLength(times);
      expect(closer).toBe(0);
    }
  });

  test("a question goes to the person at once", async () => {
    const { asked, provider } = address([{ kind: "question", question: "Which?" }], []);
    expect((await run([provider])).kind).toBe("question");
    expect(asked).toHaveLength(1);
  });

  test.each([
    ["not in the EU", { model: "strong", location: "elsewhere" as const }],
    ["not said where", { model: "strong" }],
    ["not named", undefined],
  ])("under eu-only a stronger model %s is never reached, by a repair either", async (_w, at) => {
    for (const answers of [[cannot], [nothing], [broken, addPhone]]) {
      const { asked, provider } = address([...answers], [addPhone]);
      const { stronger: _, ...plain } = provider;
      const offered = at ? { ...plain, stronger: at } : plain;
      await run(route([offered], "eu-only"));
      expect(asked).toHaveLength(answers.length);
      expect(models(asked)).not.toContain("strong");
    }
  });

  test("one in the EU is reached under eu-only, and any under best-available", async () => {
    for (const [location, policy] of [
      ["eu", "eu-only"],
      ["elsewhere", "best-available"],
    ] as const) {
      const { asked, provider } = address([cannot], [addPhone], {
        stronger: { model: "strong", location },
      });
      expect((await run(route([provider], policy))).kind).toBe("change");
      expect(models(asked)).toEqual(["small", "strong"]);
    }
  });

  test("what the policy kept back is said once, when he did not manage it", async () => {
    const far = { stronger: { model: "strong", location: "elsewhere" as const } };
    const fact =
      "Your setting keeps this app's AI in the EU; I used the strongest model it allows.";
    const { provider } = address([cannot], [], far);
    expect(heldBack([provider], "eu-only")).toBe(fact);
    const result = await run(route([provider], "eu-only"), { heldBack: fact });
    expect(result).toMatchObject({ kind: "none", reason: `${cannot.reason} ${fact}` });
    // One that could not be reached stopped for another reason.
    const down = address([], [], far).provider;
    const failed = await run(route([down], "eu-only"), { heldBack: fact });
    expect(JSON.stringify(failed)).not.toContain("Your setting");
    // A change says nothing of it.
    const managed = address([addPhone], [], far).provider;
    expect(JSON.stringify(await run([managed], { heldBack: fact }))).not.toContain("Your setting");
  });

  test("nothing was kept back when every stronger model was allowed", () => {
    const { provider } = address([], []);
    const local = scripted([]);
    const far = scripted([], { tier: "frontier", location: "elsewhere" });
    expect(heldBack([local, provider], "eu-only")).toBeUndefined();
    expect(heldBack([local, provider, far], "best-available")).toBeUndefined();
    expect(heldBack([], "eu-only")).toBeUndefined();
    // Two of one tier: the order says nothing of which is stronger.
    const other = { ...provider, name: "other" };
    expect(heldBack([provider, other], { allow: ["gateway", "strong"] })).toBeUndefined();
    expect(heldBack([local, provider, far], "eu-only")).toContain("in the EU");
    expect(heldBack([local, provider], "local-only")).toContain("on this machine");
  });
});

describe("a change that brings a visitor form's stage (T4776)", () => {
  const auth =
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [home], create: [Message] }\n";
  const shop = (status: string, actions = "") => `smithable: 0.1
app: { name: Florist }
models:
  Message:
    fields: { name: string!, email: email!, status: ${status} }
pages:
  home: { landing: { contact: { form: Message } } }
  messages: { crud: Message }
${actions}`;
  const planned = async (before: string, operations: unknown[]) => {
    const result = await proposeChange({
      request: "keep track of the status of messages",
      files: { spec: before, auth },
      context: buildContext(index, "keep track of the status of messages"),
      providers: [scripted([{ kind: "operations", operations }])],
    });
    if (result.kind !== "change") throw new Error(JSON.stringify(result));
    return result.operations.map((o) => o.op);
  };

  test("gets the action that sets it", async () => {
    const ops = await planned(shop("{ type: new | answered, default: new }"), [
      { op: "setFieldRules", args: { model: "Message", field: "status", by: "app" } },
    ]);
    expect(ops).toEqual(["setFieldRules", "addAction"]);
  });

  test("that takes the only setter away is left as asked", async () => {
    const before = shop(
      "{ type: new | answered, default: new, by: app }",
      "actions:\n  answer: { on: Message, set: { status: answered } }\n",
    );
    const ops = await planned(before, [{ op: "removeAction", args: { action: "answer" } }]);
    expect(ops).toEqual(["removeAction"]);
  });
});

describe("an answer that was cut off or cannot be read", () => {
  const request = "Sales people keep asking where to put a customer's mobile";
  const used = (text: string) => ({ text, model: "m", inputTokens: 1000, outputTokens: 50 });
  const whole = JSON.stringify(addPhone);
  // As each arrives: cut off at the output limit, words around the JSON, a run that says so itself.
  const cutOff = () => new CutOffAnswerError(used(whole.slice(0, 60)));
  const prose = `Sure! ${whole}`;
  const malformed = () => new FailedAnswerError("Unexpected token", "malformed", used("{no"), true);
  const timeout = () => new ModelTimeoutError("smithable", "m", 180, false);
  const parserWords = /JSON|token|position|Unexpected/i;

  /** A model that answers with these in turn; an error is thrown. */
  function recorded(answers: (string | Error)[], over: Partial<Provider> = {}) {
    const asked: { repair: boolean; prompt: string }[] = [];
    const provider: Provider = {
      name: "hosted",
      tier: "smithable",
      location: "eu",
      price: { input: 0, output: 0 },
      async complete({ user, repair }) {
        asked.push({ repair: repair === true, prompt: user });
        const answer = answers.shift();
        if (answer === undefined) throw new Error("no more answers");
        if (typeof answer !== "string") throw answer;
        return used(answer);
      },
      ...over,
    };
    return { asked, provider };
  }
  const stronger = { stronger: { model: "strong", location: "eu" as const } };
  const unread: [string, () => string | Error, string][] = [
    ["cut off", cutOff, "The model's answer was cut off."],
    ["not JSON", () => prose, "The model's answer could not be read."],
    ["reported as malformed", malformed, "The model's answer could not be read."],
  ];

  test.each([...unread, ["timeout", timeout, "timed out"]] as typeof unread)(
    "%s: no usable reply has its own failure reason",
    async (_what, failed) => {
      const { provider } = recorded([failed(), failed()]);
      expect(await propose(request, [provider])).toMatchObject({
        kind: "failed",
        reason: "no-answer",
      });
    },
  );

  test.each(unread)("%s: the stronger model behind the address is asked once", async (_w, bad) => {
    const { asked, provider } = recorded([bad(), whole], stronger);
    let closer = 0;
    const result = await proposeChange({
      request,
      files: { spec },
      context: buildContext(index, request),
      providers: [provider],
      onCloser: () => closer++,
    });
    expect(result.kind).toBe("change");
    expect(result.usage).toHaveLength(2);
    expect(asked.map(({ repair }) => repair)).toEqual([false, true]);
    expect(asked[1]?.prompt).toContain("keep it short");
    expect(closer).toBe(1);
  });

  test.each(unread)(
    "%s: with no stronger model, the same one is asked once more",
    async (_w, bad) => {
      const { asked, provider } = recorded([bad(), whole]);
      expect((await propose(request, [provider])).kind).toBe("change");
      expect(asked.map(({ repair }) => repair)).toEqual([false, true]);
      expect(asked[1]?.prompt).toContain("keep it short");
    },
  );

  test.each(unread)("%s: the next provider is the one more call", async (_w, bad) => {
    const small = recorded([bad(), whole]);
    const next = recorded([whole], { name: "next", tier: "frontier" });
    expect((await propose(request, [small.provider, next.provider])).kind).toBe("change");
    expect(small.asked).toHaveLength(1);
    expect(next.asked).toHaveLength(1);
    expect(next.asked[0]?.prompt).toContain("keep it short");
  });

  test.each(unread)("%s twice: it ends there, in plain words", async (_w, bad, said) => {
    for (const over of [stronger, {}]) {
      const { asked, provider } = recorded([bad(), bad(), whole], over);
      const result = await propose(request, [provider]);
      expect(asked).toHaveLength(2);
      expect(result).toMatchObject({
        kind: "failed",
        message: `No model found a change that applies. ${said}`,
      });
      expect((result as { message: string }).message).not.toMatch(parserWords);
      expect(result.usage).toHaveLength(2);
    }
  });

  test("in a repair round, the next one still hears why the answer before did not apply", async () => {
    const wrong = {
      kind: "operations",
      operations: [{ op: "addField", args: { model: "Client", field: "mobile", type: "phone" } }],
    };
    const { asked, provider } = recorded([JSON.stringify(wrong), cutOff(), whole]);
    expect((await propose(request, [provider])).kind).toBe("change");
    expect(asked[2]?.prompt).toContain("It cannot be applied: addField:");
    expect(asked[2]?.prompt).toContain("keep it short");
  });

  test("a timeout is not asked again", async () => {
    for (const over of [stronger, {}]) {
      const { asked, provider } = recorded([timeout(), whole], over);
      const result = await propose(request, [provider]);
      expect(asked).toHaveLength(1);
      expect(result).toMatchObject({ kind: "failed", unreached: true });
      expect((result as { message: string }).message).toContain("within 3 minutes");
    }
  });

  test("a question that timed out is not waited for twice, and the next provider gets it", async () => {
    const question = "Can you show examples of publishing?";
    for (const over of [stronger, {}]) {
      const { asked, provider } = recorded([timeout(), whole], over);
      const result = await propose(question, [provider]);
      expect(asked).toHaveLength(1);
      expect(result).toMatchObject({ kind: "failed", unreached: true });
      expect((result as { message: string }).message).toContain("within 3 minutes");
    }
    const slow = recorded([timeout(), whole]);
    const next = recorded([JSON.stringify({ kind: "answer", text: "Use Review and publish." })], {
      name: "next",
      tier: "frontier",
    });
    expect((await propose(question, [slow.provider, next.provider])).kind).toBe("answer");
    expect(slow.asked).toHaveLength(1);
    expect(next.asked).toHaveLength(1);
  });
});
