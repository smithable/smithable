import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { draftOperations, type Provider } from "@smithable/ai";
import { YamlEditor } from "@smithable/core";
import { expect, test } from "vitest";
import { extractImageContexts } from "./image-context.js";
import { extractSiteFacts } from "./site-facts.js";
import { answerContext, STRUCTURE, VALUES } from "./website-answer.js";
import { prepareWebsiteContext, replaceWebsitePersonalFiles } from "./website-generation.js";
import { parseWebsiteInput } from "./website-input.js";
import { REFERENCE_LISTS } from "./website-personal-files.js";
import { websitePrivateProviders } from "./website-providers.js";

const url = "https://school.example/";
/**
 * A site with people whose names hold words an app is built of, as its data says (a label alone no
 * longer makes people of them, T3668), and one person in a label and in its text.
 */
async function site() {
  const business = {
    "@type": "LocalBusiness",
    name: "Corner Driving School",
    url,
    telephone: "+3581812345",
    email: "anna@school.example",
  };
  const html =
    `<script type="application/ld+json">${JSON.stringify(business)}</script>` +
    `<script type="application/ld+json">${JSON.stringify(
      ["Class Booking Discounts", "Theory Test"].map((name) => ({ "@type": "Person", name })),
    )}</script>` +
    '<meta property="og:site_name" content="Corner Driving School">' +
    '<a href="tel:+3581812345">Call</a><a href="mailto:anna@school.example">Mail</a>' +
    '<img src="/a.jpg" alt="Class Booking Discounts"><img src="/b.jpg" alt="Theory Test">' +
    '<img src="/c.jpg" alt="Anna Berglund"><p>Meet our instructor Anna Berglund.</p>';
  const text = "Meet our instructor Anna Berglund. Write to anna@school.example";
  const { projectSitePersonal } = await import("./site-personal.js");
  const read = {
    facts: extractSiteFacts(html, url),
    images: extractImageContexts(html, url, "p1"),
    sourceCorpus: {
      version: 1 as const,
      pages: [{ id: "p1", text, sha256: createHash("sha256").update(text).digest("hex") }],
    },
  };
  const { personalMap } = projectSitePersonal({ ...read, pages: [{ id: "p1", url, html }] });
  return prepareWebsiteContext(
    parseWebsiteInput({
      version: 1,
      ...read,
      personalMap,
      originals: [],
      authorization: { id: "owner", site: url, images: false },
    }),
    false,
    [],
    () => {},
  );
}
/** What comes out of the boundary for `answer`, and what the model was sent. */
async function through(answer: unknown, user = "", earlier?: unknown) {
  const context = await site();
  let sent = "";
  let said = earlier ?? answer;
  const provider: Provider = {
    name: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (request) => {
      sent = JSON.stringify(request);
      return { text: JSON.stringify(said), model: "fixture", inputTokens: 1, outputTokens: 1 };
    },
  };
  const [wrapped] = websitePrivateProviders([provider], context.personalMap);
  if (earlier !== undefined) {
    const first = await wrapped?.complete({ system: "Draft", user, schema: {} });
    // A repair is asked with what was applied so far, as the draft has it after the boundary.
    user = `Applied so far (do not repeat them):\n${first?.text}`;
    said = answer;
  }
  const result = await wrapped?.complete({ system: "Draft", user, schema: {} });
  return { context, sent, answer: JSON.parse(result?.text ?? "null") };
}

test("a word of a picture's label stays a model's, field's and page's name in a draft (T3660)", async () => {
  const draft = {
    operations: [
      { op: "setApp", args: { name: "Booking", timezone: "Europe/London" } },
      {
        op: "addModel",
        args: {
          model: "Booking",
          fields: {
            test: "Test!",
            discounts: "booking | test",
            class: { type: "Class!", required: { discounts: "test" } },
            places: "int = ABS(class)",
          },
        },
      },
      { op: "addPage", args: { page: "booking", model: "Booking", route: "/booking" } },
      { op: "setOrder", args: { page: "menu", opening: "Booking" } },
      { op: "grant", args: { role: "member", what: "create", names: ["Booking"] } },
      {
        op: "addAction",
        args: {
          action: "test",
          on: "Booking",
          when: { discounts: "booking" },
          set: { at: "NOW()" },
        },
      },
      { op: "addOutgoing", args: { outgoing: "made", when: "Booking created" } },
      { op: "setText", args: { path: ["models", "Booking", "label"], text: "A lesson" } },
    ],
  };
  const { answer } = await through(draft);
  // The app's own name is visible text: the label's word is replaced there, as before.
  expect(answer.operations[0].args.name).not.toBe("Booking");
  answer.operations[0].args.name = "Booking";
  expect(answer).toEqual(draft);
  // Wrapped in a call, or with its operations as a string, it is read the same.
  expect((await through({ arguments: JSON.stringify(draft) })).answer.operations[1]).toEqual(
    draft.operations[1],
  );
  expect(
    (await through({ operations: JSON.stringify(draft.operations) })).answer.operations[1],
  ).toEqual(draft.operations[1]);
});

