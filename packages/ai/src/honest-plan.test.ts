import { type SpecIR, validateSpec } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { describe, expect, test } from "vitest";
import { gapClaim, NOTHING_NAMED, namedAfter, planOf } from "./honest-plan.js";
import { buildOf, promptFor, proposeChange } from "./propose.js";
import { type Provider, REPAIRS } from "./provider.js";

const spec = Object.values(
  import.meta.glob("../../../examples/crm/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)[0] as string;
const bookings = import.meta.glob("../../../examples/booking/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const booking = (name: string) => bookings[`../../../examples/booking/${name}`] as string;
const index = buildIndex({
  ir: validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR,
  generated: {},
  custom: [],
});

const route = { wants: "the route between the customers", why: "Nothing works out a route." };
const fax = { wants: "a fax to each customer", why: "Nothing sends a fax." };

describe("a part once named is not dropped in silence", () => {
  const before = { gaps: [route, fax], work: [], risks: [] };

  test("one the next answer says nothing of is left", () => {
    expect(namedAfter(before, { leaves: [] }, ["addField"]).gaps).toEqual([route, fax]);
  });

  test("one is done only by a step the answer has", () => {
    const by = (steps: string[]) =>
      namedAfter(before, { settled: [{ part: 1, by: steps }] }, ["addField"]).gaps;
    expect(by(["addField"])).toEqual([fax]);
    expect(by(["addMap"])).toEqual([route, fax]);
    expect(by(["addField", "addMap"])).toEqual([route, fax]);
    expect(by([])).toEqual([route, fax]);
  });

  test("one both settled and left is left, in the newer words, once", () => {
    const answer = {
      settled: [{ part: 1, by: ["addField"] }],
      leaves: [
        { part: 1, wants: "The route between the customers.", why: "" },
        { wants: "A fax to each customer" },
      ],
    };
    expect(namedAfter(before, answer, ["addField"]).gaps).toEqual([
      { wants: "The route between the customers.", why: route.why },
      { wants: "A fax to each customer", why: "Smithable has nothing that does it." },
    ]);
  });

  test("another part under an earlier one's number does not take its place", () => {
    const answer = { leaves: [{ part: 1, ...fax }] };
    expect(namedAfter({ ...before, gaps: [route] }, answer, []).gaps).toEqual([fax, route]);
    // Shared words do not make them one: only the earlier words themselves do, as they were.
    const under = (earlier: string, said: string) =>
      namedAfter(
        { ...before, gaps: [{ wants: earlier, why: "No." }] },
        { leaves: [{ part: 1, wants: said }] },
        [],
      ).gaps.map(({ wants }) => wants);
    for (const [earlier, said] of [
      ["a fax to each customer", "a map for each delivery"],
      ["a fax to each customer", "a map to each customer"],
      ["send new orders to customers by fax", "send new orders to customers by post"],
      ["a fax to each customer", "a fax and a map to each customer"],
      ["send by SMS to UK customers", "send by SMS to US customers"],
      ["sync orders from warehouse to store", "sync orders from store to warehouse"],
      ["send 2 reminders by letter", "send 3 reminders by letter"],
      ["export the code as C++", "export the code as C#"],
      ["lower prices by -5%", "lower prices by 5%"],
      ["sync with it", "a fax"],
      ["them", "not them"],
      ["notify IT", "notify HR"],
      ["notify IT", "notify it"],
      ["send invoices", "never send invoices"],
      ["send invoices", "send invoices, but not to clients"],
      ["remind them by letter", "remind clients never by letter"],
      ["send them by post", "send without invoices by post"],
      ["ring them up", "ring them up on the day"],
    ] as const)
      expect(under(earlier, said).sort()).toEqual([earlier, said].sort());
    for (const [earlier, said] of [
      [
        "mark them paid by reading our bank account",
        "mark invoices paid by reading our bank account",
      ],
      [
        "cancel those automatically when rain is forecast",
        "cancel outdoor classes automatically when rain is forecast",
      ],
      ["räkna ut kortaste körvägen mellan dem", "räkna ut kortaste körvägen mellan kunderna"],
      ["send every new order to them by fax", "Send every new order to the customer by fax."],
    ] as const)
      expect(under(earlier, said)).toEqual([said]);
  });

  test("many pointing words are read in one pass", () => {
    const wants = Array(400).fill("them").join(" ");
    const said = `${Array(900).fill("x").join(" ")} not`;
    const started = performance.now();
    expect(
      namedAfter(
        { ...before, gaps: [{ wants, why: "No." }] },
        { leaves: [{ part: 1, wants: said }] },
        [],
      ).gaps,
    ).toHaveLength(2);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  test("what is not a part is none, and a line of its own is one", () => {
    const answer = { leaves: [{ wants: " " }, null, 3, { part: 9 }, "a fax"] };
    expect(namedAfter(NOTHING_NAMED, answer, []).gaps.map((g) => g.wants)).toEqual(["a fax"]);
    expect(namedAfter(NOTHING_NAMED, { leaves: "none" }, [])).toEqual(NOTHING_NAMED);
  });

  test("custom work is only in the places there are, and its risks stand with it", () => {
    const first = namedAfter(
      NOTHING_NAMED,
      {
        leaves: [route],
        work: [
          { does: "asks a map service", place: "action" },
          { does: "draws it", place: "wall" },
        ],
        risks: ["Unknown addresses."],
      },
      [],
    );
    // It is for the one part there is.
    expect(first.work).toEqual([{ does: "asks a map service", place: "action", for: [1] }]);
    expect(namedAfter(first, {}, [])).toEqual(first);
    expect(planOf({ ...first, risks: [] }, {}).risks).toHaveLength(1);
    expect(planOf({ ...first, work: [] }, {}).risks).toEqual([]);
    // Nothing left: no work either.
    expect(namedAfter(first, { settled: [{ part: 1, by: ["x"] }] }, ["x"])).toEqual(NOTHING_NAMED);
  });

  test("custom work goes with a part that is done now, when nothing says whose it was", () => {
    const work = [{ does: "asks a map service", place: "action" as const }];
    const first = { gaps: [route, fax], work, risks: ["Unknown addresses."] };
    const after = namedAfter(first, { settled: [{ part: 1, by: ["x"] }] }, ["x"]);
    expect(after).toEqual({ gaps: [fax], work: [], risks: [] });
    expect(namedAfter(first, {}, []).work).toEqual(work);
  });

  test("the next model is asked for each by its number", () => {
    const claim = gapClaim(before);
    expect(claim).toContain("1. the route between the customers (Nothing works out a route.)");
    expect(claim).toContain("2. a fax to each customer");
  });
});

describe("a request with a part that cannot be done", () => {
  const request = "Add a mobile number to customers and show the route between them";
  const phone = { op: "addField", args: { model: "Customer", field: "mobile", type: "phone" } };
  const whole = { kind: "operations", operations: [phone], leaves: [] };
  const partly = {
    kind: "operations",
    operations: [phone],
    note: "The number is optional.",
    leaves: [route],
    work: [{ does: "asks a map service for the order", place: "action" }],
    risks: ["Addresses the service does not find."],
  };
  const cannot = { kind: "none", reason: "I can't work out routes.", leaves: [route] };
  const broken = {
    kind: "operations",
    operations: [{ op: "addField", args: { model: "Nobody", field: "mobile", type: "phone" } }],
  };

  function model(answers: unknown[], over: Partial<Provider> = {}) {
    const prompts: string[] = [];
    const provider: Provider = {
      name: "stand-in",
      tier: "smithable",
      location: "eu",
      price: { input: 0, output: 0 },
      async complete({ user }) {
        prompts.push(user);
        const answer = answers.shift();
        if (answer === undefined) throw new Error("not reached");
        return { text: JSON.stringify(answer), model: "m", inputTokens: 1, outputTokens: 1 };
      },
      ...over,
    };
    return { prompts, provider };
  }
  const run = (...models: { provider: Provider }[]) =>
    proposeChange({
      request,
      files: { spec },
      context: buildContext(index, request),
      providers: models.map(({ provider }) => provider),
    });

  test("gives both in their place, and is never an ordinary change", async () => {
    const result = await run(model([partly]));
    expect(result).toMatchObject({
      kind: "plan",
      can: { note: "The number is optional." },
      cannot: [route],
      work: [{ place: "action" }],
      risks: ["Addresses the service does not find."],
    });
    if (result.kind !== "plan") return;
    expect(result.can?.operations.map(({ op }) => op)).toEqual(["addField"]);
    expect(result.can?.files.spec).toContain("mobile");
    expect(result).not.toHaveProperty("unsettled");
  });

  test("goes to the stronger model with the part numbered, and is still named when it is silent", async () => {
    const strong = model([whole]);
    const result = await run(model([partly]), strong);
    expect(strong.prompts[0]).toContain("1. the route between the customers");
    expect(result).toMatchObject({ kind: "plan", cannot: [route], can: {} });
  });

  test("keeps the checked plan for the rest when the stronger model only confirms the part", async () => {
    const result = await run(model([partly]), model([cannot]));
    expect(result).toMatchObject({ kind: "plan", cannot: [route], can: {} });
    // It speaks of the rest: that cannot be done either, or is so already.
    const both = { ...cannot, leaves: [route, { wants: "a mobile number", why: "No." }] };
    expect(await run(model([partly]), model([both]))).not.toHaveProperty("can");
    const so = { ...cannot, reason: "Already done: they have a phone." };
    expect(await run(model([partly]), model([so]))).not.toHaveProperty("can");
  });

  test("is said beside an answer in words, which offers nothing to apply", async () => {
    const words = { kind: "answer", text: "Customers have a phone.", leaves: [] };
    const said =
      "I can't do this part: the route between the customers. Nothing works out a route.";
    for (const models of [
      [model([partly]), model([words])],
      [model([{ ...words, leaves: [route] }])],
    ])
      expect(await run(...models)).toEqual(
        expect.objectContaining({ kind: "answer", text: `${words.text}\n\n${said}` }),
      );
    const by = { ...words, settled: [{ part: 1, by: ["already"] }] };
    expect(await run(model([partly]), model([by]))).toMatchObject({ text: words.text });
  });

  test("is a change when the stronger model says which of its steps does the part", async () => {
    const settled = { ...whole, settled: [{ part: 1, by: ["addField"] }] };
    expect((await run(model([partly]), model([settled]))).kind).toBe("change");
    const claimed = { ...whole, settled: [{ part: 1, by: ["addRoute"] }] };
    expect((await run(model([partly]), model([claimed]))).kind).toBe("plan");
  });

  test("the stronger model behind one address is asked once", async () => {
    const one = model([partly, partly, whole], { stronger: { model: "strong", location: "eu" } });
    expect((await run(one)).kind).toBe("plan");
    expect(one.prompts).toHaveLength(2);
  });

  test("a cannot that names the part is a plan, with what he said and nothing to apply", async () => {
    const result = await run(model([cannot]));
    expect(result).toMatchObject({ kind: "plan", cannot: [route], note: cannot.reason, work: [] });
    expect(result).not.toHaveProperty("can");
    // No operation at all says the same.
    const empty = await run(model([{ ...partly, operations: [] }]));
    expect(empty).toMatchObject({ kind: "plan", cannot: [route] });
    expect(empty).not.toHaveProperty("can");
  });

  test("a cannot that names no part, and what is already so, are no plan", async () => {
    expect((await run(model([{ ...cannot, leaves: [] }]))).kind).toBe("none");
    const already = { kind: "none", reason: "Already done: they have a phone.", leaves: [] };
    expect((await run(model([already]))).kind).toBe("none");
    // Said of the one half, it says nothing of the part named before; by its number it does.
    expect(await run(model([cannot]), model([already]))).toMatchObject({ cannot: [route] });
    const so = { ...already, settled: [{ part: 1, by: ["already"] }] };
    expect((await run(model([cannot]), model([so]))).kind).toBe("none");
    const half = await run(model([{ ...already, leaves: [route] }]));
    expect(half).toMatchObject({ kind: "plan", cannot: [route], note: already.reason });
    expect(half).not.toHaveProperty("can");
  });

  test("failing is no gap: it ends as failed, with no custom work", async () => {
    const nothing = {
      kind: "operations",
      operations: [{ op: "setSearch", args: { page: "orders", fields: ["number", "customer"] } }],
      work: [{ does: "it all", place: "page" }],
    };
    for (const answers of [Array(1 + REPAIRS).fill(broken), [nothing], []]) {
      const result = await run(model(answers));
      expect(result.kind).toBe("failed");
      expect(JSON.stringify(result)).not.toContain('"work"');
    }
  });

  test("what failed beside a named part is said to be unsettled", async () => {
    const half = { ...broken, leaves: [route] };
    // The checks refuse the stronger model's answers: the part named before stands, and so does
    // the plan for the rest that passed them.
    const after = await run(model([partly]), model(Array(1 + REPAIRS).fill(broken)));
    expect(after).toMatchObject({ kind: "plan", cannot: [route], can: {} });
    expect(after).not.toHaveProperty("unsettled");
    const none = await run(model([cannot]), model(Array(1 + REPAIRS).fill(half)));
    expect(none).toMatchObject({ kind: "plan", unsettled: true });
    expect(none).not.toHaveProperty("can");
  });

  test("a part named beside operations the checks refuse is not lost in the repair", async () => {
    const half = { ...broken, leaves: [route] };
    const one = model([half, whole]);
    expect(await run(one)).toMatchObject({ kind: "plan", cannot: [route], can: {} });
    // It is asked for by its number then, so an operation that does it can still say so.
    expect(one.prompts[1]).toContain("1. the route between the customers");
    const settled = { ...whole, settled: [{ part: 1, by: ["addField"] }] };
    expect((await run(model([half, settled]))).kind).toBe("change");
    const never = await run(model(Array(1 + REPAIRS).fill(half)));
    expect(never).toMatchObject({ kind: "plan", cannot: [route], unsettled: true });
  });

  test("is said beside the page the app has already, when a second one was proposed", async () => {
    const files = { spec: booking("smithable.yml"), auth: booking("smithable.auth.yml") };
    const asked = "a page of today's bookings for staff, read aloud at the door";
    const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir as SpecIR;
    const aloud = { wants: "read aloud at the door", why: "Nothing speaks." };
    const twin = {
      kind: "operations",
      operations: [
        { op: "addPage", args: { page: "today", model: "Booking" } },
        {
          op: "setFilters",
          args: { page: "today", fields: ["session.startsAt", "session.classType"] },
        },
        {
          op: "setDefaultFilter",
          args: { page: "today", field: "session.startsAt", value: "today" },
        },
        {
          op: "grant",
          args: {
            role: "staff",
            what: "pages",
            names: ["sessions", "bookings", "messages", "today"],
          },
        },
      ],
      leaves: [aloud],
    };
    const result = await proposeChange({
      request: asked,
      files,
      context: buildContext(buildIndex({ ir, generated: {}, custom: [] }), asked),
      providers: [model([twin]).provider],
    });
    expect(result).toMatchObject({ kind: "answer", generator: "same page" });
    expect((result as { text: string }).text).toMatch(
      /has that page already[\s\S]*I can't do this part: read aloud at the door\. Nothing speaks\./,
    );
  });

  test("a stronger model that cannot be reached leaves it failed, not impossible", async () => {
    const result = await run(model([partly]), model([]));
    // Its report says that only a smaller model answered, and which operations it tried (T4694).
    expect(result).toMatchObject({ kind: "failed", unreached: true, tried: ["addField"] });
    // One whose answer could not be read did answer, alone or after a smaller one.
    const unread = () =>
      model([], {
        complete: async () => ({ text: "{no", model: "m", inputTokens: 1, outputTokens: 1 }),
      });
    for (const providers of [[unread()], [model([partly]), unread()]]) {
      const answered = await run(...providers);
      expect(answered.kind).toBe("failed");
      expect(answered).not.toHaveProperty("unreached");
    }
  });
});

describe("building the rest (honest-plan.md §3)", () => {
  const ask = "Work out the route between the customers";
  const plan = {
    does: "Orders the customers by a map service.",
    place: "action" as const,
    at: "action:planRoute",
    steps: [{ op: "addAction", args: { action: "planRoute", intent: "Order the customers." } }],
  };
  const files = { spec };

  test("the steps that add its places are checked, and the app's files are left as they are", () => {
    const daily = { does: "Plans it each morning.", place: "hooks" as const, at: "hooks" };
    const build = buildOf(files, [plan, daily], ask);
    expect(build?.places).toEqual([
      { at: "action:planRoute", does: plan.does },
      { at: "hooks", does: daily.does },
    ]);
    expect(build?.operations.map(({ op }) => op)).toEqual(["addAction"]);
    expect(build?.files.spec).toContain("planRoute");
    expect(files.spec).toBe(spec);
    // Two pieces of one place are one place, added once.
    const twice = buildOf(files, [plan, { ...plan, does: "And says how long it is." }], ask);
    expect(twice?.places).toEqual([
      { at: "action:planRoute", does: `${plan.does} And says how long it is.` },
    ]);
    // A place the app has already needs no step.
    expect(buildOf(files, [daily], ask)?.operations).toEqual([]);
  });

  test("nothing is offered when any piece has no place, or a step does more than add one", () => {
    const query = { does: "Finds them.", place: "query" as const, at: "query:near" };
    const field = { op: "addField", args: { model: "Customer", field: "stop", type: "int" } };
    const count = {
      op: "addTile",
      args: { page: "overview", tile: "all", measure: "count", of: "Customer" },
    };
    const merge = { op: "addAction", args: { action: "tidy", merge: "Customer" } };
    for (const wrong of [
      { ...plan, at: undefined },
      { ...plan, at: "hooks" },
      { ...plan, steps: [...plan.steps, field] },
      { ...plan, steps: [...plan.steps, count] },
      // A standard action has no code of its own.
      { ...plan, steps: [{ op: "addAction", args: { action: "planRoute", merge: "Customer" } }] },
      query,
      // A step of no place in the plan, whatever piece it stands beside.
      { does: "Each morning.", place: "hooks" as const, at: "hooks", steps: [merge] },
      { ...plan, steps: [...plan.steps, { op: "addAction", args: { action: "other" } }] },
    ])
      expect(buildOf(files, [plan, wrong], ask), JSON.stringify(wrong)).toBeUndefined();
    expect(buildOf(files, [{ ...plan, steps: [] }], ask)).toBeUndefined();
  });

  test("he is asked where the code goes only where a coder can write it", () => {
    const slice = buildContext(index, ask);
    const prompt = (builds?: boolean) =>
      promptFor({ tier: "smithable" }, slice, undefined, undefined, builds);
    expect(prompt().system).not.toContain('"at"');
    expect(prompt().system).not.toContain('"for"');
    expect(prompt(true).system).toContain('"at"');
    expect(prompt(true).system).toContain('"for"');
    expect(prompt(true).operations.map(({ name }) => name)).toContain("addCustomPage");
    const named = namedAfter(NOTHING_NAMED, { leaves: [route], work: [plan] }, []);
    expect(planOf(named, {}).work).toEqual([plan]);
  });
});