test("a person is still replaced in the request, in every visible text and in the files (T3660)", async () => {
  const { context, sent, answer } = await through(
    {
      starter: "booking",
      operations: [
        { op: "setApp", args: { name: "Anna Berglund", description: "Anna teaches." } },
        { op: "addModel", args: { model: "AnnaBerglund", fields: { by: "string! = Anna" } } },
        { op: "setText", args: { path: ["pages", "home", "hero", "title"], text: "Meet Anna" } },
        { op: "setTexts", args: { texts: { "pages.home.hero.text": "Berglund teaches" } } },
        {
          op: "setItems",
          args: { page: "home", section: "features", items: [{ title: "Anna", text: "Booking" }] },
        },
        { op: "addAction", args: { action: "greet", on: "Lesson", set: { note: "Ask Anna" } } },
        { op: "setOutgoingTo", args: { outgoing: "made", recipient: "anna@school.example" } },
        { op: "noSuchOperation", args: { words: "Anna" } },
      ],
      assumptions: [{ part: "pages", question: "Who is Anna?", chosen: "Anna", options: ["Anna"] }],
    },
    "Meet Anna Berglund, anna@school.example, for Class Booking Discounts",
  );
  expect(sent).not.toMatch(/Anna Berglund|anna@school|Class Booking Discounts/);
  expect(answer.starter).toBe("booking");
  expect(answer.assumptions[0].part).toBe("pages");
  expect(JSON.stringify(answer)).not.toMatch(/Anna|Berglund|anna@|"Booking"/);
  const files = replaceWebsitePersonalFiles(
    {
      "smithable.yml":
        "app:\n  name: School\n  description: Anna teaches\nmodels:\n  Booking:\n    fields:\n      test: Test!\npages:\n  booking: { model: Booking }\n",
      "smithable.auth.yml":
        "roles:\n  member: { pages: [booking], create: [Booking] }\npublic: { pages: [booking], read: [Booking], create: [Test] }\nassistant: { for: [test] }\n",
      "smithable.ux.yml":
        "pages:\n  booking: { table: { columns: [test], phone: { fields: [test] } } }\n",
      "smithable.content.yml": "pages:\n  home:\n    hero: { title: Meet Anna Berglund }\n",
    },
    context,
  );
  const spec = new YamlEditor(files["smithable.yml"] ?? "").get([]) as Record<string, unknown>;
  expect(spec.models).toEqual({ Booking: { fields: { test: "Test!" } } });
  expect(spec.pages).toEqual({ booking: { model: "Booking" } });
  // What visitors may open and read names the same pages and models as the spec does.
  expect(new YamlEditor(files["smithable.auth.yml"] ?? "").get([])).toEqual({
    roles: { member: { pages: ["booking"], create: ["Booking"] } },
    public: { pages: ["booking"], read: ["Booking"], create: ["Test"] },
    assistant: { for: ["test"] },
  });
  expect(
    new YamlEditor(files["smithable.ux.yml"] ?? "").get(["pages", "booking", "table"]),
  ).toEqual({
    columns: ["test"],
    phone: { fields: ["test"] },
  });
  expect(files["smithable.yml"]).not.toContain("Anna");
  expect(files["smithable.content.yml"]).not.toMatch(/Anna|Berglund/);
});

test("a lone name in a value is a person's unless the field's own choices hold it (T3660)", async () => {
  const fields = { note: "string", firstName: "string!", state: "booking | open = booking" };
  const set = (values: object) => ({
    op: "addAction",
    args: { action: "finish", on: "Service", set: values },
  });
  const first = {
    operations: [
      { op: "addModel", args: { model: "Service", fields } },
      set({ note: "anna", firstName: "anna", state: "booking" }),
      { op: "addField", args: { model: "Service", field: "extra", type: "string = anna" } },
      { op: "addField", args: { model: "Service", field: "said", type: "anna teaches" } },
    ],
  };
  // The second answer sets fields that only the first one declared.
  const later = { operations: [set({ note: "anna", other: "anna", state: "booking" })] };
  const { context, sent, answer } = await through(later, "", first);
  expect(sent).toContain("Applied so far");
  expect(sent).not.toMatch(/anna/i);
  expect(sent).toContain("booking | open = booking");
  expect(JSON.stringify(answer)).not.toMatch(/anna/i);
  expect(answer.operations[0].args.set.state).toBe("booking");
  const one = (await through(first)).answer.operations;
  expect(JSON.stringify(one)).not.toMatch(/anna/i);
  expect(one[1].args.set.state).toBe("booking");
  expect(one[0]).toEqual(first.operations[0]);
  // A field that is a choice in one model and text in another says nothing of the value.
  const both = [
    { op: "addModel", args: { model: "Service", fields: { who: "anna | open" } } },
    { op: "addModel", args: { model: "Other", fields: { who: "string" } } },
    set({ who: "anna" }),
  ];
  const { answer: unsure } = await through({ operations: both });
  expect(JSON.stringify(unsure.operations[2])).not.toMatch(/anna/i);
  // The written spec is read by the same evidence.
  const written = replaceWebsitePersonalFiles(
    {
      "smithable.yml": `models:
  Service:
    fields:
      note: string
      firstName: string
      state: booking | open = booking
actions:
  finish:
    on: Service
    when: { state: [booking] }
    set: { note: anna, firstName: anna, state: booking }
`,
    },
    context,
  );
  const spec = new YamlEditor(written["smithable.yml"] ?? "").get([]) as {
    models: { Service: { fields: { state: string } } };
    actions: { finish: { when: { state: string[] }; set: Record<string, string> } };
  };
  expect(JSON.stringify(spec)).not.toMatch(/anna/i);
  expect(spec.models.Service.fields.state).toBe("booking | open = booking");
  expect(spec.actions.finish.when.state).toEqual(["booking"]);
  expect(spec.actions.finish.set.state).toBe("booking");
});

test("a value is a formula only where the engine works one out, as its parser reads it (T3660)", async () => {
  // A field has the person's name, so every word of these values is a declared field's.
  const fields = { note: "string", anna: "string", total: "int", state: "booking | open" };
  const literal = ["anna.", "anna", "(anna", "-anna-", "anna + anna", 'CONCAT("anna")'];
  const formula = ['IF(state = "booking", 1, ABS(total))', "ABS(total) + 1"];
  const set = (values: object) => ({
    op: "addAction",
    args: { action: "finish", on: "Service", set: values },
  });
  const model = { op: "addModel", args: { model: "Service", fields } };
  for (const note of literal) {
    const first = { operations: [model, set({ note })] };
    const { context, sent, answer } = await through({ operations: [set({ note })] }, "", first);
    // The field's own name stays; the value is gone from the answer, the repair and the spec.
    expect(JSON.stringify(answer), note).not.toMatch(/anna/i);
    expect(JSON.parse(sent).user.match(/anna/gi), note).toEqual(["anna"]);
    const written = replaceWebsitePersonalFiles(
      {
        "smithable.yml": `models:
  Service:
    fields:
      note: string
      anna: string
      price: { type: int, examples: [{ note: ${JSON.stringify(note)} }] }
actions:
  finish: { on: Service, set: { note: ${JSON.stringify(note)} } }
payments:
  fee: { on: Service, paid: { set: { note: ${JSON.stringify(note)} } } }
`,
      },
      context,
    )["smithable.yml"];
    expect(written?.match(/anna/gi), note).toEqual(["anna"]);
  }
  // A condition compares a value as it stands: a formula there is words.
  const when = {
    op: "addAction",
    args: { action: "x", on: "Service", when: { note: "ABS(anna)" } },
  };
  const { answer: compared } = await through({ operations: [model, when] });
  expect(compared.operations[1].args.when.note).not.toContain("anna");
  for (const total of formula) {
    const { context, answer } = await through({ operations: [model, set({ total })] });
    expect(answer.operations[1].args.set.total).toBe(total);
    const spec = `models:
  Service:
    fields: { total: int, state: booking | open }
actions:
  finish: { on: Service, set: { total: ${JSON.stringify(total)} } }
`;
    const written = replaceWebsitePersonalFiles({ "smithable.yml": spec }, context);
    expect(
      new YamlEditor(written["smithable.yml"] ?? "").get(["actions", "finish", "set"]) as object,
    ).toEqual({ total });
  }
  // Several choices in one condition.
  const some = {
    op: "addAction",
    args: { action: "x", on: "Service", when: { state: "booking | open" } },
  };
  expect((await through({ operations: [model, some] })).answer.operations[1]).toEqual(some);
});

test("every argument a draft may give is either the app's structure, a value, or visible text", () => {
  // Read as text: what people read, and what only a person or a host gives. A new argument is
  // put here, or in STRUCTURE or VALUES; until then it is text, the private side.
  const text = new Set(
    (
      "about admins alt asset caption challenge description domains email expected facts given greeting header id " +
      "initials input intent items keep library map name now one output persona phone placeholder " +
      "providers record rendition resets roles rule several signedPrefix signedText src text texts " +
      "timestamp was"
    ).split(" "),
  );
  const free = draftOperations().flatMap((op) =>
    Object.entries((op.schema as { properties?: Record<string, object> }).properties ?? {})
      .filter(
        ([, schema]) =>
          !("enum" in schema) &&
          !/boolean|integer|number/.test(String((schema as { type?: unknown }).type)),
      )
      .map(([key]) => key),
  );
  const known = new Set([...STRUCTURE, ...VALUES, ...text, "calculator", "type"]);
  expect([...new Set(free)].filter((key) => !known.has(key))).toEqual([]);
  expect([...text].filter((key) => STRUCTURE.has(key) || VALUES.has(key))).toEqual([]);
  expect(
    ["addTimer", "applyTheme", "setApp", "addSampleUser"].map((op) =>
      answerContext({ operations: [{ op }] }, ["operations", 0, "args", "name"], "Anna"),
    ),
  ).toEqual(["code", "code", "text", "text"]);
  // The firm's details are people's words also where another operation has a name there.
  expect(
    ["name", "address", "phone", "email", "hours"].map((key) =>
      answerContext(
        { operations: [{ op: "setBusiness" }] },
        ["operations", 0, "args", key],
        "Anna",
      ),
    ),
  ).toEqual(["text", "text", "text", "text", "text"]);
});

test("every list in the spec's files is either of its own names or of visible text", () => {
  type Node = Record<string, unknown>;
  /** Where the schema has a list of strings: "pages.x.search.#", "x" for a name of the app's. */
  function lists(file: string): string[] {
    const schema = JSON.parse(
      readFileSync(
        new URL(`../../core/schema/${file.replace(".yml", ".schema.json")}`, import.meta.url),
        "utf8",
      ),
    ) as Node;
    const found = new Set<string>();
    const resolved = (node: unknown): Node => {
      let at = node as Node;
      while (typeof at?.$ref === "string")
        at = at.$ref
          .slice(2)
          .split("/")
          .reduce((n, key) => n[key] as Node, schema);
      return at ?? {};
    };
    const walk = (raw: unknown, path: string[]) => {
      const node = resolved(raw);
      if (path.length > 12) return;
      for (const key of ["anyOf", "oneOf", "allOf"])
        for (const child of (node[key] as unknown[]) ?? []) walk(child, path);
      if (node.items) {
        const item = resolved(node.items);
        const kinds = [item, ...((item.anyOf ?? item.oneOf ?? []) as unknown[]).map(resolved)];
        if (kinds.some((kind) => kind.type === "string" || kind.enum))
          found.add([...path, "#"].join("."));
        walk(item, [...path, "#"]);
      }
      for (const [key, child] of Object.entries((node.properties as Node) ?? {}))
        walk(child, [...path, key]);
      if (node.additionalProperties && typeof node.additionalProperties === "object")
        walk(node.additionalProperties, [...path, "x"]);
      for (const child of Object.values((node.patternProperties as Node) ?? {}))
        walk(child, [...path, "x"]);
    };
    walk(schema, []);
    return [...found];
  }
  const text = Object.entries(REFERENCE_LISTS).flatMap(([file, names]) => {
    const all = lists(file);
    expect(all.length).toBeGreaterThan(5);
    return all.filter((path) => !names.test(path)).map((path) => `${file} ${path}`);
  });
  // Sentences, times, addresses, and values read one by one (SPEC_VALUES). A new list of names
  // belongs in REFERENCE_LISTS.
  expect(text.sort()).toEqual([
    "smithable.auth.yml admins.#",
    "smithable.auth.yml signIn.allowedDomains.#",
    "smithable.yml actions.x.copy.#",
    "smithable.yml actions.x.rules.#",
    "smithable.yml app.rules.#",
    "smithable.yml models.x.fields.x.locked.x.#",
    "smithable.yml models.x.fields.x.required.x.#",
    "smithable.yml models.x.fields.x.rules.#",
    "smithable.yml models.x.rules.#",
    "smithable.yml models.x.schedule.breaks.#",
    "smithable.yml models.x.schedule.hours.x.#",
    "smithable.yml outgoing.x.where.x.#",
    "smithable.yml pages.x.defaultFilter.x.#",
    "smithable.yml pages.x.order.hours.x.#",
    "smithable.yml pages.x.rules.#",
    "smithable.yml queries.x.rules.#",
  ]);
});
